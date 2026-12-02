# 0001 — gitreview 100x

Status: awaiting approval
Owner: integration session
Date: 2026-12-02

## What the product is

A terminal reviewer for a branch diff: parse `git diff`, show a tree of changed
paths, read one file at a time, queue line comments, send them to an opencode
session.

2,552 lines. 59 tests. Bun + OpenTUI + Solid. Single god-file: `src/app.tsx` (958 lines).

## Baseline measured

| Thing | Now | Target |
|---|---|---|
| `parsePatch` on 3.6 MB / 48k lines | 7.4 ms | keep < 15 ms |
| Startup on 191-file diff | one `git diff` + up to 300 sequential `git diff --no-index` spawns | one batched load, < 300 ms |
| Keystroke re-render | rebuilds rows, tree, sorts and fuzzy arrays every key | p99 < 8 ms on 3.6 MB |
| Tests | 59 | 250+ |
| Review-workflow features | 6 keys | 20 capability workstreams |

## Research that drives the plan

1. **Review effectiveness** (Cisco/SmartBear, PSP study): defect detection collapses
   above 200–400 LOC per review and above 60–90 minutes. Nothing in gitreview
   measures either. This is the biggest untouched product axis.
2. **TUI conventions** (`monospace-design-tui`, `tui-design`): footer hints, `?` help,
   which-key for prefixes, quit ladder (`Esc` never quits), search vs filter are
   different interactions, visual mode for ranges, keep selection stable on refresh.
3. **TUI performance**: virtualize rows, cache derived rows, never build O(all) work per
   keystroke, batch child-process work. Real-world wins in the 20–100x range.
4. **opencode 2.4.3 live API** (verified on port 15001): `parentID=null` is the
   documented roots filter; prompt body is `{ text, delivery, id? }`; a stable `id`
   makes retries idempotent; `/api/session/active`, `/api/event`,
   `/api/experimental/session/:id/wait` exist. Current client uses `roots=true`,
   has no idempotency, no live status.

## Constraints

- Global contract: no unrequested code comments; TDD; conventional commits; typecheck after TS changes.
- Repo policy is NEVER COMMIT. Feature work needs commits on throwaway branches to merge. Approval required.
- `src/app.tsx` is a collision hotspot. Phase 0 splits it before any parallel work.

## Phase 0 — make the codebase parallel-ready (integrator, me)

1. `src/ui/theme.ts` — colors, tokens, `NO_COLOR` detection.
2. `src/ui/components.tsx` — pure presentational rows (tree, hunk, line, comment).
3. `src/ui/overlays.tsx` — go-to-file, filter, composer, session picker, help slot.
4. `src/ui/keys.ts` — pure `resolveKey(key, ctx) => Action | null`; no JSX; unit-tested.
5. `src/review/model.ts` — rows/index builder, line lookup, comment index. Pure, tested.
6. `src/app.tsx` shrinks to state + effects + dispatch (~300 lines).
7. Add `test/bench/` harness printing parse, load, and key-dispatch timings.
8. Commit: `refactor(ui): split the god component into theme, view, overlays, keys and model`.

Acceptance: 59 tests still pass, typecheck clean, no behaviour change.

## Twenty workstreams

Each subagent gets one worktree, exclusive file ownership, its own tests, and a
branch. Two waves: merge wave 1, rebase wave 2 on it, merge wave 2.

