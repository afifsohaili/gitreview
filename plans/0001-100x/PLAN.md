# 0001 — gitreview 100x

Status: in progress (wave 1 merged, wave 2 next)
Owner: integration session
Date: 2026-12-02

## What the product is

A terminal reviewer for a branch diff: parse `git diff`, show a tree of changed
paths, read one file at a time, queue line comments, send them to an opencode
session.

2,552 lines at the start. Bun + OpenTUI + Solid. Single god-file (`src/app.tsx`,
958 lines) split in Phase 0.

## Baseline measured (main @ Phase 0)

| Thing | Now | Target |
|---|---|---|
| `parsePatch` on 3.6 MB / 48k lines | 3.3 ms | keep < 15 ms |
| Row build, every file (48k lines) | 22 ms | < 10 ms |
| Single-file row build | 0.2 ms | < 1 ms |
| Startup on 191-file diff | one `git diff` + up to 300 sequential spawns | one batch, < 300 ms |
| Keystroke on 3.6 MB diff | rebuilds rows and runs | p99 < 8 ms |
| Tests | 73 | 350+ |
| Capability workstreams | 0 | 50 |

## Research that drives the plan

1. **Review effectiveness** (Cisco/SmartBear, PSP study): defect detection collapses
   above 200–400 LOC per review and above 60–90 minutes. Nothing measured either.
2. **TUI conventions** (`monospace-design-tui`, `tui-design`): footer hints, `?` help,
   which-key for prefixes, quit ladder (`Esc` never quits), search vs filter are
   different interactions, visual mode for ranges, stable selection on refresh.
3. **TUI performance**: virtualize, cache derived rows, never do O(all) work per
   keystroke, batch child processes.
4. **opencode 2.4.3 live API** (verified): `parentID=null` is the roots filter;
   prompt body `{ text, delivery, id? }`; `/api/session/active`, `/api/event`,
   `/api/experimental/session/:id/wait` exist.

## Constraints

- Global contract: no unrequested comments; TDD; conventional commits; typecheck after TS.
- Repo policy is NEVER COMMIT. The user approved feature-branch commits in
  `.worktrees/`, merged to main only by the integrator.
- One worktree per workstream, one branch, one commit, one report.

## Phase 0 — parallel-ready base (done)

`src/ui/theme.ts`, `src/ui/components.tsx`, `src/ui/overlays.tsx`,
`src/ui/keymap.ts`, `src/review/model.ts`, a slimmer `src/app.tsx`, a synthetic
benchmark harness (`test/bench/bench.ts`) and a merge gate (`scripts/verify.sh`).

Commit `83f2abb`. 73 tests, typecheck, benches green.

## The 50 workstreams

Ten waves of five. Each wave merges into main before the next starts. `app.tsx`
has exactly one owner per wave; every other workstream ships a module plus
wiring notes.

### Wave 1 — foundations (running)

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 01 | Git loader v2 | `src/git.ts`, `test/git.test.ts` | bounded-parallel untracked (8), 1 MB skip, staged / merge-base / since, one tracked spawn; tested |
| 02 | Render performance | `src/review/model.ts`, `src/app.tsx`, `test/model.test.ts`, `test/bench/bench.ts` | row cache, word-run LRU, stable references, keystroke budget; bench |
| 03 | Comment taxonomy | `src/comments.ts`, `src/ui/comment-badge.tsx`, `test/comments.test.ts` | 5 severities, 6 categories, grouped prompt, badge; tested |
| 04 | opencode client v2 | `src/opencode.ts`, `test/opencode.test.ts` | `parentID=null`, typed errors, retry policy, active, wait, SSE; tested via injected fetch |
| 05 | CLI + config | `src/cli.ts`, `src/config.ts`, `src/main.tsx`, `bin/gitreview.ts`, `test/cli.test.ts` | validated flags, config precedence, `--json`, `--stat`, `--version`; tested |

### Wave 2 — perception

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 06 | Search v2 | `src/search.ts`, `src/fuzzy.ts`, `test/search.test.ts`, `test/fuzzy.test.ts` | in-diff content search, `n`/`N`, smart case, basename weighting, incremental index |
| 07 | Theme + a11y | `src/ui/theme.ts`, `src/ui/theme-builtin.ts`, `src/ui/theme-detect.ts`, `test/theme.test.ts` | dark/light, `NO_COLOR`, 16-colour, colourblind-safe, ASCII glyphs |
| 08 | Syntax highlighting | `src/syntax.ts`, `src/ui/line-runs.ts`, `test/syntax.test.ts` | per-language tokens, graceful fallback, toggle, no layout shift |
| 09 | Review budget | `src/review/budget.ts`, `src/ui/budget.tsx` | LOC, elapsed, LOC/hour, 60/90-min nudge, per-file cost; tested |
| 10 | Checklist | `src/review/checklist.ts`, `src/ui/checklist.tsx` | repo checklist file, toggle, prompt inclusion; tested |

