export type GitLabRepo = { host: string; path: string }

export type MergeRequestInfo = {
  iid: number
  title: string
  url: string
  sourceBranch: string
  targetBranch: string
  author: string
  draft: boolean
  additions: number
  deletions: number
  changedFiles: number
  description: string
}

export type MergeRequestFile = { path: string; additions: number; deletions: number }

export type MergeRequestDiffRefs = { baseSha: string; headSha: string; startSha: string }

export type MrReviewEvent = "COMMENT" | "APPROVE" | "REQUEST_CHANGES"

export type MrReviewComment = {
  path: string
  line: number
  side: "LEFT" | "RIGHT"
  body: string
}

export type MergeRequestReview = {
  ref: number | string
  body: string
  event: MrReviewEvent
  comments: MrReviewComment[]
}

export type SubmittedMergeRequestReview = {
  url: string
  approved: boolean
  discussions: number
  notes: number
  fallback: boolean
}

export type GlabRunCommand = { file: string; args: string[]; cwd: string; stdin?: string }
export type GlabRunResult = { stdout: string; stderr: string; code: number }
export type Runner = (command: GlabRunCommand) => Promise<GlabRunResult>

const DEFAULT_TIMEOUT_MS = 20_000
const EVENTS: readonly MrReviewEvent[] = ["COMMENT", "APPROVE", "REQUEST_CHANGES"]
const URL_PATTERN = /\/merge_requests\/(\d+)(?:\/.*)?$/

export class GlabError extends Error {
  readonly command: string
  readonly exitCode: number
  readonly detail: string

  constructor(command: string, exitCode: number, detail: string) {
    super(`${command} failed (exit ${exitCode}): ${detail}`)
    this.name = "GlabError"
    this.command = command
    this.exitCode = exitCode
    this.detail = detail
  }
}

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? ""
}

function labelOf(command: GlabRunCommand): string {
  return [command.file, ...command.args].join(" ")
}

function timeoutMs(): number {
  const raw = Number(process.env.GITREVIEW_GLAB_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_TIMEOUT_MS
}

function missingResult(file: string): GlabRunResult {
  return {
    stdout: "",
    stderr: `${file} is not installed or not on PATH; install it and retry`,
    code: 127,
  }
}

async function spawnRunner(command: GlabRunCommand): Promise<GlabRunResult> {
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

async function run(command: GlabRunCommand, ok: number[] = [0]): Promise<string> {
  const result = await runner(command)
  if (!ok.includes(result.code)) {
    const detail = firstLine(result.stderr) || firstLine(result.stdout) || "no stderr"
    throw new GlabError(labelOf(command), result.code, detail)
  }
  return result.stdout
}

function glab(args: string[], cwd: string, stdin?: string): GlabRunCommand {
  return { file: "glab", args, cwd, ...(stdin === undefined ? {} : { stdin }) }
}

function glabApi(endpoint: string, cwd: string, payload?: string): GlabRunCommand {
  const args = ["api", "--method", "POST", endpoint]
  if (payload === undefined) return glab(args, cwd)
  return glab([...args, "--input", "-", "--header", "Content-Type: application/json"], cwd, payload)
}

function parseJson(text: string, command: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text)
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object")
    return value as Record<string, unknown>
  } catch {
    throw new GlabError(command, 0, "returned invalid JSON; run the command by hand to see why")
  }
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return fallback
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback
}

function isDraft(raw: Record<string, unknown>): boolean {
  return raw.draft === true || raw.work_in_progress === true
}

function diffRefsOf(raw: Record<string, unknown>): MergeRequestDiffRefs | null {
  const value = raw.diff_refs
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null
  const refs = value as Record<string, unknown>
  const baseSha = asString(refs.base_sha)
  const headSha = asString(refs.head_sha)
  const startSha = asString(refs.start_sha)
  if (baseSha === "" || headSha === "" || startSha === "") return null
  return { baseSha, headSha, startSha }
}

function cleanRepoPath(raw: string): string | null {
  const trimmed = raw.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/, "")
  if (!trimmed.includes("/")) return null
  return trimmed
}

function repoFromRemote(line: string): GitLabRepo | null {
  const ssh = /^[\w.-]+@([\w.-]+):(.+)$/.exec(line)
  if (ssh !== null) {
    const projectPath = cleanRepoPath(ssh[2])
    if (projectPath !== null) return { host: ssh[1], path: projectPath }
  }

  try {
    const url = new URL(line)
    if (!["http:", "https:", "ssh:", "git:"].includes(url.protocol)) return null
    const projectPath = cleanRepoPath(url.pathname)
    if (projectPath !== null) return { host: url.hostname, path: projectPath }
  } catch {
    return null
  }

  return null
}

