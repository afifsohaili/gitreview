/** @jsxImportSource @opentui/solid */
import { render } from "@opentui/solid"
import { App } from "./app"
import { formatJson, formatStat, formatVersion, HELP, parseArgs, readVersion } from "./cli"
import { ConfigError, loadConfig, resolveConfig, type ResolvedConfig } from "./config"
import { currentBranch, headMtimeMs, headSha, loadDiff, repoRoot, resolveBase, type DiffOptions } from "./git"
import { cacheKey, pruneCache, readCache, writeCache } from "./cache"
import { limitFiles } from "./diff"
import { prDiff, prInfo } from "./github"
import { mrDiff, mrInfo } from "./gitlab"
import { parsePatch } from "./patch"
import { sanitizePath, stripControl } from "./safety"
import type { DiffFile } from "./types"
import { loadState } from "./state"
import { parseDiffFileArg, readDiffFromStdin, type DiffSource } from "./stdin"

export { HELP, parseArgs } from "./cli"
export type { Cli, ParsedArgs } from "./cli"

export async function main(argv: string[]): Promise<number> {
  try {
    return await run(argv)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`gitreview: ${message}\n`)
    return 1
  }
}

async function run(argv: string[]): Promise<number> {
  const extracted = parseDiffFileArg(argv)
  if (!extracted.ok) {
    process.stderr.write(`gitreview: ${extracted.error}\n`)
    return 2
  }
  const parsed = parseArgs(extracted.rest)
  if (!parsed.ok) {
    process.stderr.write(`gitreview: ${parsed.error}\n`)
    return 2
  }
  const cli = parsed.cli
  const source = extracted.source

  if (cli.help) {
    process.stdout.write(HELP)
    return 0
  }
  if (cli.version) {
    process.stdout.write(formatVersion(readVersion()))
    return 0
  }

  let config: ResolvedConfig
  try {
    const loaded = loadConfig(cli.configPath)
    for (const warning of loaded.warnings) process.stderr.write(`gitreview: ${warning}\n`)
    config = resolveConfig(cli, loaded.values)
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error
    process.stderr.write(`gitreview: ${error.message}\n`)
    return 2
  }

  if (source && cli.pr) {
    process.stderr.write("gitreview: --diff-file and pr cannot be combined; review one patch source\n")
    return 2
  }

  const repo = source ? process.cwd() : await repoRoot(process.cwd())
  const localBase = source ? "stdin" : await resolveBase(repo, config.base)
  const options: DiffOptions = {
    cwd: repo,
    base: localBase,
    context: config.context,
    pathspecs: config.pathspecs,
    untracked: config.untracked,
    staged: config.staged,
    mergeBase: config.mergeBase,
    since: config.since,
  }

  let files: DiffFile[]
  let note: string
  let diffBase: string
  if (source) {
    const patch = await readPatch(source)
    if (patch.trim().length === 0) {
      process.stderr.write(
        "gitreview: --diff-file read no patch; pipe git diff output or pass --diff-file <path>\n",
      )
      return 2
    }
    files = parsePatch(patch)
    if (files.length === 0) {
      process.stderr.write(
        "gitreview: --diff-file parsed no files; check that the input is git diff output\n",
      )
      return 2
    }
    diffBase = "stdin"
    note = source.kind === "stdin" ? "stdin" : source.path
  } else if (cli.pr) {
    const info = await prInfo(cli.pr, repo)
    files = parsePatch(await prDiff(cli.pr, repo))
    diffBase = `PR #${info.number}`
    note = `${info.title} · ${info.headRefName} → ${info.baseRefName}`
  } else {
    const key = cacheKey({
      repo,
      base: localBase,
      head: await headSha(repo),
      context: config.context,
      pathspecs: config.pathspecs,
      untracked: config.untracked,
      staged: config.staged,
      mergeBase: config.mergeBase,
      since: config.since ?? null,
      mtimeMs: await headMtimeMs(repo),
    })
    const cached = await readCache(key)
    if (cached.hit) {
      files = cached.files
      note = "cache"
      diffBase = localBase
    } else {
      const loaded = await loadDiff(options)
      files = loaded.files
      note = loaded.note
      diffBase = loaded.base
      void writeCache(key, files).catch(() => undefined)
    }
    void pruneCache({ maxBytes: 256 * 1024 * 1024 }).catch(() => undefined)
  }

  const unsafe = files.filter((file) => !sanitizePath(file.path).ok).length
  files = files
    .filter((file) => sanitizePath(file.path).ok)
    .map((file) => ({
      ...file,
      hunks: file.hunks.map((hunk) => ({
        ...hunk,
        header: stripControl(hunk.header, { keepTab: true, keepNewline: false }),
        lines: hunk.lines.map((line) => ({
          ...line,
          text: stripControl(line.text, { keepTab: true, keepNewline: false }),
        })),
      })),
    }))
  if (unsafe > 0) note = [note, `${unsafe} unsafe paths dropped`].filter(Boolean).join(" · ")

  if (cli.json) {
    process.stdout.write(formatJson(diffBase, files))
    return 0
  }
  if (cli.stat) {
    process.stdout.write(formatStat(files))
    return 0
  }

  const state = source ? null : await loadState(repo)
  const limited = limitFiles(files, 10_000)
  const limitNote = limited.omitted > 0 ? `${limited.omitted} files omitted (limit)` : ""
  const props = {
    repo,
    base: diffBase,
    options,
    initialFiles: limited.files,
    initialNote: [note, limitNote].filter(Boolean).join(" · ") || `${limited.files.length} files vs ${diffBase}`,
    state,
    noColor: !config.color || process.env.NO_COLOR !== undefined,
    theme: config.theme,
    pr: cli.pr,
    mr: cli.mr,
    prEvent: cli.prEvent,
    branch: source ? "" : await currentBranch(repo),
    tickets: config.tickets,
    keymap: config.keymap,
    counts: config.counts,
  }

  await render(() => <App {...props} />, { exitOnCtrlC: false, openConsoleOnError: false })
  return 0
}

async function readPatch(source: DiffSource): Promise<string> {
  if (source.kind === "stdin") return readDiffFromStdin(Bun.stdin.stream())
  let text: string
  try {
    text = await Bun.file(source.path).text()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`--diff-file ${source.path}: ${message}; check the path`)
  }
  return readDiffFromStdin(text)
}
