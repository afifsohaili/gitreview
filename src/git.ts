import fs from "node:fs/promises"
import path from "node:path"
import { binaryNote, describeBinary } from "./binary"
import { parsePatch, parsePatchDetailed } from "./patch"
import {
  describeSubmodule,
  isSubmodulePath,
  parseSubmodulePatch,
  type SubmoduleChange,
  type SubmoduleInfo,
  type SubmoduleStatus,
} from "./submodule"
import type { DiffFile, FileStatus } from "./types"

export type DiffOptions = {
  cwd: string
  base: string
  context: number
  pathspecs: string[]
  untracked: boolean
  staged?: boolean
  mergeBase?: boolean
  since?: string
  readBinary?: BinaryReader
}

export type BinarySource = {
  cwd: string
  base: string
  path: string
  oldPath: string
  status: FileStatus
}

export type BinarySides = { before?: Uint8Array; after?: Uint8Array }

/** Reads both sides of a binary file. Inject it so tests never spawn `git show`. */
export type BinaryReader = (input: BinarySource) => Promise<BinarySides>

export type LoadNoteParts = {
  untracked?: number
  largeSkipped?: number
  failed?: number
  warnings?: number
  binary?: number
  metadataFailed?: number
}

export type GitResult = { files: DiffFile[]; note: string; base: string }

/** The status line parts, in the order the reviewer reads them. */
export function composeNote(parts: LoadNoteParts): string {
  const list: string[] = []
  if (parts.untracked) list.push(`${parts.untracked} untracked`)
  if (parts.largeSkipped) list.push(`${parts.largeSkipped} large skipped`)
  if (parts.failed) list.push(`${parts.failed} failed to load`)
  if (parts.warnings) list.push(`${parts.warnings} warning${parts.warnings === 1 ? "" : "s"}`)
  if (parts.binary) list.push(`${parts.binary} binary`)
  if (parts.metadataFailed) list.push(`${parts.metadataFailed} binary metadata failed`)
  return list.join(", ")
}

const UNTRACKED_LIMIT = 300
const UNTRACKED_CONCURRENCY = 8
const MAX_UNTRACKED_BYTES = 1024 * 1024

function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? ""
}

async function run(args: string[], cwd: string, ok: number[] = [0]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (!ok.includes(code)) {
    const detail = firstLine(err) || firstLine(out) || "no stderr"
    throw new Error(`git ${args.join(" ")} failed (exit ${code}): ${detail}`)
  }
  return out
}

/** Run `fn` over every item with at most `limit` promises in flight, results in input order. */
export async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  const width = Math.max(1, Math.min(limit, items.length))
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index], index)
    }
  }
  await Promise.all(Array.from({ length: width }, () => worker()))
  return results
}

export async function currentBranch(cwd: string): Promise<string> {
  try {
    return (await run(["branch", "--show-current"], cwd)).trim()
  } catch {
    return ""
  }
}

export async function headSha(cwd: string): Promise<string | null> {
  try {
    return (await run(["rev-parse", "HEAD"], cwd)).trim()
  } catch {
    return null
  }
}

export async function headMtimeMs(cwd: string): Promise<number> {
  try {
    return (await fs.stat(path.join(cwd, ".git", "HEAD"))).mtimeMs
  } catch {
    return 0
  }
}

export async function repoRoot(cwd: string): Promise<string> {
  return (await run(["rev-parse", "--show-toplevel"], cwd)).trim()
}

async function hasHead(cwd: string): Promise<boolean> {
  try {
    await run(["rev-parse", "--verify", "HEAD"], cwd)
    return true
  } catch {
    return false
  }
}

export async function resolveBase(cwd: string, base?: string): Promise<string> {
  if (base) return base
  try {
    return (await run(["rev-parse", "--abbrev-ref", "origin/HEAD"], cwd)).trim()
  } catch {
    return "HEAD"
  }
}

/** Files git reports as untracked, repo-relative. */
async function untrackedFiles(cwd: string, pathspecs: string[]): Promise<string[]> {
  const args = ["ls-files", "--others", "--exclude-standard", "-z"]
  if (pathspecs.length > 0) args.push("--", ...pathspecs)
  const out = await run(args, cwd)
  return out.split("\0").filter((path) => path.length > 0)
}

/**
 * `git diff` has no `--since` of its own, so a since review starts at the last
 * commit before the date. Falls back to HEAD when no commit is that old.
 */
async function baseBefore(cwd: string, since: string): Promise<string> {
  try {
    return (await run(["rev-list", "-1", `--before=${since}`, "HEAD"], cwd)).trim()
  } catch {
    return ""
  }
}

async function mergeBaseOf(cwd: string, base: string): Promise<string> {
  try {
    return (await run(["merge-base", base, "HEAD"], cwd)).trim()
  } catch {
    return ""
  }
}

