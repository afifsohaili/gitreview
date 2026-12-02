# 47 — Clipboard and stdin

Status: complete, gates green, one commit on `wave10/clipboard`.

## What shipped

`src/clipboard.ts` (new, 79 lines), no JSX, no dependency, no child process:

- `osc52(text, { tmux, screen, maxBytes })` -> the escape sequence or `null`.
  UTF-8 bytes are base64 encoded into `\x1b]52;c;<base64>\x07`. Default cap
  100 KB (`OSC52_MAX_BYTES`); `null` for empty text or one byte over the cap.
  `tmux: true` wraps in `\x1bPtmux;\x1b…\x1b\\`; `screen: true` wraps in
  `\x1bP…\x1b\\`. tmux wins when both are set.
- `copyText(text, { write, tmux, screen })` -> `{ ok, bytes, reason }`. Pure
  seam: `write` receives the sequence. Never throws; a throwing `write` is
  reported as `copy: write failed (<message>)`. Missing `write` reports
  `copy: stdout is not a TTY`. Over the cap reports both sizes:
  `copy: 200 B over the 100 B cap`. Empty text reports `copy: empty text`.
- `detectMultiplexer(env)` -> `{ tmux, screen }` from `TMUX`, `STY`, `TERM`.
  `TMUX` or a `tmux*` TERM sets `tmux`; `STY` or a `screen*` TERM sets `screen`
  only when tmux is absent, so the pair is one instruction, not two conflicts.

`src/stdin.ts` (new, 119 lines):

- `STDIN_MAX_BYTES = 50 * 1024 * 1024`.
- `StdinError extends Error` with `kind: "too-large" | "read-failed"`.
- `readDiffFromStdin(stream | string, { maxBytes })` -> `Promise<string>`.
  Accepts a `ReadableStream<Uint8Array>` or a string, decodes UTF-8 with a
  streaming decoder, counts bytes (not characters) before the buffer grows,
  cancels the reader on overflow, and wraps a stream failure as `read-failed`
  naming the next action (`pass --diff-file <path>`).
- `parseDiffFileArg(argv)` -> `{ ok, source, rest }`. Pulls `--diff-file <p>`,
  `--diff-file=<p>`, `--diff-file -`, `--diff-file=-` and a bare `-` out of
  argv. `-` stays in place when it is the value of another flag
  (`--base -`). Missing value, a second source and `--diff-file` plus a bare
  `-` are errors.
- `isStdinDiff(argv)` -> true only for the stdin forms.

`src/main.tsx` (modified, +43/-6):

- Splits `--diff-file` out before `parseArgs`, so the shared flag parser is
  untouched.
- `--diff-file <path|->` reads the patch (file via `Bun.file`, stdin via
  `Bun.stdin.stream()`), applies the 50 MB cap to both, parses with
  `parsePatch`, and skips `repoRoot`, `resolveBase`, `headSha`, the cache and
  `loadDiff`. Base is `stdin`, note is `stdin` or the path.
- Empty input exits 2 with `--diff-file read no patch`; a non-patch exits 2
  with `--diff-file parsed no files`; a missing file exits 1 with
  `--diff-file <path>: …; check the path`. All one `gitreview:` line, no stack.
- `--json` and `--stat` return before render, so both work in stdin mode.
- State is not loaded or saved in stdin mode; branch is `""`.
- `--diff-file` with `pr` is rejected.

`src/app.tsx` (modified, +7/-9):

- `writeYank` calls `copyText` with `write` set only when
  `process.stdout.isTTY`; `detectMultiplexer(process.env)` supplies the
  wrappers. Success status: `yanked src/a.ts:4 · copied 12 B`. Failure status
  names the reason and keeps the `yank.txt` fallback:
  `yanked file src/a.ts · copy: stdout is not a TTY · wrote <path>`.
- Yank payloads are unchanged (`path` for `y`/`Y`/visual `y`, `yankPayload`).
- `osc52Sequence` is no longer imported from `src/ui/operators.ts`. That
  function still exists and workstream 25's tests still cover it; `clipboard.ts`
  is the one seam the app uses now.

`scripts/smoke-herdr.sh` (+4): after the existing `y` and `Y` checks, the pane
must show `copied <n> B`.

## Tests

