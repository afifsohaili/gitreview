import { parsePatch } from "./patch"
import type { DiffFile } from "./types"

export type Commit = {
  sha: string
  short: string
  author: string
  time: number
  subject: string
  body: string
}

export type CommitDiff = { sha: string; files: DiffFile[] }

export type CommitStat = {
  sha: string
  additions: number
  deletions: number
  files: number
  sourceFiles: number
  testFiles: number
  sensitivePaths: string[]
}

export type CommitRiskLabel = "low" | "medium" | "high" | "critical"

export type CommitRisk = {
  score: number
  label: CommitRiskLabel
  reasons: string[]
}

export type CommitProgress = {
  total: number
  seen: number
  remaining: number
  percent: number
}

export type ReviewStrategy = "chronological" | "risk"

export type ReviewOrderOptions = {
  strategy: ReviewStrategy
  stats?: readonly CommitStat[]
}

export type CommitFailureCode = "not-a-repo" | "bad-base" | "git-failed"

export type CommitRead =
  | { ok: true; commits: Commit[] }
  | { ok: false; code: CommitFailureCode; message: string }

export type CommitDiffRead =
  | { ok: true; sha: string; files: DiffFile[] }
  | { ok: false; code: CommitFailureCode; message: string }

export type CommitRun = (args: string[], cwd: string) => Promise<string>

export type ReadCommitsInput = {
  cwd: string
  base: string
  run?: CommitRun
  limit?: number
}

export type ReadCommitDiffInput = {
  cwd: string
  sha: string
  run?: CommitRun
}

export const COMMIT_FORMAT = "%H%x00%h%x00%an%x00%at%x00%s%x00%b%x1e"
export const MAX_COMMIT_RISK = 100
export const COMMIT_RISK_WEIGHTS = {
  noTests: 25,
  sensitive: 35,
  manyFiles: 20,
  someFiles: 8,
} as const

const RECORD = "\x1e"
const FIELD = "\x00"
const COMMIT_HEADER = /(?:^|\n)commit ([0-9a-f]{7,64})/
const BARE_SHA = /^([0-9a-f]{7,64})$/

function cleanBody(body: string): string {
  return body.replace(/\n+$/, "")
}

/**
 * Parse `git log --format=<COMMIT_FORMAT> --reverse`. Records end with the
 * ASCII record separator; git appends a newline after it, so the next record
 * starts with one. A malformed record is skipped rather than throwing: one odd
 * commit should not hide the rest of the branch.
 */
export function parseCommitLog(output: string): Commit[] {
  if (output.length === 0) return []
  const normalized = output.replace(/\r\n/g, "\n")
  const commits: Commit[] = []

  for (const chunk of normalized.split(RECORD)) {
    const record = chunk.replace(/^\n+/, "")
    if (record.trim().length === 0) continue

    const fields = record.split(FIELD)
    if (fields.length < 6) continue

    const sha = fields[0].trim()
    if (sha.length === 0) continue

    const time = Number.parseInt(fields[3], 10)
    const short = fields[1].trim()
    commits.push({
      sha,
      short: short.length > 0 ? short : sha.slice(0, 7),
      author: fields[2],
      time: Number.isFinite(time) ? Math.max(0, time) : 0,
      subject: fields[4],
      body: cleanBody(fields.slice(5).join(FIELD)),
    })
  }

  return commits
}

function headerSha(header: string): string {
  const named = COMMIT_HEADER.exec(header)
  if (named) return named[1]

  for (const raw of header.split("\n")) {
    const bare = BARE_SHA.exec(raw.trim())
    if (bare) return bare[1]
  }

  return ""
}

/**
 * A commit's patch, as `git show` writes it: an optional `commit <sha>` header,
 * then the same `diff --git` blocks `parsePatch` already understands. The sha
 * is the header's when present; callers that know it pass it through.
 */