type UntrackedLoad = { files: DiffFile[]; skipped: boolean; failed?: boolean }

/**
 * One `git diff --no-index` per untracked file, eight at a time. A 300-file
 * branch is 300 spawns; serialising them is what made startup slow.
 */
async function loadUntracked(opts: DiffOptions): Promise<{ files: DiffFile[]; skipped: number; failed: number }> {
  const candidates = (await untrackedFiles(opts.cwd, opts.pathspecs)).slice(0, UNTRACKED_LIMIT)
  const loaded = await mapPool<string, UntrackedLoad>(candidates, UNTRACKED_CONCURRENCY, async (relative) => {
    const size = await fs.stat(path.join(opts.cwd, relative)).then((info) => info.size).catch(() => 0)
    if (size > MAX_UNTRACKED_BYTES) return { files: [], skipped: true }

    try {
      const patch = await run(
        ["diff", "--no-index", "-M", "--src-prefix=a/", "--dst-prefix=b/", `--unified=${opts.context}`, "--", "/dev/null", relative],
        opts.cwd,
        [0, 1],
      )
      const parsed = parsePatch(patch)
      return { files: parsed, skipped: false }
    } catch {
      return { files: [], skipped: false, failed: true }
    }
  })

  return {
    files: loaded.flatMap((entry) => entry.files),
    skipped: loaded.filter((entry) => entry.skipped).length,
    failed: loaded.filter((entry) => entry.failed).length,
  }
}

const SUBPROJECT = /^Subproject commit ([0-9a-f]{7,40})$/

function subprojectSha(file: DiffFile, kind: "add" | "del"): string | null {
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind !== kind) continue
      const match = SUBPROJECT.exec(line.text)
      if (match) return match[1]
    }
  }
  return null
}

function withNote(file: DiffFile, note: string): DiffFile {
  const existing = file.meta?.note
  return {
    ...file,
    meta: { ...file.meta, note: existing && existing.length > 0 ? `${existing} \u00b7 ${note}` : note },
  }
}

/**
 * Attach a submodule pointer change when the file is a gitlink or the patch
 * carried a `Subproject commit` block. The commit range is left for the caller:
 * reading it needs a spawn inside the submodule, so it is opt-in.
 */
function withSubmodule(file: DiffFile, changes: Map<string, SubmoduleChange>): DiffFile {
  const change = changes.get(file.path)
  if (!change && !isSubmodulePath(file)) return file

  const oldSha = change?.oldSha ?? subprojectSha(file, "del")
  const newSha = change?.newSha ?? subprojectSha(file, "add")
  const status: SubmoduleStatus =
    change?.status ?? (oldSha === null ? "added" : newSha === null ? "removed" : "changed")
  const info: SubmoduleInfo = { path: file.path, oldSha, newSha, status }
  return withNote(
    { ...file, meta: { ...file.meta, submodule: info } },
    describeSubmodule({ path: file.path, oldSha, newSha }),
  )
}

async function showBytes(cwd: string, ref: string): Promise<Uint8Array | undefined> {
  const proc = Bun.spawn(["git", "show", ref], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out] = await Promise.all([new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).text()])
  const code = await proc.exited
  if (code !== 0) return undefined
  return new Uint8Array(out)
}

async function workingBytes(cwd: string, filePath: string): Promise<Uint8Array | undefined> {
  try {
    return new Uint8Array(await fs.readFile(path.join(cwd, filePath)))
  } catch {
    return undefined
  }
}

const readBinaryFromGit: BinaryReader = async ({ cwd, base, path: filePath, oldPath, status }) => {
  const before = status === "added" ? undefined : await showBytes(cwd, `${base}:${oldPath}`)
  const after = status === "deleted" ? undefined : await workingBytes(cwd, filePath)
  return { before, after }
}

/** Describe every binary file, keeping the diff when a read fails. */
async function describeBinaries(
  files: DiffFile[],
  cwd: string,
  base: string,
  read: BinaryReader,
): Promise<{ files: DiffFile[]; failed: number }> {
  let failed = 0
  const described = await mapPool(files, 4, async (file) => {
    if (!file.binary) return file
    try {
      const sides = await read({ cwd, base, path: file.path, oldPath: file.oldPath, status: file.status })
      const description = describeBinary({ path: file.path, before: sides.before, after: sides.after })
      return withNote({ ...file, meta: { ...file.meta, binary: description } }, binaryNote(description))
    } catch {
      failed++
      return withNote(file, "binary metadata unavailable")
    }
  })
  return { files: described, failed }
}

/**
 * The tracked diff argv. `loadDiff`, `diffStream` and the tests share it so the
 * streamed reload can never drift from the initial frame.
 */