async function readMergeRequest(
  ref: number | string,
  cwd: string,
): Promise<Record<string, unknown>> {
  const command = glab(["mr", "view", String(ref), "--output", "json"], cwd)
  return parseJson(await run(command), labelOf(command))
}

export async function detectRepo(cwd: string): Promise<GitLabRepo> {
  let glabDetail = "no detail"
  try {
    const command = glab(["repo", "view", "--output", "json"], cwd)
    const raw = parseJson(await run(command), labelOf(command))
    const projectPath = asString(raw.path_with_namespace).replace(/^\/+/, "").replace(/\/+$/, "")
    if (projectPath !== "") {
      let host = "gitlab.com"
      const url = asString(raw.web_url)
      if (url !== "") {
        try {
          host = new URL(url).hostname
        } catch {
          host = "gitlab.com"
        }
      }
      return { host, path: projectPath }
    }
    glabDetail = "glab repo view returned no path_with_namespace"
  } catch (error) {
    glabDetail = error instanceof Error ? error.message : String(error)
  }

  let remotes: string
  try {
    remotes = await run({ file: "git", args: ["remote", "-v"], cwd })
  } catch (error) {
    const gitDetail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `cannot detect a GitLab repository in ${cwd}: ${glabDetail}; git remote -v failed: ${gitDetail}`,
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
    `cannot detect a GitLab repository in ${cwd}: ${glabDetail}; git remote -v listed no remote; run from a cloned repo or pass the merge request url`,
  )
}

export async function parseMrRef(input: string, cwd: string): Promise<number> {
  const trimmed = input.trim()
  const plain = /^!?(\d+)$/.exec(trimmed)
  if (plain !== null) {
    const iid = Number(plain[1])
    if (iid > 0) return iid
    throw new Error(
      `"${input}" is not a merge request number or url; pass 123, !123, a merge request url or a branch name`,
    )
  }

  const fromUrl = URL_PATTERN.exec(trimmed)
  if (fromUrl !== null) {
    const iid = Number(fromUrl[1])
    if (iid > 0) return iid
  }

  if (
    trimmed === "" ||
    /^!+$/.test(trimmed) ||
    /^#/.test(trimmed) ||
    /\s/.test(trimmed) ||
    /^https?:\/\//.test(trimmed)
  ) {
    throw new Error(
      `"${input}" is not a merge request number or url; pass 123, !123, a merge request url or a branch name`,
    )
  }

  const command = glab(["mr", "view", trimmed, "--output", "json"], cwd)
  let raw: Record<string, unknown>
  try {
    raw = parseJson(await run(command), labelOf(command))
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`no merge request matches "${input}": ${detail}`)
  }
  const iid = asNumber(raw.iid)
  if (iid <= 0) {
    throw new Error(`no merge request matches "${input}": glab returned no iid; open the merge request first`)
  }
  return iid
}

function stripDiffPath(value: string): string {
  const trimmed = value.trim()
  if (trimmed.startsWith("a/") || trimmed.startsWith("b/")) return trimmed.slice(2)
  return trimmed
}

function patchFiles(patch: string): MergeRequestFile[] {
  const files: MergeRequestFile[] = []
  let current: MergeRequestFile | null = null
  let oldPath = ""

  for (const line of patch.split("\n")) {
    const header = /^diff --git a\/(.+?) b\/(.+)$/.exec(line)
    if (header !== null) {
      current = { path: header[2], additions: 0, deletions: 0 }
      files.push(current)
      oldPath = header[1]
      continue
    }

    if (line.startsWith("--- ")) {
      oldPath = stripDiffPath(line.slice(4))
      continue
    }

    if (line.startsWith("+++ ")) {
      const next = stripDiffPath(line.slice(4))
      const path = next === "/dev/null" ? oldPath : next
      if (path !== "" && (current === null || current.path !== path)) {
        current = { path, additions: 0, deletions: 0 }
        files.push(current)
      }
      continue
    }

    if (current === null) continue
    if (line.startsWith("+")) current.additions += 1
    else if (line.startsWith("-")) current.deletions += 1
  }

  return files
}

