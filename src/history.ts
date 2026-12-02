import { parsePatch } from "./patch"
import type { DiffFile } from "./types"

export const HISTORY_LIMIT = 30

export type HistoryFileStat = {
  path: string
  additions: number
  deletions: number
}

export type HistoryCommit = {
  sha: string
  author: string
  time: number
  subject: string
}

export type LogCommit = HistoryCommit & { files: HistoryFileStat[] }

export type FileCommit = HistoryCommit & { patch: DiffFile[] }

export type HistoryAuthor = {
  author: string
  commits: number
}

export type HistorySummary = {
  commits: number
  authors: HistoryAuthor[]
  oldest: HistoryCommit | null
  newest: HistoryCommit | null
}

export type HistoryFailureCode = "not-a-repo" | "no-such-file" | "git-failed"

export type HistoryRead =
  | { ok: true; commits: FileCommit[] }
  | { ok: false; code: HistoryFailureCode; message: string }

export type HistoryRun = (args: string[], cwd: string) => Promise<string>

export type FileHistoryInput = {
  cwd: string
  path: string
  limit?: number
  run?: HistoryRun
}

const NUL_HEADER = 3
const SHA = /^[0-9a-f]{7,40}$/
const COMMIT_LINE = /^commit ([0-9a-f]{7,40})(?: .*)?$/
const NUMSTAT = /^(\d+|-)\t(\d+|-)\t(.+)$/
const DAY_SECONDS = 24 * 60 * 60

/** git quotes paths with spaces or non-printables; unwrap and unescape them. */
function unquote(raw: string): string {
  let value = raw.trim()
  if (value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1)
    value = value
      .replace(/\\([\\"])/g, "$1")
      .replace(/\\([0-7]{3})/g, (_, oct: string) => String.fromCharCode(parseInt(oct, 8)))
  }
  return value
}

function count(raw: string): number {
  return raw === "-" ? 0 : Number.parseInt(raw, 10)
}

type Draft = {
  sha: string
  author: string
  time: number
  subject: string
  lines: string[]
}

function finish(draft: Draft): FileCommit {
  return {
    sha: draft.sha,
    author: draft.author,
    time: draft.time,
    subject: draft.subject,
    patch: parsePatch(draft.lines.join("\n")),
  }
}

function nulHeader(line: string): string[] | null {
  const parts = line.split("\0")
  if (parts.length !== NUL_HEADER + 1) return null
  if (!SHA.test(parts[0] ?? "")) return null
  return parts
}

/**
 * Parse `git log --format=%H%x00%an%x00%at%x00%s --numstat`. A commit header
 * carries NUL separators so a subject may contain any punctuation; the numstat
 * lines follow a blank line and report `-` for binary files.
 */
export function parseLog(output: string): LogCommit[] {
  const commits: LogCommit[] = []
  let current: LogCommit | null = null

  for (const raw of output.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw
    const header = nulHeader(line)
    if (header) {
      current = {
        sha: header[0]!,
        author: header[1]!,
        time: countOf(header[2]!),
        subject: header[3]!,
        files: [],
      }
      commits.push(current)
      continue
    }
    if (!current || line.length === 0) continue
    const stat = NUMSTAT.exec(line)
    if (!stat) continue
    current.files.push({
      path: unquote(stat[3]!),
      additions: count(stat[1]!),
      deletions: count(stat[2]!),
    })
  }

  return commits
}

function countOf(raw: string): number {
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) ? value : 0
}

function dateSeconds(raw: string): number {
  const parsed = Date.parse(raw.trim())
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : 0
}

/**
 * Parse `git log -p --follow` output. Two header shapes are accepted: the
 * classic `commit`/`Author:`/`Date:` block, and the NUL header this module asks
 * git for. Every line of a block feeds `parsePatch`, which ignores the message
 * and keeps the hunks.
 */
export function parseFileLog(output: string): FileCommit[] {
  const commits: FileCommit[] = []
  let draft: Draft | null = null

  const flush = () => {
    if (draft) commits.push(finish(draft))
  }

  for (const raw of output.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw

    const header = nulHeader(line)
    if (header) {
      flush()
      draft = {
        sha: header[0]!,
        author: header[1]!,
        time: countOf(header[2]!),
        subject: header[3]!,
        lines: [],
      }
      continue
    }

    const classic = COMMIT_LINE.exec(line)
    if (classic) {
      flush()
      draft = { sha: classic[1]!, author: "", time: 0, subject: "", lines: [] }
      continue
    }

    if (!draft) continue
    draft.lines.push(line)

    if (draft.author === "" && line.startsWith("Author: ")) {
      draft.author = line.slice("Author: ".length).replace(/ <[^>]*>$/, "")
      continue
    }
    if (draft.time === 0 && line.startsWith("Date:")) {
      draft.time = dateSeconds(line.slice("Date:".length))
      continue
    }
    if (draft.subject === "" && /^ {4}\S/.test(line)) {
      draft.subject = line.trim()
    }
  }

  flush()
  return commits
}

/** Distinct authors, busiest first, plus the oldest and newest commit. */
export function historySummary(commits: readonly HistoryCommit[]): HistorySummary {
  const counts = new Map<string, number>()
  let oldest: HistoryCommit | null = null
  let newest: HistoryCommit | null = null

  for (const commit of commits) {
    counts.set(commit.author, (counts.get(commit.author) ?? 0) + 1)
    if (!oldest || commit.time < oldest.time) oldest = commit
    if (!newest || commit.time > newest.time) newest = commit
  }

  const authors = [...counts.entries()]
    .map(([author, total]) => ({ author, commits: total }))
    .sort((left, right) => right.commits - left.commits || left.author.localeCompare(right.author))

  return { commits: commits.length, authors, oldest, newest }
}

/** Compact age for a picker row: today, 3d, 2w, 4mo, 1y. */
export function formatAge(time: number, now: number): string {
  const days = Math.max(0, Math.floor((now / 1000 - time) / DAY_SECONDS))
  if (days < 1) return "today"
  if (days < 7) return `${days}d`
  if (days < 30) return `${Math.floor(days / 7)}w`
  if (days < 365) return `${Math.floor(days / 30)}mo`
  return `${Math.floor(days / 365)}y`
}

export const spawnGit: HistoryRun = async (args, cwd) => {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ])
  const code = await proc.exited
  if (code !== 0) {
    const detail = err.trim().split("\n")[0] || out.trim().split("\n")[0] || "no stderr"
    throw new Error(`git ${args.join(" ")} failed (exit ${code}): ${detail}`)
  }
  return out
}

