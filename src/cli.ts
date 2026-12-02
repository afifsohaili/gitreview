import fs from "node:fs"
import { join } from "node:path"
import type { CliOverrides, Theme } from "./config"
import type { DiffFile } from "./types"

export type Cli = CliOverrides & {
  json: boolean
  stat: boolean
  version: boolean
  help: boolean
  configPath?: string
  pr?: string
  mr?: string
  prEvent?: "COMMENT" | "APPROVE" | "REQUEST_CHANGES"
}

export type ParsedArgs = { ok: true; cli: Cli } | { ok: false; error: string }

const NEXT_ACTION = "run gitreview --help for the full list"

function fail(error: string): ParsedArgs {
  return { ok: false, error: `${error}; ${NEXT_ACTION}` }
}

type ValueRead = { ok: true; value: string; index: number } | { ok: false; error: string }

function readValue(argv: string[], index: number, arg: string, name: string): ValueRead {
  const equals = arg.indexOf("=")
  if (equals !== -1) {
    const inline = arg.slice(equals + 1)
    if (inline.length === 0) return { ok: false, error: `${name} requires a value` }
    return { ok: true, value: inline, index }
  }
  const next = argv[index + 1]
  if (next === undefined || (next.startsWith("-") && next !== "-" && !/^-\d/.test(next))) {
    return { ok: false, error: `${name} requires a value` }
  }
  return { ok: true, value: next, index: index + 1 }
}

function readContext(raw: string): { ok: true; context: number } | { ok: false; error: string } {
  const context = Number(raw)
  if (!Number.isInteger(context) || context < 0) {
    return { ok: false, error: `--context expects a whole number of lines, got "${raw}"` }
  }
  return { ok: true, context }
}

function readTheme(raw: string): { ok: true; theme: Theme } | { ok: false; error: string } {
  if (raw !== "dark" && raw !== "light") {
    return { ok: false, error: `--theme expects "dark" or "light", got "${raw}"` }
  }
  return { ok: true, theme: raw }
}

export function parseArgs(argv: string[]): ParsedArgs {
  const cli: Cli = {
    pathspecs: [],
    staged: false,
    mergeBase: false,
    json: false,
    stat: false,
    version: false,
    help: false,
  }
  let positional: string | undefined

  if (argv[0] === "pr" || argv[0] === "mr") {
    const kind = argv[0]
    const ref = argv[1]
    if (!ref || ref.startsWith("-")) return fail(`${kind} needs a request number or URL`)
    if (kind === "pr") cli.pr = ref
    else cli.mr = ref
    argv = argv.slice(2)
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]

    if (arg === "-h" || arg === "--help") {
      cli.help = true
    } else if (arg === "--version") {
      cli.version = true
    } else if (arg === "--json") {
      cli.json = true
    } else if (arg === "--stat") {
      cli.stat = true
    } else if (arg === "--approve") {
      cli.prEvent = "APPROVE"
    } else if (arg === "--request-changes") {
      cli.prEvent = "REQUEST_CHANGES"
    } else if (arg === "--staged") {
      cli.staged = true
    } else if (arg === "--merge-base") {
      cli.mergeBase = true
    } else if (arg === "--no-untracked") {
      cli.untracked = false
    } else if (arg === "--untracked") {
      cli.untracked = true
    } else if (arg === "--no-color") {
      cli.color = false
    } else if (arg === "--base" || arg === "-b" || arg.startsWith("--base=")) {
      const read = readValue(argv, i, arg, "--base")
      if (!read.ok) return fail(read.error)
      cli.base = read.value
      i = read.index
    } else if (arg === "--context" || arg === "-U" || arg.startsWith("--context=")) {
      const read = readValue(argv, i, arg, "--context")
      if (!read.ok) return fail(read.error)
      const context = readContext(read.value)
      if (!context.ok) return fail(context.error)
      cli.context = context.context
      i = read.index
    } else if (arg === "--exclude" || arg.startsWith("--exclude=")) {
      const read = readValue(argv, i, arg, "--exclude")
      if (!read.ok) return fail(read.error)
      cli.pathspecs = [...(cli.pathspecs ?? []), read.value.startsWith(":") ? read.value : `:!${read.value}`]
      i = read.index
    } else if (arg === "--since" || arg.startsWith("--since=")) {
      const read = readValue(argv, i, arg, "--since")
      if (!read.ok) return fail(read.error)
      cli.since = read.value
      i = read.index
    } else if (arg === "--theme" || arg.startsWith("--theme=")) {
      const read = readValue(argv, i, arg, "--theme")
      if (!read.ok) return fail(read.error)
      const theme = readTheme(read.value)
      if (!theme.ok) return fail(theme.error)
      cli.theme = theme.theme
      i = read.index
    } else if (arg === "--config" || arg.startsWith("--config=")) {
      const read = readValue(argv, i, arg, "--config")
      if (!read.ok) return fail(read.error)
      cli.configPath = read.value
      i = read.index
    } else if (arg.startsWith("-") && arg !== "-") {
      return fail(`unknown option "${arg}"`)
    } else if (positional !== undefined) {
      return fail(`unexpected argument "${arg}"; base is already "${positional}", pass one base`)
    } else {
      positional = arg
      cli.base = arg
    }
  }

  if (cli.json && cli.stat) return fail("--json and --stat cannot be combined")
  if (cli.prEvent && !cli.pr && !cli.mr)
    return fail("--approve and --request-changes require the pr or mr subcommand")

  return { ok: true, cli }
}

