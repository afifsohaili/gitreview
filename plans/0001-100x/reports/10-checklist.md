# 10 — Checklist

Status: done. Branch `wave2/checklist`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/review/checklist.ts` | 174 | Pure checklist model: default, parse, render, toggle, progress, file load, prompt |
| `src/ui/checklist.tsx` | 76 | `ChecklistPanel` overlay, presentational only |
| `test/checklist.test.ts` | 256 | 29 tests |
| `.gitreview/checklist.md` | 19 | The default checklist as an editable repo file |

`parseChecklist` returns `ChecklistItem[]`. Malformed-line reporting goes through
`options.onWarning`, so the round trip stays literally
`parseChecklist(renderChecklist(x))` deep-equals `x`.

Group names are lowercased on parse; `groupLabel` capitalises for display and
render. Headings are `## name`; `# title` and `###` headings are tolerated.

`readChecklistFile` returns `{ items, source: "file" | "default", warnings }`.
A missing file returns the default silently. Any other read error (directory,
permissions, unreadable) returns the default plus one warning. A malformed
checkbox line is skipped and reported; the rest of the file is kept.

## Divergences

- An existing but empty checklist file parses to zero items. It does not fall
  back to the default, so a user who clears the file gets no checklist. The
  brief only required the default for a missing file.
- `parseChecklist` takes `{ onWarning }` instead of returning a warnings object,
  to keep the literal round-trip equality from the brief.
- `checklistPrompt` puts the group inline (`- [ ] Security: …`) rather than
  repeating `##` headings; that keeps the prompt short.

## Test names

`bun test test/checklist.test.ts` — 29 pass.

parseChecklist:
- parses unchecked and checked items under their group heading
- reads CRLF, blank lines and prose without complaint
- skips a malformed checkbox and reports the line
- puts text before the first heading in the general group
- ignores an h1 title and empty headings
- normalises heading case and spacing
- returns no items for empty input

renderChecklist:
- round-trips through parse and render
- round-trips a mix of groups and states
- emits one heading per run of items
- renders an empty checklist as an empty string

toggleItem:
- flips one item and leaves the input untouched
- ignores an out-of-range index instead of throwing

checklistProgress:
- counts none done
- counts some done and rounds the percent
- counts all done
- gives an empty checklist zero progress

readChecklistFile:
- returns the default when the file is missing
- returns an editable copy of the default, not the constant
- falls back to the default with a warning when the file cannot be read
- keeps a file's good lines when one line is malformed
- reads the committed repo checklist as the default

checklistPrompt:
- lists only open items, with their group
- returns an empty prompt when every item is done
- is deterministic for repeated calls

the default checklist:
- holds 8 to 12 items across the five groups
- starts with every item unchecked
- gives every item a non-empty text

keymap:
- leaves x and ctrl+x free for the checklist

## Red first

Before `src/review/checklist.ts` existed:

```
$ bun test test/checklist.test.ts
bun test v1.3.14 (0d9b296a)

test/checklist.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/checklist' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w2-checklist/test/checklist.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [13.00ms]
```

## Mutation check

Changed `toggleItem` from `checked: !item.checked` to `checked: item.checked`,
ran the file, restored it.

```
(fail) toggleItem > flips one item and leaves the input untouched [0.44ms]
 28 pass
 1 fail
 57 expect() calls
```

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass, no output |
| `bun test` | 219 pass, 0 fail, 591 expect() calls, 12 files, 1.71 s |
| `bun run test/bench/bench.ts --check` | all ok |

Bench numbers:

| Benchmark | Median | Budget |
|---|---|---|
| parse 3.6 MB patch | 3.28 ms | 40 ms |
| rows: one file with 20 comments | 0.19 ms | 8 ms |
| row set: every file | 21.90 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.16 ms | 20 ms |
| commentIndex: 2,000 comments | 0.09 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.38 ms | 12 ms |
| tree: every file | 0.18 ms | 10 ms |

Baseline before this workstream: 190 tests. Now 219.

## Wiring the integrator must do

All of this is in `src/app.tsx`, which this workstream did not edit.

1. Imports:

```ts
import { CHECKLIST_PATH, checklistPrompt, readChecklistFile, toggleItem } from "./review/checklist"
import { ChecklistPanel } from "./ui/checklist"
```

2. State, after the other `createSignal` calls. `props.repo` is the repo root.

```ts
const loaded = readChecklistFile(path.join(props.repo, CHECKLIST_PATH))
const [checklist, setChecklist] = createSignal(loaded.items)
const [checklistOpen, setChecklistOpen] = createSignal(false)
const [checklistSelected, setChecklistSelected] = createSignal(0)
```

`loaded.warnings` should go to `setStatus` or `setError` at boot. `path` is
`node:path`; the module already imports it.

3. Keyboard, before the two-key prefix block (around line 463, after the
   `picker()` branch):

```ts
if (key.ctrl && name === "x") return setChecklistOpen((open) => !open)
if (checklistOpen()) {
  if (name === "escape") return setChecklistOpen(false)
  if (name === "j" || name === "down")
    return setChecklistSelected((at) => Math.min(checklist().length - 1, at + 1))
  if (name === "k" || name === "up")
    return setChecklistSelected((at) => Math.max(0, at - 1))
  if (name === "x") return setChecklist((items) => toggleItem(items, checklistSelected()))
  return
}
```

The `checklistOpen()` guard matters: `x` must not be a global action.

4. Render, next to the other overlays before `</box>`:

```ts
<Show when={checklistOpen()}>
  <ChecklistPanel items={checklist()} selected={checklistSelected()} width={dimensions().width} />
</Show>
```

5. Prompt inclusion in `send` (line 274). Keep `buildPrompt` untouched; append:

```ts
const checklistBlock = checklistPrompt(checklist())
const body = buildPrompt(list, { base: props.base, fileCount: files().length })
await sendPrompt(target.id, checklistBlock ? `${body}\n${checklistBlock}\n` : body)
```

Include it on send-one as well if a checklist item still applies to one comment;
the simplest choice is to include it on every send.

6. Keymap, `src/ui/keymap.ts`: add `"checklist-toggle"` and `"checklist-panel"`
   to `ActionId` and two entries with keys `["x"]` and `["ctrl+x"]`. Neither key
   is used today; a test asserts that.

7. `.gitreview/checklist.md` is committed. Toggling is in memory only. Writing
   `renderChecklist` back on quit would make ticks survive a restart; the brief
   did not ask for it, so it is not shipped.

## Deliberately not done

- No `app.tsx` edits and no keymap edits; both are listed above.
- No persistence of tick state; the repo file is the only editable source.
- No scroll offset in `ChecklistPanel`; the panel height caps at 24 rows and the
  default is 10 items.
- No rendering test for the Solid component; the repo has no JSX test setup.
