# 14 — Help, footer, palette

Status: done. Branch `wave3/help`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/ui/help-model.ts` | 157 | `HELP_GROUPS`, `EXTRA_ACTIONS`, `helpEntries`, `helpRows`, `filterHelp`, `prefixHelp`, `helpVisibleRows`, `helpWindow` |
| `src/ui/help.tsx` | 71 | `HelpOverlay`; re-exports the help model |
| `src/ui/footer-model.ts` | 50 | `FOOTER_CONTEXTS`, `footerHints`, `footerText` |
| `src/ui/footer.tsx` | 22 | `Footer`; re-exports the footer model |
| `src/ui/palette-model.ts` | 43 | `rankCommands`, `clampPaletteCursor`, `movePaletteCursor`, `paletteStart` |
| `src/ui/palette.tsx` | 54 | `PaletteOverlay`; re-exports the palette model |
| `test/palette.test.ts` | 197 | 22 tests covering help, footer, ranking and cursor bounds |

`helpEntries()` is 31 `KEYMAP` actions plus 16 extra rows (47 total). The 17
extra entries include `ctrl+y`, which already belongs to `scroll-up`; that row
merges by id, so `ctrl+y` appears once.

`HelpOverlay({ entries, width, height, query })` also accepts optional `cursor`
and `start`. It groups by `HELP_GROUPS`, searches label or key, and windows
`height - 4` rows (two borders, the search line, the hint line).

`Footer({ context, width, position })` derives hints from the single
`FOOTER_ACTIONS` table plus `helpEntries()`. It returns 3–6 hints at 120
columns, drops hints from the tail when the budget is tight, and reserves the
position readout's width.

`rankCommands(query, commands, limit = 20)` ranks `label + keys` through
`rankFiles`, keeps input order on an empty query, is deterministic, and caps.

## Divergences

- Pure logic lives in `help-model.ts`, `footer-model.ts`, `palette-model.ts`.
  `bun test` cannot import `.tsx`: the test runner ignores the `bunfig.toml`
  preload, so Bun resolves `@opentui/solid/jsx-runtime` to a `.d.ts` and fails
  with `Export named 'jsxDEV' not found`. The `.tsx` files re-export the models,
  so the brief's public API (`HELP_GROUPS`, `helpEntries()` from `help.tsx`) is
  unchanged. Tests import the model files.
- `ctrl+y` in the brief's extra list is already `scroll-up` in `KEYMAP`. The
  extra row merges keys by action id instead of duplicating the key.
- Five extras beyond the brief's list: `?` (`help`), `:` (`palette`), `return`
  (`confirm`), `escape` (`dismiss`), `ctrl+u` (`clear-input`). Footer hints in
  filter, search and overlay contexts need these verbs.
- `A` and `shift+tab` share the `cycle-category` entry. Both mean the same
  action in `app.tsx` (browse vs composer).
- Footer hint labels are the full `KEYMAP` labels, not shortened. At widths
  under roughly 60 columns fewer than three hints fit; the returned list never
  exceeds the budget.

## Test names

`bun test test/palette.test.ts` — 22 pass.

help:
- every keymap action appears exactly once in help
- every extra action appears in help with its key
- help covers the actions the footer and palette advertise
- groups are stable and ordered
- help search matches a label and a key
- help search is case-insensitive and trims
- an empty help query returns every entry and a miss returns none
- the help window keeps the cursor visible and clamps to the end
- prefix help lists only the matching continuations

footer:
- every context resolves three to six hints at 120 columns
- footer hints differ per context
- footer hints never exceed the width budget
- the position readout shares the width budget

palette ranking:
- an exact label ranks first
- a prefix beats a substring
- a substring or key still matches
- an empty query keeps the given order and caps the list
- a miss returns nothing
- ranking is deterministic and capped

palette cursor:
- clamps negative and overflowing cursors
- moves by a delta inside the bounds
- scrolls the window so the cursor stays visible

## Red outputs

First run, before any implementation:

```
error: Cannot find module '../src/ui/help' from '.../test/palette.test.ts'
 0 pass
 1 fail
 1 error
```

Second red after the first implementation, proving the `.tsx` import problem:

```
SyntaxError: Export named 'jsxDEV' not found in module
  '/Users/afifsohaili/Projects/gitreview/node_modules/@opentui/solid/jsx-runtime.d.ts'.
 0 pass
 1 fail
```

Third red, prefix popup test before `prefixHelp` existed:

```
SyntaxError: Export named 'prefixHelp' not found in module
  '.../src/ui/help-model.ts'.
 0 pass
 1 fail
```

## Mutation checks

- Removed `{ id: "budget", ... }` from `EXTRA_ACTIONS`: 3 help tests went red
  (`help covers the actions...`, both budget search tests).
- Made `footerHints` push past the budget: 2 footer tests went red
  (`never exceed the width budget`, `position readout shares the width budget`).
- Skipped the `budget` extra inside `helpEntries`: `every extra action appears
  in help with its key` went red.
- All mutations restored; suite green again.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | exit 0, no output |
| `bun test` | 359 pass, 0 fail, 2,496 assertions, 18 files (was 337; +22) |
| `bun run test/bench/bench.ts --check` | all ok: parse 3.36 ms / 40; row set 22.66 ms / 60; keystroke 0.00 ms / 4; fuzzy 0.38 ms / 12; tree 0.16 ms / 10 |

## App wiring (`src/app.tsx`, not edited)

1. `?` — add to `useKeyboard` before the prefix block: toggle
   `helpOpen`; while open, printable keys append to `helpQuery`, `j/k/up/down`
   move `helpCursor`, `escape` and `?` close. Render
   `<HelpOverlay entries={helpEntries()} width={dimensions().width} height={dimensions().height} query={helpQuery()} cursor={helpCursor()} />`.
2. `:` — toggle `paletteOpen`. Build commands once from the same table:
   `helpEntries().map((entry) => ({ id: entry.id, label: entry.label, keys: entry.keys.join(" ") }))`.
   `matches = rankCommands(paletteQuery(), commands, 40)`;
   `cursor = clampPaletteCursor(cursor, matches.length)`;
   `start = paletteStart(cursor, 10, matches.length)`. Enter dispatches by
   `match.id` through the existing action handlers.
3. Prefix popup — on `pending()` becoming `g`, `z`, `]`, `[`, `d`, render a
   small box from `prefixHelp(helpEntries(), pending())` (reuse `HelpOverlay`
   with those entries, or a new three-line box in `app.tsx`). No new component
   was added.
4. Footer — replace the static sentence at the current line 860 with
   `<Footer context={footerContext()} width={dimensions().width} position={positionLine()} />`.
   `positionLine()` is the existing readout
   (`cursor/total · queued · detached · sent`). Context precedence:
   palette → picker → checklist → comment → filter → search → browse.
5. Keys already dispatched in `app.tsx` but now documented: `F`, `H`, `t`,
   `n`, `N`, `a`, `A`, `tab`, `x`, `ctrl+x`. New dispatch still needed: `?`,
   `:`. `V` (range select) belongs to workstream 11 and is documented as the
   future key; do not wire it in this merge.
6. `Footer` advertises `?` and `:` in browse context and `return`/`escape` in
   overlays. Those keys must be wired before the footer ships, or the hints lie.

## Deliberately not done

- No edit to `src/app.tsx` or `src/ui/keymap.ts`.
- No rendered-frame or DOM tests: the repo has no Solid test renderer. The
  components are thin wrappers over the tested models; wiring is verified by
  typecheck and the import smoke test.
- No separate prefix-popup component; `prefixHelp` is the data seam.
- No mouse support, no palette command execution, no help history.
