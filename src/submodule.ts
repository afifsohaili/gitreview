import type { DiffFile } from "./types"

export type SubmoduleStatus = "added" | "removed" | "changed"

export type SubmoduleChange = {
  path: string
  oldSha: string | null
  newSha: string | null
  status: SubmoduleStatus
}

export type SubmoduleCommit = { sha: string; subject: string }

export type SubmoduleRange = { commits: SubmoduleCommit[]; count: number }

export type SubmoduleInfo = {
  path: string
  oldSha: string | null
  newSha: string | null
  status: SubmoduleStatus
  range?: SubmoduleRange
}

export type RunGit = (args: string[], cwd: string) => Promise<string>

export type SubmoduleRangeRead =
  | { ok: true; range: SubmoduleRange }
  | { ok: false; code: "missing-range" | "range-failed"; message: string }

const SUBPROJECT = /^[+-]Subproject commit ([0-9a-f]{7,40})$/
const INDEX_MODE = /^index ([0-9a-f]{7,40})\.\.([0-9a-f]{7,40}) (\d{6})$/
const MODE_ONLY = /^(new|deleted) file mode 160000$/
const LOG_HEADER = /^Submodule (.+?) ([0-9a-f]{7,40})\.{2,3}([0-9a-f]{7,40})(?::| \([^)]*\))$/

type Draft = {
  path: string
  oldSha: string | null
  newSha: string | null
  status: SubmoduleStatus
  submodule: boolean
}

function unquote(raw: string): string {
  const value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"')) {
    return value
      .slice(1, -1)
      .replace(/\\([\\"])/g, "$1")
      .replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
  }
  return value
}

function headerPaths(rest: string): [string, string] | null {
  const two = /^("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*")$/.exec(rest)
  if (two) return [unquote(two[1]), unquote(two[2])]
  const plain = /^(\S+) (\S+)$/.exec(rest)
  if (plain) return [unquote(plain[1]), unquote(plain[2])]
  return null
}

function stripPrefix(path: string): string {
  return path.startsWith("a/") || path.startsWith("b/") ? path.slice(2) : path
}

function isZero(sha: string | null): boolean {
  return sha !== null && /^0+$/.test(sha)
}

function shaOrNull(sha: string | null): string | null {
  return sha === null || isZero(sha) ? null : sha
}

function shortSha(sha: string | null): string {
  return isZero(sha) || sha === null ? "0000000" : sha.slice(0, 7)
}

/**
 * Parse submodule pointer changes out of `git diff` output, in both the plain
 * shape (`Subproject commit` lines under a 160000 block) and the
 * `--submodule=log` shape (`Submodule <path> old..new:` with `>` subjects).
 * Files git touches beside a submodule, such as `.gitmodules`, are ignored.
 */
export function parseSubmodulePatch(patch: string): SubmoduleChange[] {
  const changes: SubmoduleChange[] = []
  let current: Draft | null = null

  const flush = () => {
    if (current && current.submodule && current.path.length > 0) {
      changes.push({
        path: current.path,
        oldSha: shaOrNull(current.oldSha),
        newSha: shaOrNull(current.newSha),
        status: current.status,
      })
    }
    current = null
  }

  for (const rawLine of patch.split("\n")) {
    const raw = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine

    if (raw.startsWith("diff --git ")) {
      flush()
      const paths = headerPaths(raw.slice("diff --git ".length))
      const path = stripPrefix(paths?.[1] ?? raw.slice("diff --git ".length).trim())
      current = { path, oldSha: null, newSha: null, status: "changed", submodule: false }
      continue
    }

    const header = LOG_HEADER.exec(raw)
    if (header) {
      flush()
      const path = unquote(header[1])
      const oldSha = shaOrNull(header[2])
      const newSha = shaOrNull(header[3])
      const status: SubmoduleStatus =
        oldSha === null ? "added" : newSha === null ? "removed" : "changed"
      changes.push({ path, oldSha, newSha, status })
      continue
    }

    if (!current) continue

    const modeOnly = MODE_ONLY.exec(raw)
    if (modeOnly) {
      current.submodule = true
      current.status = modeOnly[1] === "new" ? "added" : "removed"
      continue
    }

    const indexMode = INDEX_MODE.exec(raw)
    if (indexMode && indexMode[3] === "160000") {
      current.submodule = true
      current.oldSha = current.oldSha ?? shaOrNull(indexMode[1])
      current.newSha = current.newSha ?? shaOrNull(indexMode[2])
      continue
    }

    const subproject = SUBPROJECT.exec(raw)
    if (subproject) {
      current.submodule = true
      if (raw.startsWith("-")) current.oldSha = subproject[1]
      else current.newSha = subproject[1]
    }
  }

  flush()
  return changes
}

/** True when a parsed diff file is a submodule pointer, by mode 160000 or a `Subproject commit` line. */
export function isSubmodulePath(file: DiffFile | undefined): boolean {
  if (!file) return false
  if ((file as DiffFile & { mode?: string }).mode === "160000") return true
  return file.hunks.some((hunk) =>
    hunk.lines.some((line) => /^Subproject commit [0-9a-f]{7,40}$/.test(line.text)),
  )
}

/** Parse `git log --oneline old..new` for one submodule into commits and a count. */
export function submoduleRange(logOutput: string): SubmoduleRange {
  const commits: SubmoduleCommit[] = []
  for (const rawLine of logOutput.split("\n")) {
    const line = (rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine).trim()
    if (line.length === 0) continue
    const space = line.indexOf(" ")
    commits.push(
      space < 0
        ? { sha: line, subject: "" }
        : { sha: line.slice(0, space), subject: line.slice(space + 1).trim() },
    )
  }
  return { commits, count: commits.length }
}

/** One line a reviewer can read instead of a bare hash pair. */
export function describeSubmodule(input: {
  path: string
  oldSha: string | null
  newSha: string | null
  range?: SubmoduleRange
}): string {
  const pair = `${input.path} ${shortSha(input.oldSha)} \u2192 ${shortSha(input.newSha)}`
  if (!input.range) return pair
  const noun = input.range.count === 1 ? "commit" : "commits"
  return `${pair} (${input.range.count} ${noun})`
}

/**
 * Read the commits a submodule bump brings. Git is injected so tests never spawn
 * a process; both a missing pointer side and an unresolvable range are typed
 * failures rather than exceptions the caller might swallow.
 */
export async function readSubmoduleRange(input: {
  cwd: string
  oldSha: string | null
  newSha: string | null
  run: RunGit
}): Promise<SubmoduleRangeRead> {
  const { cwd, oldSha, newSha, run } = input
  if (shaOrNull(oldSha) === null || shaOrNull(newSha) === null) {
    return {
      ok: false,
      code: "missing-range",
      message: `submodule range needs two commits (old ${oldSha ?? "none"}, new ${newSha ?? "none"}); open the submodule at both revisions and retry`,
    }
  }

  const range = `${oldSha}..${newSha}`
  try {
    const output = await run(["log", "--oneline", "--no-decorate", range], cwd)
    return { ok: true, range: submoduleRange(output) }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return {
      ok: false,
      code: "range-failed",
      message: `git log ${range} failed in ${cwd}: ${detail}; run git fetch inside the submodule and retry`,
    }
  }
}