`test/clipboard.test.ts` (new, 325 lines), 37 tests, 76 assertions:

- `osc52 > wraps the text in a base64 OSC52 sequence`
- `osc52 > encodes UTF-8 bytes before base64`
- `osc52 > returns null for empty text`
- `osc52 > returns null when the payload is over the default 100 KB cap`
- `osc52 > allows a payload exactly at the cap and refuses one byte over`
- `osc52 > wraps the sequence for tmux`
- `osc52 > wraps the sequence for screen`
- `osc52 > tmux wins when both multiplexers are set`
- `copyText > writes the sequence through the seam and reports the byte count`
- `copyText > names the missing writer as a fallback reason`
- `copyText > never throws when the writer throws`
- `copyText > refuses an empty payload`
- `copyText > refuses a payload over the cap and names both sizes`
- `detectMultiplexer > reads TMUX as tmux`
- `detectMultiplexer > reads STY as screen`
- `detectMultiplexer > reads a screen TERM as screen`
- `detectMultiplexer > reads a tmux TERM as tmux`
- `detectMultiplexer > reads a plain terminal as neither`
- `stdin argv > isStdinDiff accepts --diff-file - and a bare -`
- `stdin argv > isStdinDiff rejects a named file and a plain review`
- `stdin argv > parseDiffFileArg takes a named patch out of argv and keeps the rest`
- `stdin argv > parseDiffFileArg accepts the inline form`
- `stdin argv > parseDiffFileArg reads a bare - as stdin and leaves the base in place`
- `stdin argv > parseDiffFileArg keeps - as a value of --base`
- `stdin argv > parseDiffFileArg rejects a missing value`
- `stdin argv > parseDiffFileArg rejects two sources`
- `readDiffFromStdin > returns a string patch unchanged`
- `readDiffFromStdin > reads a byte stream split through a multibyte character`
- `readDiffFromStdin > returns an empty string for an empty stream`
- `readDiffFromStdin > refuses a string over the cap with a typed error`
- `readDiffFromStdin > stops reading a stream that crosses the cap`
- `readDiffFromStdin > wraps a stream read error in a typed error that names the next action`
- `main --diff-file > reviews a patch piped to stdin and prints JSON with base stdin`
- `main --diff-file > reviews a patch file with --stat outside a repository`
- `main --diff-file > rejects input that is not a patch with one gitreview line and exit 2`
- `main --diff-file > rejects an empty stdin patch with one gitreview line and exit 2`
- `main --diff-file > reports a missing patch file without a stack trace`

The last five spawn `bin/gitreview.ts` in a temp directory that is not a git
repo, so they prove the feature at the boundary: pipe a patch, get a review.

## Red output

Before the modules existed:

```
test/clipboard.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/clipboard' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w10-clipboard/test/clipboard.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [12.00ms]
```

With signature stubs that throw `not implemented`, 35 of 36 failed, including:

```
error: not implemented
      at copyText (.../src/clipboard.ts:2:70)
      at <anonymous> (.../test/clipboard.test.ts:113:20)
(fail) copyText > writes the sequence through the seam and reports the byte count [0.05ms]

error: expect(received).toBe(expected)

Expected: 0
Received: 2

      at <anonymous> (.../test/clipboard.test.ts:274:25)
(fail) main --diff-file > reviews a patch piped to stdin and prints JSON with base stdin [379.11ms]
```

The 36th (`rejects an empty stdin patch`) passed only because `--diff-file` was
an unknown flag; it was strengthened to assert `read no patch` and went red too.
First green run: 36 pass, 0 fail. Then the non-patch guard added the 37th.

## Mutation checks

1. `osc52` cap guard disabled (`bytes > maxBytes` removed). 2 red:
   `osc52 > returns null when the payload is over the default 100 KB cap`,
   `osc52 > allows a payload exactly at the cap and refuses one byte over`.
2. Streaming decode made non-streaming (`decoder.decode(value)` without
   `{ stream: true }`). 1 red:
   `readDiffFromStdin > reads a byte stream split through a multibyte character`.

Both restored; suite green again.

## Gates

