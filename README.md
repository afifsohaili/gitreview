# gitreview

A terminal reviewer for a branch diff. It reads the diff, shows a tree of only the
paths that changed, opens one file at a time, and sends what you write straight to
an opencode session.

```
┌ bin ───────────────┬ bin/gitreview.ts ──────────────────────────┐
│ ▾ bin/ 1 +8 -0     │ bin/gitreview.ts  A +8 -0                  │
│   A gitreview.ts   │ @@ -0,0 +1,8 @@                            │
│ ▾ src/ 11 +1369    │      1 +#!/usr/bin/env bun                │
│   A app.tsx +620   │      2 +import { ensureSolidTransform…    │
└────────────────────┴────────────────────────────────────────────┘
 target Diff review tool · 12m   24 files · 1 queued · 0 sent
```

## Run

```sh
bunx /Users/<you>/Projects/gitreview/bin/gitreview.ts develop
# or, inside the repo
bun run bin/gitreview.ts origin/develop
```

| Flag | Meaning |
|---|---|
| `[base]` | what to diff against; default `origin/HEAD`, else `HEAD` |
| `-b, --base <ref>` | same, named |
| `-U, --context <n>` | lines of context (default 12) |
| `--exclude <pathspec>` | leave paths out of the diff; repeatable |
| `--no-untracked` | ignore files git does not track yet |

## Keys

Vim-shaped, because a review is read with the hands already on `j`/`k`.

| Key | Does |
|---|---|
| `j` `k` / arrows | one row |
| `ctrl+d` `ctrl+u` | half page down / up |
| `ctrl+f` `ctrl+b` | half page down / up |
| `PgDn` `PgUp` | full page |
| `ctrl+e` `ctrl+y` | scroll one row, cursor stays |
| `gg` / `G` | first / last row |
| `h` `l` / arrows | scroll the code 4 columns left / right |
| `0` | back to column 1 |
| `ctrl+p` | go to a file: fuzzy search over every path in the diff |
| `ctrl+j` `ctrl+k` | next / previous file |
| `ctrl+n` | next file |
| `]f` `[f` | next / previous file (vim bracket prefix) |
| `J` `K` | next / previous file |
| `zo` `zc` `za` | open / close / toggle the current file's directory |
| `/` | filter the file list by a path regex (`.*test.*`, `^src/`, `lib/`); enter applies, esc reverts, an empty pattern clears |
| `c` or `enter` | comment on the line under the cursor |
| `dd` | delete the comment under the cursor |
| `s` / `S` | send every queued comment / send this one |
| `o` | pick the opencode session that receives reviews |
| `r` | mark the file reviewed, then move to the next |
| `v` | hide the files already marked reviewed |
| `f` | hide noise (lockfiles, `*.md`, minified, snapshots) |
| `R` | re-read the diff |
| `w` | watch the repo and re-read after edits |
| `q` | save and quit |

`ctrl+p` ranks by what a picker should: word boundaries in the path, runs of
consecutive characters and short gaps — so `bt` finds `lib/b.ts` rather than
`components/button.tsx`. Matched characters are highlighted; `ctrl+n`/`ctrl+p`
move the list while it is open.

`ctrl+j` needs a terminal that reports ctrl+letter distinctly (the kitty keyboard
protocol); where the terminal folds `ctrl+j` into Enter it opens the comment box
instead, so `]f` and `ctrl+n` are the safe alternatives.

The path filter matches the whole path, directory included, case-insensitively.
It applies as you type (the prompt shows the match count), refuses a pattern that
does not compile, and is remembered with the rest of the state.

Three rows of context stay around the cursor, as `scrolloff=3` does. The footer
shows the cursor's row out of the file's rows (`28/62`), so a scroll is visible
even when the diff is all additions.

## Sending

`o` lists sessions in this repository, newest first, and picks none for you. The
chosen session is remembered per repo. `s` turns the queued comments into one
message:

```
Review vs origin/develop — 191 files. Comments below.

1. src/lib/costs/record-run-cost.ts:71
   > currency: input.currency ?? "USD",
   USD is never assumed. Make the caller name it.
```

It posts to `POST /api/session/:id/prompt` as `{ prompt: { text } }`, falling back to
the legacy `/message` shape on a 4xx. The service is discovered from
`~/.local/state/opencode/service.json` (or `OPENCODE_URL` + `OPENCODE_PASSWORD`).

## State

Comments, reviewed files, collapsed directories, the noise and reviewed toggles,
the path filter and the target session live in `~/.local/state/gitreview/<repo-slug>-<hash>.json`. Nothing is
written into the repository. A comment stores the quoted line as well as its
number, so after the agent edits the file it is found again by text; if the line
cannot be found it is shown as `detached`, never moved silently.

## Development

```sh
bun test        # 34 tests: parser, tree, filter, anchoring, prompt, git, opencode client
bunx tsc --noEmit
```

The diff parser is fed only what git writes: modify, add, delete, rename, binary,
and `--no-index` patches for untracked files. `--src-prefix/--dst-prefix` are forced
so `diff.mnemonicPrefix` cannot change the headers mid-review.

## Limits

- Unified view only. Split view doubles the width problem at 80 columns.
- A queued comment cannot be edited; delete it and write it again.
- Long lines are truncated to one terminal row and read by scrolling with `h`/`l`.
- The diff is read at start and on `R` or `w`; it is not recomputed per keystroke.
