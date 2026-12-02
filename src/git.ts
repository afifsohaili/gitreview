import fs from "node:fs/promises"
import path from "node:path"
import { parsePatch } from "./patch"
import type { DiffFile } from "./types"

export type DiffOptions = {
  cwd: string
  base: string
  context: number
  pathspecs: string[]
  untracked: boolean
  staged?: boolean
  mergeBase?: boolean
  since?: string
}

export type GitResult = { files: DiffFile[]; note: string; base: string }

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
      if (parsed.length > 0 && parsed.every((file) => file.binary)) return { files: [], skipped: true }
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

/**
 * One `git diff` for the whole review. 191 files and 1.1 MB parses in
 * milliseconds, so per-file lazy loading buys nothing and costs a round trip per
 * keystroke. `--untracked` folds new files in, because the agent's new files are
 * usually the thing being reviewed.
 */
export async function loadDiff(opts: DiffOptions): Promise<GitResult> {
  const paths = opts.pathspecs.length > 0 ? ["--", ...opts.pathspecs] : []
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

  const args = ["diff", "-M", "--src-prefix=a/", "--dst-prefix=b/", `--unified=${opts.context}`]
  if (opts.staged) args.push("--cached")
  args.push(base, ...paths)

  const patch = head ? await run(args, opts.cwd, [0, 1]) : ""
  const files = parsePatch(patch)

  if (!opts.untracked || opts.staged) return { files, note: "", base }

  const untracked = await loadUntracked(opts)
  const seen = new Set(files.map((file) => file.path))
  const added = untracked.files.filter((file) => !seen.has(file.path))
  const note = [
    added.length > 0 ? `${added.length} untracked` : "",
    untracked.skipped > 0 ? `${untracked.skipped} large skipped` : "",
    untracked.failed > 0 ? `${untracked.failed} failed to load` : "",
  ]
    .filter((part) => part.length > 0)
    .join(", ")

  return { files: [...files, ...added], note, base }
}
