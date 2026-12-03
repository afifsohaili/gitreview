# Architecture

One process, one terminal, one review. The tool reads a diff, renders it, and
sends comments to an agent. It never writes to the repository.

## Data flow

```
argv ──▶ cli.ts ──▶ config.ts
                      │
                      ▼
              git.ts (diff, cache) ──▶ patch.ts ──▶ DiffFile[]
                      │                                │
                      ▼                                ▼
              opencode.ts                    review/model.ts (rows)
                                                       │
                                                       ▼
                                               app.tsx (Solid TUI)
                                                       │
                       ┌───────────────────────────────┼──────────────────┐
                       ▼                               ▼                  ▼
                 comments.ts                     state.ts           export.ts
                       │                               │                  │
                       ▼                               ▼                  ▼
                 opencode prompt                 ~/.local/state     markdown/JSON
```

`main.tsx` builds the diff, loads state, and renders `App`. `App` owns the signals;
everything else is a pure module or a thin adapter.

## Modules

| Module | Responsibility | Depends on |
|---|---|---|
| `cli.ts` | parse argv, help, format `--json`/`--stat` | config |
| `config.ts` | config file + CLI precedence, validation | ui/keys |
| `git.ts` | git commands, diff load, untracked pool, metadata | patch, binary, submodule |
| `patch.ts` | unified patch parser and diagnostics | types |
| `review/model.ts` | rows, word/char runs, comment index, caches | patch, highlight, memory |
| `review/budget.ts` | LOC, elapsed, rate, chunks | types |
| `review/playlist.ts` | ordered review, progress, estimate | diff |
| `review/risk.ts` | risk score, test gaps | types |
| `review/notes.ts` | author notes parsing | — |
| `review/analytics.ts` | review samples, JSONL history | — |
| `review/comment-ops.ts` | dedupe, merge, apply-to-all | comments |
| `review/focus.ts` | hunk blocks, focus windows | model |
| `comments.ts` | comment model, re-anchor, prompt | types |
| `opencode.ts` | session list, prompt delivery, SSE | — |
| `github.ts` / `gitlab.ts` | PR/MR info, diff, review submit | export |
| `state.ts` | atomic persisted state, migration, lock | — |
| `cache.ts` | disk diff cache, prune | types |
| `safety.ts` | control-strip, path sanitize, secret redact | — |
| `ui/theme.ts` | palettes, glyphs, contrast | — |
| `ui/keymap.ts` | action ids, default keys | — |
| `ui/commands.ts` | command line parse, history, completion | keymap |
| `app.tsx` | state, effects, dispatch, layout | all of the above |

## Seams

Every replaceable boundary is an interface plus one selection point:

- **opencode** — `setFetcher` in `opencode.ts`; tests never hit a server.
- **git and editors** — `run` seams in `git.ts`, `history.ts`, `blame.ts`,
  `resolve.ts`, `github.ts`, `gitlab.ts`.
- **state and cache** — `GITREVIEW_STATE_DIR`, `GITREVIEW_CACHE_DIR`; atomic
  writes; a broken store never stops a review.
- **keymap** — `KEYMAP` is data; `bindingTable` maps a key to an action, and a
  user config overrides it.
- **theme** — `C` is a mutable palette; `applyPalette` swaps values in place so
  every existing import follows.
- **diff source** — file, stdin (`--diff-file -`), PR, MR, cache, or stream.

## Invariants

1. The repository is read-only: no stage, commit, checkout or push.
2. State lives outside the working tree, under the XDG state directory.
3. A network failure that may have delivered a prompt is **never retried**
   silently; the error says "delivery unknown".
4. Diff text is untrusted: control sequences are stripped on load, secret-shaped
   strings are redacted before a prompt is sent.
5. A pure module does not import `app.tsx`, and the TUI does not parse git.

## Performance budgets

The gate is `test/bench/bench.ts --check` locally, and the same check with a 2.5x tolerance on shared CI runners:

| Work | Budget |
|---|---|
| parse a 3.6 MB patch | 40 ms |
| rows for one file with 20 comments | 8 ms |
| rows for 200 files | 100 ms |
| cached keystroke over 48k lines | 4 ms |
| comment index, 2,000 comments | 5 ms |
| fuzzy rank, 1,000 paths | 12 ms |

If a change makes one miss, measure before raising the number. The budget exists
so a keystroke never waits for the whole diff.

## Why these shapes

The project started as one 958-line `app.tsx`. It was split in phase 0 of
`plans/0001-100x` so twenty later changes could land without touching the same
function. The same reason drives the module boundaries above: a new review
feature should be a new pure module plus a small dispatch entry, not another
branch in the render function.