export async function mrInfo(ref: number | string, cwd: string): Promise<MergeRequestInfo> {
  const raw = await readMergeRequest(ref, cwd)
  const iid = asNumber(raw.iid)
  const files = await mrFiles(iid > 0 ? iid : ref, cwd)
  const additions = files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0)
  const authorValue = raw.author
  const author =
    authorValue !== null && typeof authorValue === "object" && !Array.isArray(authorValue)
      ? asString((authorValue as Record<string, unknown>).username)
      : asString(authorValue)

  return {
    iid,
    title: asString(raw.title),
    url: asString(raw.web_url),
    sourceBranch: asString(raw.source_branch),
    targetBranch: asString(raw.target_branch),
    author,
    draft: isDraft(raw),
    additions,
    deletions,
    changedFiles: files.length,
    description: asString(raw.description),
  }
}

export async function mrDiff(ref: number | string, cwd: string): Promise<string> {
  return run(glab(["mr", "diff", String(ref), "--raw"], cwd))
}

export async function mrFiles(ref: number | string, cwd: string): Promise<MergeRequestFile[]> {
  return patchFiles(await mrDiff(ref, cwd))
}

function validateComments(comments: MrReviewComment[]): void {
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

function positionFor(comment: MrReviewComment, refs: MergeRequestDiffRefs): Record<string, unknown> {
  return {
    base_sha: refs.baseSha,
    start_sha: refs.startSha,
    head_sha: refs.headSha,
    position_type: "text",
    new_path: comment.path,
    old_path: comment.path,
    ...(comment.side === "RIGHT" ? { new_line: comment.line } : { old_line: comment.line }),
  }
}

function summaryBody(body: string, comments: MrReviewComment[]): string {
  const sections = comments.map((comment) => `**${comment.path}:${comment.line}**\n\n${comment.body}`)
  return [body.trim(), ...sections].filter((part) => part !== "").join("\n\n---\n\n")
}

function isPositionError(error: GlabError): boolean {
  return /position|line code|400/i.test(error.detail)
}

export async function submitReview(
  request: MergeRequestReview,
  cwd: string,
): Promise<SubmittedMergeRequestReview> {
  if (!EVENTS.includes(request.event)) {
    throw new Error(
      `unknown review event "${String(request.event)}"; use COMMENT, APPROVE or REQUEST_CHANGES`,
    )
  }
  validateComments(request.comments)

  const raw = await readMergeRequest(request.ref, cwd)
  const iid = asNumber(raw.iid)
  if (iid <= 0) {
    throw new Error(`merge request "${String(request.ref)}" returned no iid; open the merge request first`)
  }
  if (request.event === "APPROVE" && isDraft(raw)) {
    throw new Error(`cannot approve draft merge request !${iid}; mark it ready for review first`)
  }

  const base = `projects/:fullpath/merge_requests/${iid}`
  let approved = false
  if (request.event === "APPROVE") {
    await run(glabApi(`${base}/approve`, cwd))
    approved = true
  }

  const refs = diffRefsOf(raw)
  const fallbackComments: MrReviewComment[] = []
  let discussions = 0

  for (const comment of request.comments) {
    if (refs === null) {
      fallbackComments.push(comment)
      continue
    }
    try {
      const payload = JSON.stringify({ body: comment.body, position: positionFor(comment, refs) })
      await run(glabApi(`${base}/discussions`, cwd, payload))
      discussions += 1
    } catch (error) {
      if (!(error instanceof GlabError) || !isPositionError(error)) throw error
      fallbackComments.push(comment)
    }
  }

  let notes = 0
  const summary = summaryBody(request.body, fallbackComments)
  if (summary !== "") {
    await run(glabApi(`${base}/notes`, cwd, JSON.stringify({ body: summary })))
    notes = 1
  }

  return {
    url: asString(raw.web_url),
    approved,
    discussions,
    notes,
    fallback: fallbackComments.length > 0,
  }
}

export async function glabVersion(cwd: string): Promise<string> {
  const output = await run(glab(["--version"], cwd))
  const match = /(\d+\.\d+\.\d+)/.exec(output)
  if (match === null) {
    throw new GlabError("glab --version", 0, `could not read a version from "${firstLine(output)}"`)
  }
  return match[1]
}

export async function glabAvailable(cwd: string): Promise<boolean> {
  try {
    await glabVersion(cwd)
    return true
  } catch {
    return false
  }
}
