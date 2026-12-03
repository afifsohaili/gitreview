export type Repo = { owner: string; name: string; host: string }

export type PullRequestInfo = {
  number: number
  title: string
  url: string
  baseRefName: string
  headRefName: string
  author: string
  isDraft: boolean
  additions: number
  deletions: number
  changedFiles: number
  body: string
}

export type PullRequestFile = { path: string; additions: number; deletions: number }

export type ReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES"

export type ReviewComment = { path: string; line: number; side: "LEFT" | "RIGHT"; body: string }

export type ReviewRequest = {
  ref: number | string
  body: string
  event: ReviewEvent
  comments: ReviewComment[]
}

export type SubmittedReview = { id: number; url: string }

export type GhRunCommand = { file: string; args: string[]; cwd: string; stdin?: string }
export type GhRunResult = { stdout: string; stderr: string; code: number }
export type Runner = (command: GhRunCommand) => Promise<GhRunResult>

const DEFAULT_TIMEOUT_MS = 20_000
const EVENTS: readonly ReviewEvent[] = ["COMMENT", "APPROVE", "REQUEST_CHANGES"]
const PR_FIELDS =
  "number,title,url,baseRefName,headRefName,author,isDraft,additions,deletions,changedFiles,body"
const URL_PATTERN = /^https?:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/(\d+)(?:\/.*)?$/

export class GhError extends Error {
  readonly command: string
  readonly exitCode: number
  readonly detail: string

  constructor(command: string, exitCode: number, detail: string) {
    super(`${command} failed (exit ${exitCode}): ${detail}`)
    this.name = "GhError"
    this.command = command
    this.exitCode = exitCode
    this.detail = detail
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? ""
}

function labelOf(command: GhRunCommand): string {
  return [command.file, ...command.args].join(" ")
}

function timeoutMs(): number {
  const raw = Number(process.env.GITREVIEW_GH_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS
}

function missingResult(file: string): GhRunResult {
  return {
    stdout: "",
    stderr: `${file} is not installed or not on PATH; install it and retry`,
    code: 127,
  }
}

async function spawnRunner(command: GhRunCommand): Promise<GhRunResult> {
  const executable = Bun.which(command.file, { PATH: process.env.PATH })
  if (executable === null) return missingResult(command.file)

  let proc: Bun.PipedSubprocess
  try {
    proc = Bun.spawn([executable, ...command.args], {
      cwd: command.cwd,
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
    })
  } catch {
    return missingResult(command.file)
  }

  if (command.stdin !== undefined) proc.stdin.write(command.stdin)
  proc.stdin.end()

  const limit = timeoutMs()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), limit)
  })
  const work = Promise.all([
    new Response(proc.stdout).text().catch(() => ""),
    new Response(proc.stderr).text().catch(() => ""),
    proc.exited,
  ]).then(([stdout, stderr, code]) => ({ stdout, stderr, code }))

  try {
    const result = await Promise.race([work, timeout])
    if (timer !== undefined) clearTimeout(timer)
    if (result === "timeout") {
      // A timeout must not depend on the child cooperating: a shell that
      // forked a grandchild can keep the pipes open long after the parent.
      proc.kill("SIGKILL")
      void proc.stdout.cancel().catch(() => undefined)
      void proc.stderr.cancel().catch(() => undefined)
      return { stdout: "", stderr: `timed out after ${limit} ms`, code: 124 }
    }
    return result
  } catch {
    clearTimeout(timer)
    return missingResult(command.file)
  }
}

let runner: Runner = spawnRunner

export function setRunner(fn: Runner): void {
  runner = fn
}

export function resetRunner(): void {
  runner = spawnRunner
}

async function run(command: GhRunCommand, ok: number[] = [0]): Promise<string> {
  const result = await runner(command)
  if (!ok.includes(result.code)) {
    const detail = firstLine(result.stderr) || firstLine(result.stdout) || "no stderr"
    throw new GhError(labelOf(command), result.code, detail)
  }
  return result.stdout
}

function gh(args: string[], cwd: string, stdin?: string): GhRunCommand {
  return { file: "gh", args, cwd, ...(stdin === undefined ? {} : { stdin }) }
}

function parseJson(text: string, command: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object")
    return value as Record<string, unknown>
  } catch {
    throw new GhError(command, 0, "returned invalid JSON; run the command by hand to see why")
  }
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback
}

