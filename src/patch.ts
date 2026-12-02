import type { DiffFile, DiffLine, FileStatus, Hunk } from "./types"

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/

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

/**
 * Parse `git diff` output into files. Only the shapes git writes are handled:
 * modify, add, delete, rename, binary. Anything unrecognised starts a new file
 * rather than being silently folded into the previous one.
 */
export function parsePatch(patch: string): DiffFile[] {
  const files: DiffFile[] = []
  let current: DiffFile | null = null
  let hunk: Hunk | null = null
  let oldNo = 0
  let newNo = 0

  const push = () => {
    if (current) files.push(finishFile(current))
  }

  for (const raw of patch.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      push()
      const rest = raw.slice("diff --git ".length)
      const match = /^(?:"?a\/(.+?)"?) (?:"?b\/(.+?)"?)$/.exec(rest)
      const oldPath = unquote(match?.[1] ?? rest)
      const path = unquote(match?.[2] ?? rest)
      current = emptyFile(path, oldPath, "modified")
      hunk = null
      continue
    }
    if (!current) continue

    if (hunk) {
      if (raw.startsWith("\\")) continue
      if (raw.startsWith("@@")) {
        const match = HUNK.exec(raw)
        if (!match) continue
        hunk = { header: raw, oldStart: Number(match[1]), newStart: Number(match[2]), lines: [] }
        current.hunks.push(hunk)
        oldNo = hunk.oldStart
        newNo = hunk.newStart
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
      // Anything else ends the hunk block (e.g. a stray header); keep parsing the file.
      hunk = null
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
      const match = HUNK.exec(raw)
      if (!match) continue
      hunk = { header: raw, oldStart: Number(match[1]), newStart: Number(match[2]), lines: [] }
      current.hunks.push(hunk)
      oldNo = hunk.oldStart
      newNo = hunk.newStart
    }
  }

  push()
  return files.filter((file) => file.path.length > 0)
}

export const STATUS_MARK: Record<FileStatus, string> = {
  added: "A",
  deleted: "D",
  modified: "M",
  renamed: "R",
  binary: "B",
}