- `bun run typecheck`: clean.
- `bun test`: 1592 pass, 0 fail, 7044 assertions, 52 files.
- `bun run test/bench/bench.ts --check`: all inside budget.
  - parse 3.6 MB patch: 3.55 ms / 40 ms
  - rows: one file with 20 comments: 0.22 ms / 8 ms
  - row set: every file: 22.06 ms / 60 ms
  - keystroke: cached rebuild, 48k lines: 0.00 ms / 4 ms
  - rows: every file with 2 comments: 0.07 ms / 80 ms
  - maxLineWidth: every file: 0.16 ms / 20 ms
  - commentIndex: 2,000 comments: 0.08 ms / 5 ms
  - fuzzy: 1,000 paths, 3 chars: 0.43 ms / 12 ms
  - tree: every file: 0.15 ms / 10 ms

## Smoke (Herdr, real TTY)

```
ok: y yanks the selected range
ok: y reports the copied byte count
ok: Y yanks the file path
ok: Y reports the copied byte count
...
smoke passed
```

Manual boundary run in the worktree:

```
$ git diff HEAD~1 | bun run bin/gitreview.ts - --stat
+2 -0 w/plans/0001-100x/PLAN.md
...
6 files changed, +110 -14

$ printf 'not a patch\n' | bun run bin/gitreview.ts --diff-file - --json
gitreview: --diff-file parsed no files; check that the input is git diff output
exit=2
```

## Divergences

- `detectMultiplexer` reports `screen: false` when tmux is present, even inside
  `TERM=screen-256color`. tmux already runs on screen's protocol and the app
  needs one wrapper, not two.
- `copyText` reports a missing writer as `copy: stdout is not a TTY` rather than
  `no OSC52`. Under tmux and screen the sequence is valid; the only missing
  piece is a terminal to write to.
- The cap is on UTF-8 bytes, not characters: a 100 KB sequence is roughly 133 KB
  of base64, which every tested terminal accepts.
- `readDiffFromStdin` returns `""` for an empty stream instead of throwing. The
  CLI is the layer that decides an empty patch is an error (exit 2, one line).
- A patch that parses to zero files is rejected in stdin mode only. Local diff
  mode can still open an empty diff, unchanged.
- The bare `-` form is recognised unless it is the value of `--base`, `-b`,
  `--context`, `-U`, `--exclude`, `--since`, `--theme` or `--config`. Any future
  value-taking flag must be added to `VALUE_FLAGS`.
- The file path goes through the same 50 MB cap as stdin, by passing the read
  text to `readDiffFromStdin`.
- State (comments, reviewed set) is not loaded or saved for a stdin review. A
  piped patch is a one-shot; resuming a review keyed by cwd would mix unrelated
  patches.
- `R` and `w` still call `loadDiff(props.options)`, which runs git with
  `base: "stdin"`. On a stdin review those keys show a git error instead of
  re-reading the pipe. The pipe is consumed and cannot be replayed; the
  integrator can hide the keys or add a `source` prop if this matters.
- The yank payload is no longer echoed in the status line; the file path is.
  `yank.txt` still holds the payload on every fallback.
- The smoke script is shared by five workstreams in this wave. This diff is four
  appended lines after the existing `Y` check; keep that hunk on a rebase.

## Next-phase must-know

- `osc52Sequence` in `src/ui/operators.ts` is now dead in the app. Do not add a
  second OSC52 path; route every copy through `copyText`.
- `src/cli.ts` does not know `--diff-file`. `main.tsx` strips it before
  `parseArgs`, so `HELP` is missing the flag and `--help` does not list it.
  `src/cli.ts` is outside this workstream. The integrator should add:
  `--diff-file <path|->   review a patch file, or stdin with -` and a help test.
- `props.options.base` is `"stdin"` for a piped review. Anything that renders or
  exports the base (header, markdown, JSON) shows `stdin`, which is what
  `--json` reports.

## Deliberately not done

- No change to `src/cli.ts`, `src/config.ts`, `src/ui/operators.ts` or
  `test/operators.test.ts`; the last two belong to workstream 25.
- No system clipboard read, no `pbcopy`/`xclip`, no dependency. OSC52 only, with
  the file fallback.
- No clipboard verification in the smoke: the pane proves the status line, not
  that a terminal pasted the payload. Unverified: whether a specific terminal
  honours OSC52. The sequence and the byte count are tested.
- No `--diff-file` for `pr`, no multi-patch input, no base detection inside the
  patch (`index` lines are ignored by `parsePatch` as before).
