import type { DiffFile, DiffLine, FileStatus, Hunk } from "./types"

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

export type PatchDiagnostics = {
  warnings: string[]
  unknownHeaders: number
  binaryFiles: number
}

export type DetailedPatch = {
  files: DiffFile[]
  diagnostics: PatchDiagnostics
}

/** git quotes paths that contain spaces or non-printables; unwrap and unescape. */
function unquote(raw: string): string {
  let value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1)
    value = value.replace(/\\([\\"])/g, "$1").replace(/\\([0-7]{3})/g, (_, oct) =>
      String.fromCharCode(parseInt(oct, 8)),
    )
  }
  return value
}

function stripPrefix(path: string, prefix: "a/" | "b/"): string {
  return path.startsWith(prefix) ? path.slice(prefix.length) : path
}

function emptyFile(path: string, oldPath: string, status: FileStatus): DiffFile {
  return { path, oldPath, status, additions: 0, deletions: 0, hunks: [], binary: status === "binary" }
}

function finishFile(file: DiffFile): DiffFile {
  let additions = 0
  let deletions = 0
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === "add") additions++
      if (line.kind === "del") deletions++
    }
  }
  return { ...file, additions, deletions }
}

/** The two paths on a `diff --git` line, quoted or plain, or null when the line is malformed. */
function headerPaths(rest: string): [string, string] | null {
  const quoted = /^("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*")$/.exec(rest)
  if (quoted) return [unquote(quoted[1]), unquote(quoted[2])]

  const plain = /^(\S+) (\S+)$/.exec(rest)
  if (plain) return [unquote(plain[1]), unquote(plain[2])]

  return null
}

const KNOWN_HEADERS = [
  "index ",
  "old mode ",
  "new mode ",
  "similarity index ",
  "dissimilarity index ",
  "copy from ",
  "copy to ",
]

function isKnownHeader(raw: string): boolean {
  if (raw.length === 0 || raw.startsWith("\\")) return true
  if (raw.startsWith("--- ") || raw.startsWith("+++ ")) return true
  return KNOWN_HEADERS.some((prefix) => raw.startsWith(prefix))
}

/**
 * Parse `git diff` output into files and diagnostics. Every odd shape git emits
 * is either understood (CRLF, quoted paths, rename score, mode-only, binary,
 * no-newline marker) or counted as an unknown header with a warning. A
 * malformed patch still yields its partial files; the parser never throws.
 */
export function parsePatchDetailed(patch: string): DetailedPatch {
  const files: DiffFile[] = []
  const diagnostics: PatchDiagnostics = { warnings: [], unknownHeaders: 0, binaryFiles: 0 }
  let current: DiffFile | null = null
  let hunk: Hunk | null = null
  let oldNo = 0
  let newNo = 0

  const warnUnknown = (raw: string) => {
    diagnostics.unknownHeaders++
    diagnostics.warnings.push(`unknown header in ${current?.path ?? "patch"}: ${raw}`)
  }

  const push = () => {
    if (current) files.push(finishFile(current))
  }

  const startHunk = (raw: string): Hunk | null => {
    const match = HUNK.exec(raw)
    if (!match) {
      diagnostics.unknownHeaders++
      diagnostics.warnings.push(`malformed hunk header in ${current?.path ?? "patch"}: ${raw}`)
      return null
    }
    const started: Hunk = {
      header: raw,
      oldStart: Number(match[1]),
      newStart: Number(match[2]),
      lines: [],
    }
    current?.hunks.push(started)
    oldNo = started.oldStart
    newNo = started.newStart
    return started
  }

  for (const rawLine of patch.split("\n")) {
    const raw = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine

    if (raw.startsWith("diff --git ")) {
      push()
      const rest = raw.slice("diff --git ".length)
      const paths = headerPaths(rest)
      if (!paths) {
        diagnostics.unknownHeaders++
        diagnostics.warnings.push(`diff --git line has no two paths: ${raw}`)
      }
      const oldPath = stripPrefix(unquote(paths?.[0] ?? rest), "a/")
      const path = stripPrefix(unquote(paths?.[1] ?? rest), "b/")
      current = emptyFile(path, oldPath, "modified")
      hunk = null
      continue
    }
    if (!current) continue
    if (current.binary) continue

    if (hunk) {
      if (raw.startsWith("\\")) continue
      if (raw.startsWith("@@")) {
        hunk = startHunk(raw)
        continue
      }
      const sign = raw[0]
      const text = raw.length > 0 ? raw.slice(1) : ""
      if (sign === "+") {
        const line: DiffLine = { kind: "add", text, oldNo: null, newNo }
        hunk.lines.push(line)
        newNo++
        continue
      }
      if (sign === "-") {
        const line: DiffLine = { kind: "del", text, oldNo, newNo: null }
        hunk.lines.push(line)
        oldNo++
        continue
      }
      if (sign === " ") {
        const line: DiffLine = { kind: "context", text, oldNo, newNo }
        hunk.lines.push(line)
        oldNo++
        newNo++
        continue
      }
      // A bare empty string is the split artifact for the patch's final newline.
      if (raw === "") continue
      // Anything else ends the hunk block; keep parsing the file and report it.
      hunk = null
      warnUnknown(raw)
      continue
    }

    if (raw.startsWith("new file mode")) {
      current.status = "added"
      continue
    }
    if (raw.startsWith("deleted file mode")) {
      current.status = "deleted"
      continue
    }
    if (raw.startsWith("rename to ")) {
      current.status = "renamed"
      current.path = unquote(raw.slice("rename to ".length))
      continue
    }
    if (raw.startsWith("rename from ")) {
      current.oldPath = unquote(raw.slice("rename from ".length))
      continue
    }
    if (raw.startsWith("Binary files ") || raw.startsWith("GIT binary patch")) {
      current.binary = true
      current.status = "binary"
      continue
    }
    if (raw.startsWith("--- ")) {
      const path = unquote(raw.slice(4))
      if (path === "/dev/null") {
        if (current.status === "modified") current.status = "added"
      } else {
        current.oldPath = stripPrefix(path, "a/")
      }
      continue
    }
    if (raw.startsWith("+++ ")) {
      const path = unquote(raw.slice(4))
      if (path === "/dev/null") {
        if (current.status === "modified") current.status = "deleted"
      } else {
        current.path = stripPrefix(path, "b/")
      }
      continue
    }
    if (raw.startsWith("@@")) {
      hunk = startHunk(raw)
      continue
    }
    if (isKnownHeader(raw)) continue

    warnUnknown(raw)
  }

  push()
  const result = files.filter((file) => file.path.length > 0)
  diagnostics.binaryFiles = result.filter((file) => file.binary).length
  return { files: result, diagnostics }
}

/**
 * Parse `git diff` output into files. Only the shapes git writes are handled:
 * modify, add, delete, rename, binary, mode-only. Anything unrecognised starts
 * a new file rather than being silently folded into the previous one.
 */
export function parsePatch(patch: string): DiffFile[] {
  return parsePatchDetailed(patch).files
}

export const STATUS_MARK: Record<FileStatus, string> = {
  added: "A",
  deleted: "D",
  modified: "M",
  renamed: "R",
  binary: "B",
}