App owner: 09.

### Wave 3 — workflow

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 11 | Range comments + suggestions | `src/review/selection.ts`, `src/ui/selection.tsx`, `test/selection.test.ts` | visual range, multi-line comment, suggested replacement |
| 12 | Export | `src/export.ts`, `test/export.test.ts` | markdown, JSON, GitHub review body, file/clipboard payload |
| 13 | Large-diff mode | `src/diff.ts`, `test/diff.test.ts` | lazy hunks, fold unchanged, per-file summary, 10k-file guard |
| 14 | Help + footer + palette | `src/ui/help.tsx`, `src/ui/footer.tsx`, `src/ui/palette.tsx`, `test/palette.test.ts` | `?`, contextual footer, prefix popup, command palette |
| 15 | State v2 | `src/state.ts`, `test/state.test.ts` | atomic write, schema migration, resume, undo/redo, lock |

App owner: 11.

### Wave 4 — reading

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 16 | Remappable keymap + counts | `src/ui/keys.ts`, `src/config.ts`, `test/keys.test.ts` | user keymap JSON, `5j`, leader, Esc ladder |
| 17 | Side-by-side + mouse | `src/ui/view.tsx`, `src/ui/mouse.ts`, `test/view.test.ts` | split view, wrap, click, wheel, drag select |
| 18 | Diff quality | `src/highlight.ts`, `src/patch.ts`, `test/highlight.test.ts`, `test/patch.test.ts` | char-level runs, moved lines, function context |
| 19 | GitHub PR mode | `src/github.ts`, `test/github.test.ts` | `gitreview pr <n>` via `gh`, submit review, verdicts |
| 20 | Docs + CI | `README.md`, `.github/workflows/`, `test/bench/README.md` | generated key table, CI, benchmarks documented |

App owner: 17.

### Wave 5 — judgement

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 21 | Review analytics | `src/review/analytics.ts`, `test/analytics.test.ts` | time/file, LOC/hour, comment yield, history |
| 22 | Chunking | `src/review/chunks.ts`, `test/chunks.test.ts` | split >400 LOC into ordered chunks with progress |
| 23 | Risk + test gap | `src/review/risk.ts`, `test/risk.test.ts` | rank by size, churn, sensitive path, tests touched |
| 24 | Author notes | `src/review/notes.ts`, `test/notes.test.ts` | read repo notes file, attach to files, include in prompt |
| 25 | Vim operators + visual | `src/ui/operators.ts`, `test/operators.test.ts` | counts, `d`/`y`/`>` on ranges, visual mode |

App owner: 25.

### Wave 6 — focus

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 26 | Focus mode | `src/review/focus.ts`, `test/focus.test.ts` | next unreviewed hunk, hides the rest, progress |
| 27 | Comment ops | `src/review/comment-ops.ts`, `test/comment-ops.test.ts` | dedupe, apply-to-all, move, merge |
| 28 | Memory budget | `src/review/memory.ts`, `test/memory.test.ts` | byte budget, unload far files, RSS report |
| 29 | Streaming load | `src/git-stream.ts`, `test/git-stream.test.ts` | first frame before full parse, incremental append |
| 30 | Marks + jumplist | `src/ui/jumps.ts`, `test/jumps.test.ts` | `m{a-z}`, `'{a-z}`, ctrl+o/ctrl+i |

App owner: 26.

### Wave 7 — infrastructure

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 31 | Background indexer | `src/worker/indexer.ts`, `test/indexer.test.ts` | worker builds file/line index off the render thread |
| 32 | Disk diff cache | `src/cache.ts`, `test/cache.test.ts` | keyed by base+head+mtime, instant reload, eviction |
| 33 | Binary/image diff | `src/binary.ts`, `test/binary.test.ts` | size, hash, image dimensions, clear placeholder |
| 34 | Submodule diff | `src/submodule.ts`, `test/submodule.test.ts` | pointer changes, commit range summary |
| 35 | Macros | `src/ui/macros.ts`, `test/macros.test.ts` | record, replay, named macros |

App owner: 35.

