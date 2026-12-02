# 50 — Packaging

Status: complete, gates green, one commit on `wave10/package`.

## What shipped

- `scripts/build.ts` (new, 183 lines): `bun run build` / `bun run scripts/build.ts`
  compiles `bin/gitreview.ts` to `dist/gitreview` (`.exe` on Windows) with
  `Bun.build({ compile, minify })`.
  - Targets: `bun-darwin-arm64`, `bun-darwin-x64`, `bun-linux-arm64`,
    `bun-linux-arm64-musl`, `bun-linux-x64`, `bun-linux-x64-baseline`,
    `bun-linux-x64-musl`, `bun-windows-arm64`, `bun-windows-x64`.
  - No argument builds for the host (`process.platform` + `process.arch`).
  - `--target <target>` or `--target=<target>` selects one. An unknown target
    exits 2 and prints the full list. `--target` with no value says so.
  - Prints the relative binary path, size in MB and the `--version` answer.
  - Spawns the binary with `--version` after a host build and exits 1 when it
    fails. A cross target is built but not executed, and says so.
  - Build errors print every Bun log line and exit 1.
  - `autoloadBunfig: false` is set: without it the compiled binary read the
    checkout's `bunfig.toml` at runtime and died with
    `error: preload not found "@opentui/solid/preload"`.
  - A build-only plugin inlines the version into `src/cli.ts` at bundle time.
    A compiled binary resolves `import.meta.dir` to `/$bunfs/root`, so
    `readVersion()` cannot read `package.json` from disk. The transform replaces
    the whole `readVersion()` block; if the block changes shape the build throws
    instead of shipping a wrong version.
- `completions/gitreview.zsh`, `.bash`, `.fish`: every long flag in `HELP`, the
  `-b`/`-U`/`-h` short flags, `pr` and `mr`. Zsh uses `_arguments`, bash uses
  `complete -F`, fish uses `complete -l`. `--base` completes branches, `--theme`
  completes `dark light`, `--config` completes files.
- `man/gitreview.1` (new, 218 lines): NAME, SYNOPSIS, DESCRIPTION, OPTIONS, KEYS,
  FILES, ENVIRONMENT, EXIT STATUS, SEE ALSO. `mandoc -T lint` is clean.
- `package.json`: `files` = `["bin","src","dist","completions","man","README.md"]`,
  `scripts.build`, `engines.bun` = `>=1.3.0`. `private` stays true; publishing is
  the integrator's call.
- `test/completions.test.ts` (new, 182 lines), 21 tests, 153 assertions.

## Tests

- `shell completions > completions/gitreview.zsh offers every long flag in HELP`
- `shell completions > completions/gitreview.zsh offers the pr and mr subcommands`
- `shell completions > completions/gitreview.bash offers every long flag in HELP`
- `shell completions > completions/gitreview.bash offers the pr and mr subcommands`
- `shell completions > completions/gitreview.fish offers every long flag in HELP`
- `shell completions > completions/gitreview.fish offers the pr and mr subcommands`
- `man page > every long flag in HELP is documented`
- `man page > every required section is present`
- `man page > names both subcommands`
- `build targets > every known target names its platform and architecture`
- `build targets > an unknown target is refused with the list of known targets`
- `build targets > no target builds for the host`
- `build targets > --target takes the next argument or an equals form`
- `build targets > --target without a value fails and says so`
- `build targets > host mapping covers the three shipped platforms`
- `build targets > windows binaries carry the .exe suffix`
- `version inlining > the real cli readVersion is replaced with the package version`
- `version inlining > a changed readVersion shape fails loudly instead of shipping the wrong version`
- `package manifest > the files whitelist ships only the tool`
- `package manifest > the files whitelist holds no absolute or parent paths`
- `package manifest > the build script and the bun engine are declared`

## Red output

First run, before `scripts/build.ts` and the shipped files existed:

```
test/completions.test.ts:
# Unhandled error between tests
error: Cannot find module '../scripts/build' from '.../test/completions.test.ts'
 0 pass
 1 fail
 1 error
```

Fish caught a real gap — its functional declarations use `-l approve`, never the
literal `--approve`:

```
  "flag": "--approve",
-   "seen": true,
+  "seen": false,
(fail) shell completions > completions/gitreview.fish offers every long flag in HELP
 20 pass
 1 fail
```

## Mutation checks

- Deleted the `--stat` line from `completions/gitreview.zsh`:
  `(fail) shell completions > completions/gitreview.zsh offers every long flag in HELP`
  (`20 pass, 1 fail`), then restored.
- Removed the target list from the unknown-target error in `scripts/build.ts`:
  `Received: "unknown target \"bun-nope-x64\"; pass --target, "` and
  `(fail) build targets > an unknown target is refused with the list of known targets`
  (`20 pass, 1 fail`), then restored.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1576 pass, 0 fail, 7121 assertions, 52 files, 4.94 s.
- `bun run test/bench/bench.ts --check`: all inside budget.
  `parse 3.6 MB patch 3.76 ms/40`, `rows: one file 0.20/8`,
  `row set: every file 21.89/60`, `keystroke cached 0.00/4`,
  `rows every file + comments 0.07/80`, `maxLineWidth 0.17/20`,
  `commentIndex 0.08/5`, `fuzzy 0.39/12`, `tree 0.15/10`.
- `bun run scripts/build.ts`:
  `gitreview built for bun-darwin-arm64`, `path dist/gitreview`,
  `size 68.4 MB`, `version gitreview 0.1.0` (exit 0).
- Unknown target: `bun run scripts/build.ts bun-nope-x64` exits 2 with the list.
- `mandoc -T lint man/gitreview.1`: no warnings.
- `./dist/gitreview --help` prints the HELP banner.

## Divergences

- The build uses `Bun.build` with `compile` instead of the literal
  `bun build --compile` CLI, because the Solid JSX transform must be supplied as
  a build plugin. The CLI has no plugin flag; the API produces the same
  standalone binary.
- Bun 1.3.14 has no `--asset`/`compile.assets`, so `package.json` cannot be
  embedded. The version is inlined by a build-only plugin (see above).
- `mr` is in all three completions and the man page, but `src/cli.ts` does not
  parse it yet. Workstream 46 owns that. When it lands, its long flags must be
  added to the completions and the man page; the test fails until they are.
- `private: true` was left in place; `files` only matters once the package is
  published.

## Integrator must wire

- Add `dist/` to `.gitignore` (not in this workstream's file set). The build is
  reproducible and the 68.4 MB binary must not be committed.
- Install the completions and page if packaging a release:
  `completions/gitreview.zsh` to a `site-functions` directory, `.bash` to
  `bash-completion/completions`, `.fish` to `fish/vendor_completions.d`,
  `man/gitreview.1` to `share/man/man1`.
- Re-run `bun run scripts/build.ts` after wave 46 lands, and add its flags to all
  three completions and the man page.