export function parseCommitDiff(output: string): { sha: string; files: DiffFile[] } {
  if (output.length === 0) return { sha: "", files: [] }

  const lines = output.split("\n")
  const start = lines.findIndex((line) => line.startsWith("diff --git "))
  const header = start === -1 ? output : lines.slice(0, start).join("\n")
  const files = start === -1 ? [] : parsePatch(lines.slice(start).join("\n"))

  return { sha: headerSha(header), files }
}

const spawnGit: CommitRun = async (args, cwd) => {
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

function isRepositoryError(text: string): boolean {
  return text.includes("not a git repository") || text.includes("not a repository")
}

function isRevisionError(text: string): boolean {
  return (
    text.includes("unknown revision") ||
    text.includes("bad revision") ||
    text.includes("bad object") ||
    text.includes("ambiguous argument") ||
    text.includes("not a valid object name") ||
    text.includes("does not have any commits yet")
  )
}

function detailOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function readFailure(
  code: CommitFailureCode,
  range: string,
  cwd: string,
  detail: string,
): { ok: false; code: CommitFailureCode; message: string } {
  if (code === "not-a-repo") {
    return {
      ok: false,
      code,
      message: `git log ${range} in ${cwd}: not a git repository (${detail}); cd into the repository root and retry`,
    }
  }
  if (code === "bad-base") {
    return {
      ok: false,
      code,
      message: `git log ${range} in ${cwd}: ${detail}; check the base branch or pass a valid base, then retry`,
    }
  }
  return {
    ok: false,
    code,
    message: `git log ${range} failed in ${cwd} (${detail}); check the branch has commits, then retry`,
  }
}

/**
 * The commits between `base` and HEAD, oldest first. Git is injected so tests
 * never spawn a process; a missing repository, an unknown base and any other
 * exit come back typed. `limit` keeps the newest N, still oldest first.
 */
export async function readCommits(input: ReadCommitsInput): Promise<CommitRead> {
  const { cwd } = input
  const base = input.base.trim()
  const range = `${base}..HEAD`

  if (base.length === 0) {
    return {
      ok: false,
      code: "bad-base",
      message: `readCommits in ${cwd}: base is empty; pass a branch or sha to review from, then retry`,
    }
  }

  const limit = input.limit !== undefined && Number.isInteger(input.limit) && input.limit > 0 ? input.limit : null
  const args = ["log", `--format=${COMMIT_FORMAT}`, "--reverse"]
  if (limit !== null) args.push("-n", String(limit))
  args.push(range)

  try {
    const output = await (input.run ?? spawnGit)(args, cwd)
    const parsed = parseCommitLog(output)
    const commits = limit !== null && parsed.length > limit ? parsed.slice(-limit) : parsed
    return { ok: true, commits }
  } catch (error) {
    const detail = detailOf(error)
    if (isRepositoryError(detail)) return readFailure("not-a-repo", range, cwd, detail)
    if (isRevisionError(detail)) return readFailure("bad-base", range, cwd, detail)
    return readFailure("git-failed", range, cwd, detail)
  }
}

/** One commit's patch, with the same typed failures as the commit list. */
export async function readCommitDiff(input: ReadCommitDiffInput): Promise<CommitDiffRead> {
  const { cwd } = input
  const sha = input.sha.trim()

  if (sha.length === 0) {
    return {
      ok: false,
      code: "bad-base",
      message: `readCommitDiff in ${cwd}: sha is empty; pass the commit to review, then retry`,
    }
  }

  const args = ["show", "--format=%H", "-M", "--src-prefix=a/", "--dst-prefix=b/", "--unified=3", sha]

  try {
    const parsed = parseCommitDiff(await (input.run ?? spawnGit)(args, cwd))
    return { ok: true, sha: parsed.sha.length > 0 ? parsed.sha : sha, files: parsed.files }
  } catch (error) {
    const detail = detailOf(error)
    if (isRepositoryError(detail)) {
      return {
        ok: false,
        code: "not-a-repo",
        message: `git show ${sha} in ${cwd}: not a git repository (${detail}); cd into the repository root and retry`,
      }
    }
    if (isRevisionError(detail)) {
      return {
        ok: false,
        code: "bad-base",
        message: `git show ${sha} in ${cwd}: ${detail}; check the sha exists on the branch, then retry`,
      }
    }
    return {
      ok: false,
      code: "git-failed",
      message: `git show ${sha} failed in ${cwd} (${detail}); check the commit has a patch, then retry`,
    }
  }
}

function isTestPath(path: string): boolean {
  if (/(^|\/)(__tests__|test|tests|spec|specs)\//i.test(path)) return true
  if (/\.(test|spec)\.[^/]+$/i.test(path)) return true
  if (/_test\.(go|py|rb)$/i.test(path)) return true
  return /^test_.*\.py$/i.test(path)
}

function isDocsPath(path: string): boolean {
  if (/\.(md|mdx|rst|txt)$/i.test(path)) return true
  if (/(^|\/)(docs?|documentation)\//i.test(path)) return true
  return /(^|\/)(LICENSE|LICENCE|CHANGELOG|NOTICE|AUTHORS)$/i.test(path)
}

function isConfigPath(path: string): boolean {
  if (/(^|\/)\.github\//.test(path)) return true
  if (/(^|\/)(Dockerfile|Makefile|Jenkinsfile|Procfile)$/.test(path)) return true
  if (/\.(ya?ml|toml|ini|lock)$/i.test(path)) return true
  if (/\.config\.[^/]+$/i.test(path)) return true
  if (/(^|\/)\.env(\.[^/]*)?$/i.test(path)) return true
  return /(^|\/)(package|package-lock|tsconfig|jsconfig|bunfig)\.(json|jsonc)$/i.test(path)
}

function isSourcePath(path: string): boolean {
  return !isTestPath(path) && !isDocsPath(path) && !isConfigPath(path)
}

const SENSITIVE_PATHS = [
  /(^|\/)(auth|oauth|login|signin|session|passport|jwt|password|token)s?(\/|\.|$)/i,
  /(^|\/)(payment|billing|stripe|invoice|checkout|subscription|pricing)s?(\/|\.|$)/i,
  /(^|\/)(crypto|crypt|encryption|encrypt|decrypt|hmac|secrets?)(\/|\.|$)/i,
  /(^|\/)(migrations?|migrate)(\/|\.|$)|\.sql$/i,
  /(^|\/)(config|configs|settings|conf)(\/|\.|$)|\.env(\.[^/]*)?$/i,
  /(^|\/)\.github\/workflows\//i,
]

function isSensitivePath(path: string): boolean {
  return SENSITIVE_PATHS.some((pattern) => pattern.test(path))
}

/**
 * Additions, deletions and file counts for every commit, matched by sha. A
 * commit whose patch was not loaded reports zeros instead of borrowing another
 * commit's numbers.
 */
export function commitStats(
  commits: readonly Commit[],
  diffs: readonly CommitDiff[],
): CommitStat[] {
  const bySha = new Map<string, DiffFile[]>()
  for (const diff of diffs) bySha.set(diff.sha, diff.files)

  return commits.map((commit) => {
    const files = bySha.get(commit.sha) ?? []
    let additions = 0
    let deletions = 0
    let sourceFiles = 0
    let testFiles = 0
    const sensitivePaths: string[] = []

    for (const file of files) {
      additions += file.additions
      deletions += file.deletions
      if (isTestPath(file.path)) testFiles++
      else if (isSourcePath(file.path)) sourceFiles++
      if (isSensitivePath(file.path) && !sensitivePaths.includes(file.path)) sensitivePaths.push(file.path)
    }

    return {
      sha: commit.sha,
      additions,
      deletions,
      files: files.length,
      sourceFiles,
      testFiles,
      sensitivePaths,
    }
  })
}

function locWeight(loc: number): number {
  if (loc >= 1000) return 40
  if (loc >= 400) return 25
  if (loc >= 150) return 15
  if (loc >= 50) return 8
  return 0
}

function fileWeight(files: number): number {
  if (files >= 25) return COMMIT_RISK_WEIGHTS.manyFiles
  if (files >= 10) return COMMIT_RISK_WEIGHTS.someFiles
  return 0
}

/** Low under 25, medium 25–49, high 50–74, critical 75+. */
export function commitRiskLabel(score: number): CommitRiskLabel {
  if (!Number.isFinite(score)) return "low"
  const value = Math.max(0, Math.min(MAX_COMMIT_RISK, score))
  if (value < 25) return "low"
  if (value < 50) return "medium"
  if (value < 75) return "high"
  return "critical"
}

/**
 * Risk for one commit: large, no test change, sensitive path. Weights are fixed
 * so the same branch always ranks the same way, and every reason carries its
 * weight so the order stays auditable.
 */
export function commitRisk(stat: CommitStat): CommitRisk {
  const reasons: string[] = []
  let total = 0
  const add = (reason: string, weight: number): void => {
    if (weight <= 0) return
    reasons.push(`${reason} +${weight}`)
    total += weight
  }

  const loc = Math.max(0, stat.additions + stat.deletions)
  add(`${loc} changed lines`, locWeight(loc))
  add(`${stat.files} files`, fileWeight(stat.files))
  if (stat.sourceFiles > 0 && stat.testFiles === 0) add("no test change", COMMIT_RISK_WEIGHTS.noTests)
  if (stat.sensitivePaths.length > 0) add(`sensitive path: ${stat.sensitivePaths[0]}`, COMMIT_RISK_WEIGHTS.sensitive)

  const score = Math.min(MAX_COMMIT_RISK, total)
  return { score, label: commitRiskLabel(score), reasons }
}

/**
 * Chronological is oldest first. Risk is highest score first, ties oldest
 * first. The input array is not touched; a missing stat scores zero.
 */
export function reviewOrder(
  commits: readonly Commit[],
  options: ReviewOrderOptions,
): Commit[] {
  const scores = new Map<string, number>()
  if (options.strategy === "risk") {
    for (const stat of options.stats ?? []) scores.set(stat.sha, commitRisk(stat).score)
  }

  return commits
    .map((commit, index) => ({ commit, index, score: scores.get(commit.sha) ?? 0 }))
    .sort((left, right) => {
      if (options.strategy === "risk" && left.score !== right.score) return right.score - left.score
      return left.commit.time - right.commit.time || left.index - right.index
    })
    .map((entry) => entry.commit)
}

/** How much of the branch has been reviewed, counting only commits on it. */
export function progress(commits: readonly Commit[], seen: Iterable<string>): CommitProgress {
  const reviewed = new Set(seen)
  const count = commits.filter((commit) => reviewed.has(commit.sha)).length
  const total = commits.length
  return {
    total,
    seen: count,
    remaining: total - count,
    percent: total === 0 ? 0 : Math.round((count / total) * 100),
  }
}

/** The next commit, wrapping past the end. Unknown current starts at the first. */
export function nextCommit(commits: readonly Commit[], current: string | null): Commit | null {
  if (commits.length === 0) return null
  const index = current === null ? -1 : commits.findIndex((commit) => commit.sha === current)
  if (index === -1) return commits[0]
  return commits[(index + 1) % commits.length]
}

/** The previous commit, wrapping before the start. Unknown current starts last. */
export function previousCommit(commits: readonly Commit[], current: string | null): Commit | null {
  if (commits.length === 0) return null
  const index = current === null ? -1 : commits.findIndex((commit) => commit.sha === current)
  if (index === -1) return commits[commits.length - 1]
  return commits[(index - 1 + commits.length) % commits.length]
}

/** One line for the top of the review prompt; the body stays out of the header. */
export function commitPrompt(commit: Commit): string {
  const short = commit.short.length > 0 ? commit.short : commit.sha.slice(0, 7)
  const head = `Review commit ${short} — ${commit.subject}`
  return commit.author.length > 0 ? `${head} — ${commit.author}` : head
}