function repoFromRemote(line: string): Repo | null {
  const ssh = /^[\w.-]+@([\w.-]+):([^/]+)\/(.+?)(?:\.git)?$/.exec(line)
  if (ssh) return { host: ssh[1], owner: ssh[2], name: ssh[3] }

  const withScheme = /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([\w.-]+)\/([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(line)
  if (withScheme) return { host: withScheme[1], owner: withScheme[2], name: withScheme[3] }

  return null
}

export async function detectRepo(cwd: string): Promise<Repo> {
  let ghDetail = "no detail"
  try {
    const raw = parseJson(await run(gh(["repo", "view", "--json", "owner,name,url"], cwd)), "gh repo view")
    const ownerValue = raw.owner
    const owner =
      typeof ownerValue === "string"
        ? ownerValue
        : ownerValue !== null && typeof ownerValue === "object"
          ? asString((ownerValue as Record<string, unknown>).login)
          : ""
    const name = asString(raw.name)
    const url = asString(raw.url)
    if (owner !== "" && name !== "") {
      const host = url === "" ? "github.com" : new URL(url).hostname
      return { owner, name, host }
    }
    ghDetail = "gh repo view returned no owner or name"
  } catch (error) {
    ghDetail = error instanceof Error ? error.message : String(error)
  }

  let remotes: string
  try {
    remotes = await run({ file: "git", args: ["remote", "-v"], cwd })
  } catch (error) {
    const gitDetail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `cannot detect a GitHub repository in ${cwd}: ${ghDetail}; git remote -v failed: ${gitDetail}`,
    )
  }

  const lines = remotes
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const ordered = [...lines.filter((line) => line.startsWith("origin\t")), ...lines]
  for (const line of ordered) {
    const url = line.split(/\s+/)[1]
    if (url === undefined) continue
    const repo = repoFromRemote(url)
    if (repo !== null) return repo
  }

  throw new Error(
    `cannot detect a GitHub repository in ${cwd}: ${ghDetail}; git remote -v listed no remote; run from a cloned repo or pass the pull request url`,
  )
}

export async function parsePrRef(input: string, cwd: string): Promise<number> {
  const trimmed = input.trim()
  if (/^#?\d+$/.test(trimmed)) {
    const number = Number(trimmed.replace(/^#/, ""))
    if (number > 0) return number
    throw new Error(`"${input}" is not a pull request number or url; pass 123, #123, a pull url or a branch name`)
  }
  const fromUrl = URL_PATTERN.exec(trimmed)
  if (fromUrl !== null) {
    const number = Number(fromUrl[1])
    if (number > 0) return number
  }
  if (trimmed === "" || /^#+$/.test(trimmed) || /\s/.test(trimmed) || /^https?:\/\//.test(trimmed)) {
    throw new Error(`"${input}" is not a pull request number or url; pass 123, #123, a pull url or a branch name`)
  }

  const command = gh(["pr", "view", trimmed, "--json", "number"], cwd)
  let raw: Record<string, unknown>
  try {
    raw = parseJson(await run(command), labelOf(command))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`no pull request matches "${input}": ${detail}`)
  }
  const number = asNumber(raw.number)
  if (number <= 0) {
    throw new Error(`no pull request matches "${input}": gh returned no number; open the pull request first`)
  }
  return number
}

export async function prInfo(ref: number | string, cwd: string): Promise<PullRequestInfo> {
  const command = gh(["pr", "view", String(ref), "--json", PR_FIELDS], cwd)
  const raw = parseJson(await run(command), labelOf(command))
  const authorValue = raw.author
  const author =
    authorValue !== null && typeof authorValue === "object"
      ? asString((authorValue as Record<string, unknown>).login)
      : asString(authorValue)

  return {
    number: asNumber(raw.number),
    title: asString(raw.title),
    url: asString(raw.url),
    baseRefName: asString(raw.baseRefName),
    headRefName: asString(raw.headRefName),
    author,
    isDraft: raw.isDraft === true,
    additions: asNumber(raw.additions),
    deletions: asNumber(raw.deletions),
    changedFiles: asNumber(raw.changedFiles),
    body: asString(raw.body),
  }
}

export async function prDiff(ref: number | string, cwd: string): Promise<string> {
  return run(gh(["pr", "diff", String(ref)], cwd))
}

export async function prFiles(ref: number | string, cwd: string): Promise<PullRequestFile[]> {
  const command = gh(["pr", "view", String(ref), "--json", "files"], cwd)
  const raw = parseJson(await run(command), labelOf(command))
  const files = Array.isArray(raw.files) ? raw.files : []
  return files
    .filter((file): file is Record<string, unknown> => file !== null && typeof file === "object")
    .map((file) => ({
      path: asString(file.path),
      additions: asNumber(file.additions),
      deletions: asNumber(file.deletions),
    }))
}

function validateComments(comments: ReviewComment[]): void {
  comments.forEach((comment, index) => {
    if (typeof comment.path !== "string" || comment.path.trim() === "") {
      throw new Error(`submitReview: comment ${index} has no path; every comment needs a file path`)
    }
    if (!Number.isInteger(comment.line) || comment.line <= 0) {
      throw new Error(
        `submitReview: comment ${index} has invalid line ${String(comment.line)}; line must be a positive integer`,
      )
    }
    if (comment.side !== "LEFT" && comment.side !== "RIGHT") {
      throw new Error(
        `submitReview: comment ${index} has invalid side ${String(comment.side)}; use LEFT or RIGHT`,
      )
    }
    if (typeof comment.body !== "string" || comment.body.trim() === "") {
      throw new Error(`submitReview: comment ${index} has an empty body; write a comment before submitting`)
    }
  })
}

export async function submitReview(request: ReviewRequest, cwd: string): Promise<SubmittedReview> {
  if (!EVENTS.includes(request.event)) {
    throw new Error(
      `unknown review event "${String(request.event)}"; use COMMENT, APPROVE or REQUEST_CHANGES`,
    )
  }
  validateComments(request.comments)

  const info = await prInfo(request.ref, cwd)
  if (request.event === "APPROVE" && info.isDraft) {
    throw new Error(
      `cannot approve draft pull request #${info.number}; mark it ready for review first`,
    )
  }

  const repo = await detectRepo(cwd)
  const payload = JSON.stringify({
    body: request.body,
    event: request.event,
    comments: request.comments,
  })
  const endpoint = `repos/${repo.owner}/${repo.name}/pulls/${info.number}/reviews`
  const command = gh(["api", "--method", "POST", endpoint, "--input", "-"], cwd, payload)
  const raw = parseJson(await run(command), labelOf(command))

  return {
    id: asNumber(raw.id),
    url: asString(raw.html_url, info.url),
  }
}

export async function ghVersion(cwd: string): Promise<string> {
  const output = await run(gh(["--version"], cwd))
  const match = /^gh version (\S+)/.exec(output.trim())
  if (match === null) {
    throw new GhError("gh --version", 0, `could not read a version from "${firstLine(output)}"`)
  }
  return match[1]
}

export async function ghAvailable(cwd: string): Promise<boolean> {
  try {
    await ghVersion(cwd)
    return true
  } catch {
    return false
  }
}
