/** @jsxImportSource @opentui/solid */
import { render } from "@opentui/solid"
import { App } from "./app"
import { formatJson, formatStat, formatVersion, HELP, parseArgs, readVersion } from "./cli"
import { ConfigError, loadConfig, resolveConfig, type ResolvedConfig } from "./config"
import { loadDiff, repoRoot, resolveBase, type DiffOptions } from "./git"
import { loadState } from "./state"

export { HELP, parseArgs } from "./cli"
export type { Cli, ParsedArgs } from "./cli"

export async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    process.stderr.write(`gitreview: ${parsed.error}\n`)
    return 2
  }
  const cli = parsed.cli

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

  const repo = await repoRoot(process.cwd())
  const base = await resolveBase(repo, config.base)
  const options: DiffOptions = {
    cwd: repo,
    base,
    context: config.context,
    pathspecs: config.pathspecs,
    untracked: config.untracked,
    staged: config.staged,
    mergeBase: config.mergeBase,
    since: config.since,
  }

  const { files, note } = await loadDiff(options)

  if (cli.json) {
    process.stdout.write(formatJson(base, files))
    return 0
  }
  if (cli.stat) {
    process.stdout.write(formatStat(files))
    return 0
  }

  const state = await loadState(repo)
  const props = {
    repo,
    base,
    options,
    initialFiles: files,
    initialNote: note || `${files.length} files vs ${base}`,
    state,
    noColor: !config.color,
    theme: config.theme,
  }

  await render(() => <App {...props} />, { exitOnCtrlC: false, openConsoleOnError: false })
  return 0
}