### Wave 8 — navigation

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 36 | Command mode | `src/ui/commands.ts`, `test/commands.test.ts` | `:`, history, completion, scriptable actions |
| 37 | Multi-select + bulk | `src/review/bulk.ts`, `test/bulk.test.ts` | mark files, bulk reviewed/hide/send |
| 38 | Outline | `src/ui/outline.tsx`, `test/outline.test.ts` | hunk/comment minimap, click to jump |
| 39 | Quickfix list | `src/ui/quickfix.tsx`, `test/quickfix.test.ts` | all comments/todos in one list, jump |
| 40 | Blame gutter | `src/blame.ts`, `test/blame.test.ts` | per-line author and age, cached |

App owner: 36.

### Wave 9 — context

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 41 | File history | `src/history.ts`, `test/history.test.ts` | `git log -p -- file` view, commit picker |
| 42 | Resolver | `src/resolve.ts`, `test/resolve.test.ts` | jump to imported file if in diff, else `$EDITOR` |
| 43 | Whitespace | `src/whitespace.ts`, `test/whitespace.test.ts` | tabs, EOL, trailing space, ignore-whitespace |
| 44 | Commit review | `src/commits.ts`, `test/commits.test.ts` | commit list, one commit at a time, progress |
| 45 | Ticket links | `src/tickets.ts`, `test/tickets.test.ts` | extract Linear/Jira/GitHub refs from branch + log |

App owner: 41.

### Wave 10 — edges and shipping

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 46 | GitLab MR mode | `src/gitlab.ts`, `test/gitlab.test.ts` | `gitreview mr <n>` via `glab`, submit |
| 47 | Clipboard + stdin | `src/clipboard.ts`, `src/stdin.ts`, `test/clipboard.test.ts` | OSC52 over SSH, `--diff-file -` |
| 48 | Safety | `src/safety.ts`, `test/safety.test.ts` | strip ANSI/control chars, redact secrets, safe paths |
| 49 | Fuzz + snapshot | `test/fuzz/`, `test/snapshot/`, `scripts/fuzz.ts` | generated patch inputs, rendered-frame snapshots |
| 50 | Packaging | `scripts/build.ts`, `completions/`, `man/`, `test/completions.test.ts` | `bun build --compile`, zsh/bash/fish, man page |

App owner: 47.

## Per-wave protocol

1. Spawn five agents, one worktree each, disjoint file sets.
2. Wait for all five. Each report must contain a red test output and green gates.
3. Merge sequentially into main (`--no-ff`), running `./scripts/verify.sh` after each.
4. Wire the wave's modules into `src/app.tsx` once, as the app owner's diff lands.
5. Run an adversarial verifier on the merged wave: spec coverage, mutation checks on
   three tests (break the code, confirm red), and a behaviour read of `src/app.tsx`.
6. Record divergences and commit SHAs in this file. Rebase the next worktrees on main.

## Wave log

| Wave | Commits | Tests | Divergences |
|---|---|---|---|
| 1 | `a01da86` taxonomy, `d557fd7` opencode, `ff2a1dc` perf, `0e05ea8` cli, `321c2b5` git | 73 → 190 | `--since` is `git rev-list -1 --before`; 3 retries = 4 attempts; `CommentBadge` shipped but `CommentView` paints the glyph inline; untracked timing 1.90 s → 0.42 s for 200 files |

