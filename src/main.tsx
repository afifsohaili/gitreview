/** @jsxImportSource @opentui/solid */
import { render } from "@opentui/solid"
import { App } from "./app"
import { loadDiff, repoRoot, resolveBase, type DiffOptions } from "./git"
import { loadState } from "./state"

export type Cli = {
  base?: string
  context: number
  pathspecs: string[]
  untracked: boolean
  help: boolean
}

export function parseArgs(argv: string[]): Cli {
  const cli: Cli = { context: 12, pathspecs: [], untracked: true, help: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help" || arg === "-h") cli.help = true
    else if (arg === "--no-untracked") cli.untracked = false
    else if (arg === "--untracked") cli.untracked = true
    else if (arg.startsWith("--base=")) cli.base = arg.slice("--base=".length)
    else if (arg === "--base" || arg === "-b") cli.base = argv[++i]
    else if (arg.startsWith("--context=")) cli.context = Number(arg.slice("--context=".length))
    else if (arg === "--context" || arg === "-U") cli.context = Number(argv[++i])
    else if (arg.startsWith("--exclude=")) cli.pathspecs.push(`:!${arg.slice("--exclude=".length)}`)
    else if (arg === "--exclude") cli.pathspecs.push(`:!${argv[++i]}`)
    else if (!arg.startsWith("-")) cli.base = arg
  }
  if (!Number.isFinite(cli.context) || cli.context < 0) cli.context = 12
  return cli
}

const HELP = `gitreview [base] [options]

  base                    what to diff against (default: origin/HEAD, else HEAD)
  -b, --base <ref>        same, named
  -U, --context <n>       lines of context (default 12)
  --exclude <pathspec>    leave a path out of the diff; repeatable
  --no-untracked          ignore files git does not track yet

Keys: j/k line, J/K file, h/l directory, enter comment, s send queued,
S send one, o session, r reviewed, f noise, R reload, w watch, q quit.
`

export async function main(argv: string[]): Promise<void> {
  const cli = parseArgs(argv)
  if (cli.help) {
    process.stdout.write(HELP)
    return
  }

  const repo = await repoRoot(process.cwd())
  const base = await resolveBase(repo, cli.base)
  const options: DiffOptions = {
    cwd: repo,
    base,
    context: cli.context,
    pathspecs: cli.pathspecs,
    untracked: cli.untracked,
  }

  const { files, note } = await loadDiff(options)
  const state = await loadState(repo)

  await render(
    () => (
      <App
        repo={repo}
        base={base}
        options={options}
        initialFiles={files}
        initialNote={note || `${files.length} files vs ${base}`}
        state={state}
      />
    ),
    { exitOnCtrlC: false, openConsoleOnError: false },
  )
}
