# gitreview

[![ci](https://github.com/afifsohaili/gitreview/actions/workflows/ci.yml/badge.svg)](https://github.com/afifsohaili/gitreview/actions/workflows/ci.yml)
[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![bun](https://img.shields.io/badge/bun-1.3%2B-black)](https://bun.sh)

[Docs](docs/ARCHITECTURE.md) · [Testing](docs/TESTING.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

A terminal reviewer for a branch diff. It parses `git diff` once, shows a tree of
only the paths the branch touched, opens one file at a time, queues line comments
with a severity, and sends them to an [opencode](https://opencode.ai) session
without leaving the keyboard.

It is built for the person who reviews branches in a terminal and drives an
opencode agent from the same window. It is not a git client: it reads the diff,
writes state outside the repository, and never stages, commits or pushes.

```
┌ bin ───────────────┬ bin/gitreview.ts ──────────────────────────┐
│ ▾ bin/ 1 +8 -0     │ bin/gitreview.ts  A +8 -0                  │
│   A gitreview.ts   │ @@ -0,0 +1,8 @@                            │
│ ▾ src/ 11 +1369    │      1 +#!/usr/bin/env bun                │
│   A app.tsx +620   │      2 +import { ensureSolidTransform…    │
└────────────────────┴────────────────────────────────────────────┘
 target Diff review tool · 24 files · 1/62 · 1 queued · 0 detached · 0 sent   budget 312 LOC · 12m04s · 1550 LOC/h
```

![gitreview reviewing a branch diff](docs/screenshots/review.png)

*Reviewing `HEAD~10` in a terminal: the changed-path tree, risk and metadata in
the file header, folded unchanged runs, and the review budget plus playlist
progress in the footer.*

## Install

Bun 1.3 or newer (CI pins 1.3.14), `git`, and — for sending — a running
opencode.

Not published to npm. Clone the repository and install once:

```sh
git clone https://github.com/afifsohaili/gitreview.git
cd gitreview
bun install
```

From any repository, point `bunx` at the checked-out binary:

```sh
bunx /absolute/path/to/gitreview/bin/gitreview.ts origin/develop
```

Inside the checkout, the same entry point is:

```sh
bun run bin/gitreview.ts origin/develop
```

## Run

```
gitreview [base] [options]
```

The working tree (tracked and untracked) is diffed against `base`. The default
base is `origin/HEAD`, else `HEAD`.

| Flag | Meaning |
| --- | --- |
| `pr <number\|url\|branch>` | review a GitHub pull request instead of a local diff |
| `--approve` | submit the review as an approval (pr mode) |
| `--request-changes` | submit the review requesting changes (pr mode) |
| `[base]` | what to diff against; default `origin/HEAD`, else `HEAD` |
| `-b, --base <ref>` | same, named |
| `-U, --context <n>` | lines of context around each change (default 12) |
| `--exclude <pathspec>` | leave a path out of the diff; repeatable; replaces the config's `exclude` when given |
| `--no-untracked` | ignore files git does not track yet |
| `--staged` | review the index instead of the working tree; untracked files are skipped |
| `--merge-base` | diff from the merge base with `<ref>` |
| `--since <date>` | diff from the last commit before this date |
| `--diff-file <path\|->` | read a patch from a file, or stdin with `-`, instead of git |
| `--json` | print the diff summary as JSON and exit; cannot combine with `--stat` |
| `--stat` | print one `+n -n` line per file plus a total, then exit |
| `--theme <dark\|light>` | interface theme (default `dark`) |
| `--no-color` | keep colour out of the interface |
| `--config <path>` | read settings from this file instead of `~/.config/gitreview/config.json` |
| `--version` | print the version and exit |
| `-h, --help` | print the help and exit |

## Keys

Vim-shaped, because a review is read with the hands already on `j`/`k`. `?`
opens the same list as a searchable overlay; `:` opens the command palette.

<!-- KEYMAP:START -->
| Key | Action | Context |
| --- | --- | --- |
| `j` / `down` | one row down | move |
| `k` / `up` | one row up | move |
| `ctrl+j` / `ctrl+n` / `]f` / `J` | next file | file |
| `ctrl+p` / `ctrl+k` / `[f` / `K` | previous file | file |
| `ctrl+d` / `ctrl+f` | half page down | move |
| `ctrl+u` / `ctrl+b` | half page up | move |
| `pagedown` | full page down | move |
| `pageup` | full page up | move |
| `ctrl+e` | scroll one row | move |
| `ctrl+y` | scroll one row back | move |
| `gg` | first row | move |
| `G` | last row | move |
| `h` / `left` | scroll code left | move |
| `l` / `right` | scroll code right | move |
| `0` | back to column 1 | move |
| `ctrl+o` | go to file | file |
| `/` | filter files by path | file |
| `c` / `enter` | comment on line | comment |
| `dd` | delete comment | comment |
| `s` | send queued | comment |
| `S` | send this comment | comment |
| `o` | pick opencode session | system |
| `r` | mark reviewed | review |
| `R` | re-read the diff | system |
| `v` | hide reviewed files | file |
| `f` | hide noise | view |
| `w` | watch the repo | system |
| `zo` | open directory | file |
| `zc` | close directory | file |
| `za` | toggle directory | file |
| `q` / `ctrl+c` | save and quit | system |
| `V` | select a line range | move |
| `F` | search inside the diff | view |
| `t` | review budget | review |
| `H` | toggle syntax highlighting | view |
| `x` | tick checklist item | review |
| `ctrl+x` | open review checklist | review |
| `n` | next search match | view |
| `N` | previous search match | view |
| `a` | cycle severity | comment |
| `A` / `shift+tab` | cycle category | comment |
| `tab` | next severity field | comment |
| `?` | show every key | system |
| `:` | run a command | system |
| `return` | run the highlighted item | system |
| `escape` | close without running | system |
| `ctrl+u` | clear the input | system |
| `ctrl+s` | toggle side-by-side | view |
| `W` | toggle line wrapping | view |
| `E` | export review as markdown | review |
| `ctrl+g` | submit review to GitHub | review |
| `y` | yank path:line | move |
| `Y` | yank the file path | move |
| `]g` | next playlist file | file |
| `[g` | previous playlist file | file |
|  | sort the tree by risk | view |
| `X` | files without a test change | review |
| `m` | set a mark | move |
| `'` | jump to a mark | move |
| `[o` | jump back | move |
| `]o` / `ctrl+i` | jump forward | move |
| `Z` | focus one hunk | view |
| `O` | toggle the file outline | view |
| `:commits` | review commit by commit | review |
| `g h` | file history | file |
| `B` | toggle blame | view |
| `ctrl+q` | list every open item | review |
| `space` | select a file for bulk actions | file |
| `]h` | next hunk | move |
| `[h` | previous hunk | move |
<!-- KEYMAP:END -->

Uppercase is a different action: `s` sends everything queued, `S` sends one;
`v` hides reviewed files, `V` starts a range; `h` scrolls the code, `H` toggles
syntax highlighting; `r` marks a file reviewed, `R` re-reads the diff.

`g`, `z`, `d`, `]` and `[` are prefixes: they wait for the next key. `gg` goes to
the first row, `dd` deletes the comment under the cursor, `zo`/`zc`/`za`
open/close/toggle the current file's directory, `]f`/`[f` step files.

`ctrl+u` is half-page up while browsing and clear-input inside a prompt. The
table lists both, with their contexts. `ctrl+j` needs a terminal that reports
ctrl+letter distinctly (the kitty keyboard protocol); where the terminal folds
`ctrl+j` into Enter, `ctrl+n` and `]f` are the safe alternatives.

## Review workflow

### Budget

The footer carries a review budget on every frame: changed LOC, elapsed time and
LOC/hour. `t` opens the panel with the same numbers, the distance to the 300 LOC
/ 60 minute target, and the next chunk of unreviewed files (chunks are cut at
400 LOC). LOC counts added and deleted lines, not context. The research-backed
thresholds are in the panel: 200–400 LOC is the sweet spot, 60 minutes is
tiring, 90 minutes is the stop sign. `esc` or `t` closes it.

### Checklist

`ctrl+x` opens the review checklist. The repo's file is
`.gitreview/checklist.md`; `- [ ] text` and `- [x] text` under `## Heading`
become items. A missing file falls back silently to the built-in checklist; an
unreadable or malformed one falls back with the reason in the status line.
`j`/`k` move, `x` ticks. Open items are appended to the next prompt under a
`Checklist` heading. Ticks live in memory for the session; they are not written
to state.

### Comments, severity and category

`c` or `enter` comments on the line under the cursor (or the nearest line).
Type the note, `enter` saves, `esc` cancels. The comment is drawn under its line
with a severity mark and its category.

`a` cycles severity: `blocking`, `major`, `minor`, `nit`, `praise`. `A` cycles
category: `bug`, `security`, `perf`, `style`, `test`, `question`. Both act on the
comment under the cursor and say which value they landed on. Inside the composer,
`tab` cycles severity and `shift+tab` cycles category.

`dd` deletes the comment under the cursor. A queued comment has no edit action:
delete it and write it again.

### Range and suggestion

`V` starts a visual range at the nearest line. `j`/`k` extend it; `c` or `enter`
opens the composer for the range; `esc` cancels. A range that mixes added and
deleted lines, or crosses a hunk boundary, is refused with the reason in the
status line.

Inside the composer, `ctrl+y` toggles suggestion mode: the draft becomes the
replacement text instead of the note. A suggestion is sent in a fenced
`suggestion` block and exported the same way.

### Search

`F` searches inside the diff. A lowercase query ignores case; one uppercase
letter makes the match case-sensitive. `enter` jumps to the first match, `n`/`N`
step and wrap, `esc` cancels. Search stops at 10,000 matches and skips a file
over 2 MB; the status line says `truncated` or how many files were skipped.

`/` is a different interaction: it filters the file tree by path regex. It
applies as you type, refuses a pattern that does not compile, and is remembered
with the rest of the state.

### Export

`E` writes the review as Markdown. `:` then `export review as JSON` writes JSON.
Both land in the repository root, or in `GITREVIEW_EXPORT_DIR` when it is set,
as `review-<base>.md` or `review-<base>.json`. Comments already sent are left
out of an export.

Markdown is a severity table, then one section per file: `path:line`,
`severity/category`, the quoted line, the note, and a fenced suggestion. JSON is
`version: 1`, the base, `generatedAt`, a count per severity, and one record per
comment with path, side, line, end line, severity, category, status, quote, note
and suggestion.

### Send

`s` sends every queued comment; `S` sends the one under the cursor. With no
target session, the sender opens the picker (`o`) instead of dropping the
review.

The prompt is one message. Its header names the base and the file count, then
each comment is numbered and grouped by severity:

```
Review vs origin/develop — 24 files. Comments below.
3 blocking, 1 nit

1. [blocking/bug] src/lib/costs/record-run-cost.ts:71
   > currency: input.currency ?? "USD",
   USD is never assumed. Make the caller name it.
```

A multi-line comment reads `path:first-last`, an old-side line is marked
`(old side)`, and a suggestion adds a fenced `suggestion` block. When checklist
items are still open, the prompt ends with a `Checklist` heading and those open
items.

A successful send marks those comments `sent`, persists that, and leaves them
out of later sends and exports. A detached comment cannot be sent until it is
deleted or re-anchored.

### Resume

Opening the same repository again loads its state: comments (re-anchored by
quoted text on the same side, nearest to the line they were written on), reviewed
files, collapsed directories, the noise/reviewed/filter toggles, the search query,
syntax on/off and the target session. The review clock starts fresh on each
launch.

A comment whose line is gone is marked `detached` with `✕` and `(line gone)`;
it is never moved to a line it did not see. State writes are atomic and go
through one file per repo; two instances running at once are last-writer-wins,
because the app does not take `withStateLock` today. A corrupt state file is
renamed to `*.corrupt-<stamp>` and the review starts clean.

## opencode

The client resolves the server from `OPENCODE_URL` and `OPENCODE_PASSWORD`, or
else from `~/.local/state/opencode/service.json`. `o` lists the root sessions for
this repository, newest first (`parentID=null`; subagent sessions are excluded).
Nothing is picked for you, and the choice is remembered per repository.

What is sent is the prompt text above and nothing else. The diff itself is not
uploaded; the quoted lines in the comments are the only code the agent sees.

A 5xx response is retried up to three times (10, 50, 200 ms backoff). A `400`,
`404` or `422` falls back to the older payload and route shapes that opencode
servers have used. A transport failure is never retried, because delivery is
unknown — retrying could post the review twice. The error says
`delivery unknown; check the session before resending`.

## Config

The default file is `~/.config/gitreview/config.json`. `--config <path>` or
`GITREVIEW_CONFIG` reads another file. A missing default file is fine. The file
must be a JSON object; every key is optional:

```json
{
  "base": "origin/develop",
  "context": 8,
  "exclude": ["dist/**", "*.snap"],
  "untracked": true,
  "staged": false,
  "mergeBase": false,
  "since": "2026-11-01",
  "color": true,
  "theme": "dark"
}
```

CLI flags beat the config file, and the config file beats the defaults:
`context` 12, `untracked` true, `staged` false, `mergeBase` false, `color` true,
`theme` `dark`. An unknown key warns and is ignored. A wrong type or value exits
2 with the file, the key and the expected shape. When at least one `--exclude`
is passed, it replaces the config's `exclude` list; it does not append.

## State

State lives in `~/.local/state/gitreview/<repo-slug>-<hash>.json`;
`GITREVIEW_STATE_DIR` moves the directory. The file is written atomically: a
sibling temp file, fsync, then rename, mode 0600. Version 2 is current; a version
1 file is accepted and migrated on read, with unknown fields preserved. Nothing
is written into the repository except exports.

## Limits

- Untracked files: the first 300 from `git ls-files --others`, loaded eight at a
  time. A file over 1 MiB is skipped, and a binary-only patch is skipped. The
  status line reports how many were added, large-skipped or failed.
- Changed files: the first 10,000 are kept; the rest are omitted with a
  `files omitted (limit)` note.
- Unified diff only. There is no split view.
- Binary files appear in the tree with no hunks.
- A long line is one terminal row; `h`/`l` scroll it horizontally.
- Content search: 10,000 matches, 2 MB per file.
- A comment quote is capped at 300 characters.
- The diff is read at start, and on `R` or `w`. It is never recomputed per
  keystroke, per file switch or per cursor move.

## Performance

Measured on the development machine with Bun 1.3.14:

| Measure | Result | Source |
| --- | --- | --- |
| Parse a 3.6 MB synthetic patch (200 files, 48k lines) | ~3 ms | `bun run test/bench/bench.ts` |
| Load 200 untracked files | ~0.42 s (from 1.90 s serialised) | wave-1 measurement in `plans/0001-100x/PLAN.md` |
| Cached keystroke on a 48k-line file | ~0.00 ms (budget 4 ms) | `bun run test/bench/bench.ts` |
| Tests | 475 across 23 files | `bun test` |

`test/bench/README.md` explains each benchmark and its current budget.

## Development

```sh
bun test
bun run typecheck
bun run test/bench/bench.ts --check
bun run scripts/gen-keymap.ts --check
./scripts/verify.sh
```

The key table in this file is generated from `src/ui/keymap.ts` and
`src/ui/help-model.ts`. After adding a key, run `bun run scripts/gen-keymap.ts`
and replace the block between `<!-- KEYMAP:START -->` and
`<!-- KEYMAP:END -->`; `--check` fails when the two drift.

CI (`.github/workflows/ci.yml`) runs on `ubuntu-latest`: `bun install
--frozen-lockfile`, `bun run typecheck`, `bun test` and
`bun run test/bench/bench.ts --check`. The live TUI smoke test drives a real
Herdr pane and is local only, never CI:

```sh
HERDR_ENV=1 ./scripts/smoke-herdr.sh
```

## Contributing

Changes start with a failing test. Read [CONTRIBUTING.md](CONTRIBUTING.md) for
setup, the gate, and where each module lives. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
maps the data flow; [docs/TESTING.md](docs/TESTING.md) explains the four test
layers and the live TUI smoke.

```sh
bun run verify        # typecheck + tests + benchmark budgets
HERDR_ENV=1 bun run smoke
```

## License

MIT © 2026 Afif Sohaili. See [LICENSE](LICENSE).
