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

| Key | Does |
|---|---|
| `j` `k` / arrows | move one row |
| `ctrl+d` `ctrl+u` / page keys | move a page |
| `J` `K` | next / previous file |
| `h` `l` | collapse / expand the current file's directory |
| `enter` | comment on the line under the cursor |
| `s` | send every queued comment |
| `S` | send the comment under the cursor |
| `d` | delete the comment under the cursor |
| `o` | pick the opencode session that receives reviews |
| `r` | mark the file reviewed, then move to the next |
| `f` | hide noise (lockfiles, `*.md`, minified, snapshots) |
| `R` | re-read the diff |
| `w` | watch the repo and re-read after edits |
| `q` | save and quit |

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

Comments, reviewed files, collapsed directories, the noise toggle and the target
session live in `~/.local/state/gitreview/<repo-slug>-<hash>.json`. Nothing is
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
- Long lines are truncated, not wrapped, so one diff line stays one terminal row.
- The diff is read at start and on `R` or `w`; it is not recomputed per keystroke.