### Wave 1 — foundations and independent surfaces

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 1 | Review budget, timer, progress | `src/review/budget.ts`, `src/ui/budget.tsx` | LOC, elapsed, per-file LOC, 60/90-min warning, next-chunk action; tested |
| 2 | Repo checklist | `src/review/checklist.ts`, `src/ui/checklist.tsx` | reads `.gitreview/checklist.md`, toggles, included in prompt; tested |
| 3 | Comment severity + category | `src/comments.ts`, `src/ui/comment-badge.tsx` | 5 severities, 6 categories, cycle keys, grouped prompt; tested |
| 6 | Git loader v2 | `src/git.ts`, `test/git.test.ts` | parallel untracked, `--staged`, `<a>..<b>`, `--since`, dedupe, 1 spawn for tracked; tested |
| 7 | Render performance | `src/review/model.ts`, `src/app.tsx` (rows only) | precomputed runs, O(1) comment index, stable memo keys, p99 keystroke budget; bench test |
| 8 | Search v2 + fuzzy index | `src/fuzzy.ts`, `src/search.ts` | content search `/` + `n`/`N`, smart-case, basename weighting, incremental index; tested |
| 12 | Theme + accessibility | `src/ui/theme.ts`, `src/ui/theme-builtin.ts` | dark/light, `NO_COLOR`, 16-colour, colourblind-safe, ASCII glyph fallback; tested |
| 13 | Syntax highlighting | `src/syntax.ts`, `src/ui/line-runs.ts` | tree-sitter/`SyntaxStyle` per language, graceful fallback, toggle; tested |
| 16 | opencode client v2 | `src/opencode.ts`, `test/opencode.test.ts` | `parentID=null`, idempotent `id`, active status, wait, typed errors, retries; tested |
| 19 | CLI + config | `src/cli.ts`, `src/config.ts`, `bin/gitreview.ts` | `--json`, `--stat`, `--version`, config file, `--help` from one source; tested |

### Wave 2 — workflow depth and reading experience

| # | Workstream | Owns | Acceptance |
|---|---|---|---|
| 4 | Range comments + suggestions | `src/review/selection.ts`, `src/ui/selection.tsx` | `V` range, multi-line comment, suggested replacement block; tested |
| 5 | Export and clipboard | `src/export.ts` | markdown, JSON, GitHub body, `y` copy, `--export`; tested |
| 9 | Large-diff mode | `src/diff.ts`, `src/patch.ts` | lazy hunks, fold unchanged, per-file summary, 10k-file guard; tested |
| 10 | Help, footer, which-key, palette | `src/ui/help.tsx`, `src/ui/footer.tsx`, `src/ui/palette.tsx` | `?` help, contextual footer, prefix continuation popup, `:` palette; tested |
| 11 | Remappable keymap + counts | `src/ui/keys.ts`, `src/config.ts` | user keymap JSON, counts (`5j`), marks, Esc quit ladder; tested |
| 14 | Side-by-side, wrap, mouse | `src/ui/view.tsx`, `src/ui/mouse.ts` | side-by-side toggle, wrap, whitespace, click/scroll/drag; tested |
| 15 | Better diffs | `src/highlight.ts`, `src/patch.ts` | char-level intra-line diff, moved-line detection, function context in hunk header; tested |
| 17 | GitHub PR mode | `src/github.ts` | `gitreview pr <n>` via `gh`, submit review with comments, approve/request-changes; tested with fake `gh` |
| 18 | State v2 | `src/state.ts` | atomic writes, schema migration, multiple sessions, undo/redo, `--resume`; tested |
| 20 | Docs, CI, benchmarks | `README.md`, `.github/workflows/`, `test/bench/` | generated key table, benchmark harness, CI on push, coverage gate |

## Merge protocol

1. Agent works only in `/…/gitreview/.worktrees/<id>`; commits one conventional commit.
2. Agent runs `bun test` and `bun run typecheck` in its worktree; reports both.
3. Integrator merges sequentially, resolving conflicts in favour of both features.
4. After each merge: full suite + typecheck. On red, revert that merge and send the agent a fix brief.
5. Plan doc updated with commit SHAs and divergences.

## Definition of 100x

Not a claim about speed. A claim about surface area and effectiveness:

- 5 pillars that did not exist: review effectiveness, scale, interaction, reading, integration.
- Every research-backed review rule is enforced by the tool, not by memory.
- Every new module has tests; every key has a visible path; every action is undoable or confirmed.
- Startup and keystroke budgets are measured in a bench harness, not asserted.