export const HELP = `gitreview [base] [options]
       gitreview pr <number|url|branch> [options]
       gitreview mr <number|url|branch> [options]

  pr <ref>                review a GitHub pull request instead of a local diff
  mr <ref>                review a GitLab merge request instead of a local diff
  --approve               submit the review as an approval (pr mode)
  --request-changes       submit the review requesting changes (pr mode)

  base                    what to diff against (default: origin/HEAD, else HEAD)
  -b, --base <ref>        same, named
  -U, --context <n>       lines of context (default 12)
  --exclude <pathspec>    leave a path out of the diff; repeatable
  --no-untracked          ignore files git does not track yet
  --staged                review the index instead of the working tree
  --merge-base            diff from the merge base with <ref>
  --since <date>          only commits after this date
  --diff-file <path|->    read a patch from a file or stdin instead of git

  --json                  print the diff summary as JSON and exit
  --stat                  print one +n -n line per file with a total and exit
  --no-color              keep ANSI colour out of the interface
  --theme <dark|light>    pick the interface theme (default: dark)
  --config <path>         read settings from this file instead of ~/.config/gitreview/config.json
  --version               print the version and exit
  -h, --help              print this help and exit

Keys: j/k line, J/K file, h/l directory, enter comment, s send queued,
S send one, o session, r reviewed, f noise, R reload, w watch, q quit.
`

export function formatJson(base: string, files: DiffFile[]): string {
  const payload = {
    base,
    files: files.map((file) => ({
      path: file.path,
      oldPath: file.oldPath,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions,
      binary: file.binary,
    })),
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}

export function formatStat(files: DiffFile[]): string {
  const additions = files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = files.reduce((sum, file) => sum + file.deletions, 0)
  const lines = files.map((file) => `+${file.additions} -${file.deletions} ${file.path}`)
  const noun = files.length === 1 ? "file" : "files"
  lines.push(`${files.length} ${noun} changed, +${additions} -${deletions}`)
  return `${lines.join("\n")}\n`
}

export function formatVersion(version: string): string {
  return `gitreview ${version}\n`
}

export function readVersion(): string {
  const path = join(import.meta.dir, "..", "package.json")
  const pkg = JSON.parse(fs.readFileSync(path, "utf8")) as { version?: unknown }
  if (typeof pkg.version !== "string") throw new Error(`package.json at ${path} has no string version; add "version"`)
  return pkg.version
}
