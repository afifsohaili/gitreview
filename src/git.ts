import { parsePatch } from "./patch"
import type { DiffFile } from "./types"

export type DiffOptions = {
  cwd: string
  base: string
  context: number
  pathspecs: string[]
  untracked: boolean
}

export type GitResult = { files: DiffFile[]; note: string }

async function run(args: string[], cwd: string, ok: number[] = [0]): Promise<string> {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text()])
  const code = await proc.exited
  if (!ok.includes(code)) {
    throw new Error(`git ${args.join(" ")} failed (${code}): ${err.trim() || out.trim()}`)
  }
  return out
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
 * One `git diff` for the whole review. 191 files and 1.1 MB parses in
 * milliseconds, so per-file lazy loading buys nothing and costs a round trip per
 * keystroke. `--untracked` folds new files in, because the agent's new files are
 * usually the thing being reviewed.
 */
export async function loadDiff(opts: DiffOptions): Promise<GitResult> {
  const paths = opts.pathspecs.length > 0 ? ["--", ...opts.pathspecs] : []
  const patch = (await hasHead(opts.cwd))
    ? await run(
        ["diff", "-M", "--src-prefix=a/", "--dst-prefix=b/", `--unified=${opts.context}`, opts.base, ...paths],
        opts.cwd,
        [0, 1],
      )
    : ""
  const files = parsePatch(patch)

  if (!opts.untracked) return { files, note: "" }

  const extras: DiffFile[] = []
  for (const path of (await untrackedFiles(opts.cwd, opts.pathspecs)).slice(0, 300)) {
    const extra = await run(
      ["diff", "--no-index", "-M", "--src-prefix=a/", "--dst-prefix=b/", `--unified=${opts.context}`, "--", "/dev/null", path],
      opts.cwd,
      [0, 1],
    ).catch(() => "")
    extras.push(...parsePatch(extra))
  }

  const seen = new Set(files.map((file) => file.path))
  const added = extras.filter((file) => !seen.has(file.path))
  return {
    files: [...files, ...added],
    note: added.length > 0 ? `${added.length} untracked` : "",
  }
}
