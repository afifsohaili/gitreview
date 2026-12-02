# 05 — CLI + config

Status: **shipped** on `wave1/cli-config`.
Commit: `feat(cli): make the command line and config file first class` (SHA in the
branch log; this file is part of that commit).

## What shipped

| File | Change |
|---|---|
| `src/cli.ts` | new. `parseArgs`, `HELP`, `formatJson`, `formatStat`, `formatVersion`, `readVersion`. No JSX. |
| `src/config.ts` | new. `loadConfig(path?)`, `resolveConfig(cli, file)`, `ConfigError`, `DEFAULT_CONFIG`, `Theme`, `ConfigFile`, `ResolvedConfig`. |
| `src/main.tsx` | argument parsing moved out; re-exports `parseArgs`, `Cli`, `ParsedArgs`, `HELP`; `main(argv)` returns an exit code; `--version`, `--json`, `--stat` exit before the TUI; `noColor` and `theme` are passed to `App`; the TUI path is unchanged otherwise. |
| `bin/gitreview.ts` | sets `process.exitCode` from `main`. |
| `test/cli.test.ts` | new. 62 tests. |

Sizes: `src/cli.ts` 191, `src/config.ts` 203, `src/main.tsx` 75,
`bin/gitreview.ts` 8, `test/cli.test.ts` 354.

### Flags

`[base]`, `-b/--base`, `-U/--context`, `--exclude` (repeatable), `--no-untracked`,
`--untracked` (kept for compatibility), `--staged`, `--merge-base`,
`--since <date>`, `--json`, `--stat`, `--version`, `-h/--help`, `--no-color`,
`--theme <dark|light>`, `--config <path>`. `=` forms are accepted for every
value flag.

Unknown options are errors (`exit 2`, message names the option and points at
`--help`). Missing values, a non-numeric `--context`, a bad `--theme`, a second
positional, and `--json --stat` together are errors too.

### Config

Path order: `--config` > `GITREVIEW_CONFIG` > `$HOME/.config/gitreview/config.json`.
A missing default file is silent; a missing file that was asked for is an error.
Known keys: `base`, `context`, `exclude`, `untracked`, `staged`, `mergeBase`,
`since`, `color`, `theme`. Invalid JSON, a non-object root, or a bad value names
the file and the key and exits 2. Unknown keys warn on stderr and are ignored.

Precedence: defaults < file < CLI. Config `exclude` becomes git pathspecs
(`:!entry`, left alone when it already starts with `:`). CLI `--exclude`
replaces the file list; it does not append.

### Output formats

`--json`:

```json
{ "base": "main", "files": [{ "path", "oldPath", "status", "additions", "deletions", "binary" }] }
```

Pretty-printed with 2 spaces and a trailing newline.

`--stat`, one line per file then a total:

```
+12 -3 src/a.ts
+3 -2 src/b.ts
2 files changed, +15 -5
```

`--version` prints `gitreview <version>` from `package.json`.

## Divergences

1. **`staged`, `since`, `mergeBase` are parsed and resolved but not passed to
   git.** `src/git.ts` (`DiffOptions`) does not accept them and is owned by
   workstream 6. The integrator must widen `DiffOptions` and wire these three.
2. **`App` does not accept the new props yet.** `src/app.tsx` is shared and
   outside this brief, so `main.tsx` spreads the props
   (`noColor`, `theme`) and TypeScript allows it. Add to `AppProps`:
   `noColor?: boolean` and `theme?: "dark" | "light"` (or import `Theme`).
   Nothing reads them yet; theming is workstream 12.
3. **`--json` / `--stat` still resolve the repo and base.** They call
   `repoRoot` + `resolveBase` + `loadDiff`, so they work outside tests, but a
   non-git directory errors instead of printing an empty result.
4. `--help` and `--version` return before the config file is read, so a broken
   config does not block `--version`.
5. `main` now returns `Promise<number>`; `bin/gitreview.ts` assigns it to
   `process.exitCode`. Any other caller that relied on `Promise<void>` is not
   affected at runtime.

## Tests and red output

Red step 1 — the test file before the modules existed:

```
$ bun test test/cli.test.ts
test/cli.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/cli' from '.../test/cli.test.ts'
 0 pass
 1 fail
 1 error
```

Red step 2 — precedence bug found after the first implementation
(`resolveConfig` treated the CLI's `staged: false` as an explicit value):

```
(fail) resolveConfig > keeps CLI-only booleans false when absent
error: expect(received).toBe(expected)
Expected: true
Received: false
 at test/cli.test.ts:350:29
 61 pass
 1 fail
```

Green: `62 pass, 0 fail` in `test/cli.test.ts`.

New test names, grouped:

- `parseArgs` — 27 table cases: every flag alone, `=` forms, the combined
  `["main","-U","5","--staged","--json"]`, and the full default object.
- `parseArgs` — 11 rejection cases: `--bogus`, `-x`, missing values for
  `--base`/`--since`/`--config`/`--theme`, bad theme, `-U wide`, `-U -2`,
  `--json --stat`, a second positional.
- `HELP documents every supported flag`.
- `formatJson`: documented shape, renames and binaries, empty diff.
- `formatStat`: per-file lines plus total, singular `1 file`, empty diff.
- `formatVersion`: line shape, `readVersion()` equals `package.json`.
- `loadConfig`: complete valid file, `GITREVIEW_CONFIG`, missing default file,
  invalid JSON, bad value type, bad theme, non-object root, missing explicit
  file, unknown key warns but keeps known keys.
- `resolveConfig`: defaults, file over defaults, CLI over file, config exclude
  becomes pathspecs, CLI excludes replace file excludes, file booleans survive an
  absent CLI flag.

## Gates

```
bun run typecheck                      clean (tsc --noEmit)
bun test                               135 pass, 0 fail, 11 files
bun run test/bench/bench.ts --check    7/7 within budget
  parse 3.6 MB patch        3.34 ms / 40
  rows: 20 comments         0.20 ms / 8
  row set: every file      22.07 ms / 60
  maxLineWidth every file   0.17 ms / 20
  commentIndex 2,000        0.09 ms / 5
  fuzzy 1,000 paths         0.37 ms / 12
  tree every file           0.15 ms / 10
```

Manual smoke, no TUI started:

```
$ bun run bin/gitreview.ts --version        -> gitreview 0.1.0
$ bun run bin/gitreview.ts --bogus          -> gitreview: unknown option "--bogus"; ... ; exit 2
$ bun run bin/gitreview.ts --stat --no-untracked
$ bun run bin/gitreview.ts --json --no-untracked
$ bun run bin/gitreview.ts --config bad.json --stat   -> names file and key; exit 2
```

## App props the integrator must add

```ts
// src/app.tsx, AppProps
noColor?: boolean
theme?: "dark" | "light"
```

Nothing else is required from other workstreams for this branch to build.