| 2 | `8df19e7` budget, `b60e1f6` checklist, `d3c2b49` theme, `df1d297` syntax, `c56233b` search | 190 → 337 | `t` opens budget, `H` toggles syntax (not `t`), `F` searches content, `n`/`N` step matches; checklist ticks are in-memory; search highlights by jumping, not painting |
| 3 | `6859510` state, `396da36` export, `c6405d3` large-diff, `0847678` help, `a763071` selection | 337 → 468 | `?` help, `:` palette, `E` export, `V` range, `ctrl+y` suggestion; `t` budget panel now closes with esc; exports honour `GITREVIEW_EXPORT_DIR`; fold-unchanged and `sortByWeight` are tested but not yet wired; state writes version 2 |
| 4 | `dd6e0c1` github, `730e2c3` keymap, `ff59f9f` diff-quality, `2ea9ace` docs, `55ae8bc` view, `6c6e612` pr cli, `84e6f6d` wiring | 468 → 618 | counts and Esc ladder wired; custom keymap JSON validated but dispatch still fixed; split cells are plain text; single-column wrap not wired; `ctrl+g` submits a PR review but no live PR was used in tests |
| 5 | `b06f605` playlist, `75cbf66` analytics, `866b3b1` notes, `68785ce` risk, `587af88` operators, integration | 618 → 804 | playlist risk order uses its own heuristic until wave 6 wires `risk.ts`; notes come from `.gitreview/notes.md` only (PR body not merged); analytics append on quit, JSONL, capped 500; `X` shows test gaps, palette toggles risk sort; yank writes the status payload, OSC52 not wired |
| 6 | `87f9872` streaming, `0b93c7f` comment ops, `3fb4a31` jumps, `132e6e6` memory, `6fbf856` focus, integration | 804 → 986 | focus seen set is in memory; marks persist in state; comment merge/apply and the memory report live in the palette; streaming parser is merged but `reload` still uses `loadDiff`; memory report counts parsed files only (`rowBytes` 0) |
| 7 | `a8d8c7e` cache, `8b1f70c` submodule, `3791645` binary, `6ff54b2` indexer, `171a2b9` macros, integration | 986 → 1172 | initial load reads/writes the disk cache (second launch shows `cache`); macros persist in state; indexer, binary description, submodule range and streaming parser are merged and tested but not yet surfaced in the UI |
| 8 | `da9cf00` bulk, `06a93fc` outline, `fdcecd7` quickfix, `7fc4a47` commands, `be6e143` blame, integration | 1172 → 1328 | command mode takes args/history/sequences; quickfix on `ctrl+q`; blame on `B`; space selects a file and the palette acts on the selection; outline model is merged but not surfaced |
| 9 | `b004af7` tickets, `9556a0c` whitespace, `3ca3c73` commits, `88885fb` resolve, `aa8df40` history, integration | 1328 → 1555 | `g h` history overlay (agent-wired); `g d` follows an import; `g t` opens a ticket; `:ignore-whitespace` filters reindents; commit-by-commit and whitespace marks are merged but not surfaced; `g e` editor handoff not wired |
| 10 | `321395a` gitlab, `c9dc45d` safety, `6fb9378` package, `b23c41c` fuzz, `439684e` clipboard, integration | 1555 → 1739 | `mr` subcommand, `--diff-file`, OSC52 copy, load-time control stripping, prompt redaction, compiled binary, completions, man page, fuzz + snapshots |








### Wave-one findings and fixes

The adversarial verifier found five real defects the green tests missed:

| Finding | Fix |
|---|---|
| `sendPrompt` retried a transport failure, posting twice | no retry when delivery is unknown; the error says so |
| severity/category edits never repainted (stale row cache key) | `commentKey` includes both fields, with red-first tests |
| `--since` silently did nothing when the base was `origin/HEAD` | since always resolves its own base from `HEAD` |
| `--staged` appended untracked working-tree files | staged mode skips untracked |
| `--theme`, `--no-color` were ignored; `main()` leaked stack traces; `--json` printed the wrong base | palette applied on mount; `main()` prints one `gitreview:` line; `--json` uses the resolved base |

Still open: opencode discovery is cached for the process lifetime and SSE does not
reconnect (workstream 31/36 territory); `--exclude` on the CLI replaces config
excludes by design; two weak tests were strengthened.


## Wiring audit (after integration A and B)

Wired (44): loader, render cache, taxonomy, opencode send/list, CLI/config,
search, theme, syntax, budget, checklist, selection, export, state v2, counts,
side-by-side/wrap/mouse, GitHub PR, docs/CI, analytics, playlist, risk, notes,
operators, focus, comment ops, cache, macros, commands, bulk, quickfix, blame,
history, resolver `g d`, ignore-whitespace, tickets, GitLab MR, clipboard/stdin,
safety, fuzz/snapshots, packaging, binary/submodule metadata, moved lines,
outline, commit-by-commit, streaming reload.

Partial (5): custom keymap JSON (validated, dispatch still fixed), memory unload
plan (report only), `g e` editor handoff, whitespace marks (filter only),
large-diff fold (10k limit wired, fold not).

Library-only (1): background indexer (`src/worker/indexer.ts`). Its query path
duplicates `src/search.ts`, which already runs in 16 ms on 48k lines, so it was
not forced into the keystroke path.

## Definition of 100x## Definition of 100x

Not a claim about speed. A claim about surface area and effectiveness:

- 50 workstreams across effectiveness, scale, interaction, reading, integration,
  judgement, focus, infrastructure, navigation, context, safety and shipping.
- Every research-backed review rule is enforced by the tool, not by memory.
- Every new module has tests; every key has a visible path; every destructive
  action is undoable or confirmed.
- Startup and keystroke budgets are measured, not asserted.