export function diffArgs(opts: DiffOptions, base: string): string[] {
  const paths = opts.pathspecs.length > 0 ? ["--", ...opts.pathspecs] : []
  const args = ["diff", "-M", "--src-prefix=a/", "--dst-prefix=b/", `--unified=${opts.context}`]
  if (opts.staged) args.push("--cached")
  args.push(base, ...paths)
  return args
}

export type DiffSpawn = (args: string[], cwd: string) => ReadableStream<Uint8Array>

const spawnDiff: DiffSpawn = (args, cwd) => {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  return proc.stdout as ReadableStream<Uint8Array>
}

/**
 * The tracked `git diff` as a byte stream, so a reload can paint files before
 * git exits. Resolve the base with `resolveDiffBase` first; feed the stream
 * through `chunkReader` and `streamDiff`. `spawn` is injectable for tests.
 */
export function diffStream(opts: DiffOptions & { spawn?: DiffSpawn }): ReadableStream<Uint8Array> {
  return (opts.spawn ?? spawnDiff)(diffArgs(opts, opts.base), opts.cwd)
}

/** Resolve the `--merge-base` and `--since` bases once for both load paths. */
export async function resolveDiffBase(opts: DiffOptions): Promise<{ base: string; head: boolean }> {
  const head = await hasHead(opts.cwd)
  let base = opts.base
  if (head && opts.mergeBase) {
    const merged = await mergeBaseOf(opts.cwd, opts.base)
    if (merged) base = merged
  }
  if (head && opts.since) {
    const before = await baseBefore(opts.cwd, opts.since)
    if (before) base = before
  }
  return { base, head }
}

/**
 * Complete a streamed tracked diff: untracked files, submodule notes, binary
 * descriptions and the status note. `loadDiff` keeps its richer submodule map
 * from the full patch; the streamed path rediscovers gitlinks from the hunks.
 */
export async function finishStreamedDiff(
  files: DiffFile[],
  opts: DiffOptions,
  base: string,
): Promise<GitResult> {
  let all = files.map((file) => withSubmodule(file, new Map()))
  let untrackedCount = 0
  let skipped = 0
  let failedToLoad = 0

  if (opts.untracked && !opts.staged) {
    const untracked = await loadUntracked(opts)
    const seen = new Set(all.map((file) => file.path))
    const added = untracked.files.filter((file) => !seen.has(file.path))
    untrackedCount = added.length
    skipped = untracked.skipped
    failedToLoad = untracked.failed
    all = [...all, ...added]
  }

  const described = await describeBinaries(all, opts.cwd, base, opts.readBinary ?? readBinaryFromGit)
  const binaryCount = described.files.filter((file) => file.binary).length
  const note = composeNote({
    untracked: untrackedCount,
    largeSkipped: skipped,
    failed: failedToLoad,
    binary: binaryCount,
    metadataFailed: described.failed,
  })
  return { files: described.files, note, base }
}

/**
 * One `git diff` for the whole review. 191 files and 1.1 MB parses in
 * milliseconds, so per-file lazy loading buys nothing and costs a round trip per
 * keystroke. `--untracked` folds new files in, because the agent's new files are
 * usually the thing being reviewed.
 *
 * Binary and submodule metadata is best effort: a failed read adds a note and
 * leaves the file in the list. Diagnostics warnings and the binary count reach
 * the caller through `note` so the UI can say the parse was partial.
 */
export async function loadDiff(opts: DiffOptions): Promise<GitResult> {
  const { base, head } = await resolveDiffBase(opts)
  const args = diffArgs(opts, base)

  const patch = head ? await run(args, opts.cwd, [0, 1]) : ""
  const detailed = parsePatchDetailed(patch)
  let files = detailed.files
  let untrackedCount = 0
  let skipped = 0
  let failedToLoad = 0

  if (opts.untracked && !opts.staged) {
    const untracked = await loadUntracked(opts)
    const seen = new Set(files.map((file) => file.path))
    const added = untracked.files.filter((file) => !seen.has(file.path))
    untrackedCount = added.length
    skipped = untracked.skipped
    failedToLoad = untracked.failed
    files = [...files, ...added]
  }

  const changes = new Map(parseSubmodulePatch(patch).map((change) => [change.path, change]))
  files = files.map((file) => withSubmodule(file, changes))

  const described = await describeBinaries(files, opts.cwd, base, opts.readBinary ?? readBinaryFromGit)
  const binaryCount = described.files.filter((file) => file.binary).length
  const note = composeNote({
    untracked: untrackedCount,
    largeSkipped: skipped,
    failed: failedToLoad,
    warnings: detailed.diagnostics.warnings.length,
    binary: binaryCount,
    metadataFailed: described.failed,
  })

  return { files: described.files, note, base }
}