function classify(detail: string): HistoryFailureCode {
  const text = detail.toLowerCase()
  if (text.includes("not a git repository") || text.includes("not a repository")) return "not-a-repo"
  if (
    text.includes("no such path") ||
    text.includes("no such file") ||
    text.includes("does not exist in") ||
    text.includes("pathspec")
  ) {
    return "no-such-file"
  }
  return "git-failed"
}

function failure(
  code: HistoryFailureCode,
  command: string,
  cwd: string,
  detail: string,
): HistoryRead {
  const head =
    code === "not-a-repo"
      ? `${command} in ${cwd}: not a git repository (${detail}); cd into the repository root and retry`
      : code === "no-such-file"
        ? `${command} in ${cwd}: no such path (${detail}); check the path or trace a committed file and retry`
        : `${command} failed in ${cwd} (${detail}); check the path and the branch, then retry`
  return { ok: false, code, message: head }
}

/**
 * Read the commits that touched one path, newest first. Git is injected so
 * tests never spawn a process; a missing repository, a missing path and any
 * other exit come back typed.
 */
export async function readFileHistory(input: FileHistoryInput): Promise<HistoryRead> {
  const { cwd, path: file } = input
  const run = input.run ?? spawnGit
  const limit = Math.max(1, Math.floor(input.limit ?? HISTORY_LIMIT))
  const command = `git log --follow -- ${file}`

  if (file.trim().length === 0) {
    return {
      ok: false,
      code: "git-failed",
      message: `history in ${cwd}: empty path; pass a repo-relative path and retry`,
    }
  }

  const args = [
    "log",
    "--follow",
    "-n",
    String(limit),
    "-p",
    "--no-color",
    "--format=%H%x00%an%x00%at%x00%s",
    "--",
    file,
  ]

  try {
    const output = await run(args, cwd)
    const commits = parseFileLog(output)
      .sort((left, right) => right.time - left.time)
      .slice(0, limit)
    return { ok: true, commits }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    return failure(classify(detail), command, cwd, detail)
  }
}
