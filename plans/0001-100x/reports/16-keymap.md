# 16 — Remappable keymap + counts

Branch: `wave4/keymap`
Status: done, gates green, not wired into `src/app.tsx` (wave-4 app owner is 17).

## What shipped

| File | Lines | Change |
|---|---|---|
| `src/ui/keys.ts` | 323 (new) | `Keymap`, `loadKeymap`, `parseKeymapFile`, `resolveSequence`, `applyCount`, `COUNTED_ACTIONS`, `escapeAction`, `formatKey`, `KeymapError` |
| `test/keys.test.ts` | 391 (new) | 40 tests across 7 describes |
| `src/config.ts` | +46 | `keymap?` / `counts?` on `ConfigFile`, `keymap` / `counts` on `ResolvedConfig`, `requireKeymap`, `resolveKeymap` |
| `test/cli.test.ts` | ±16 | two existing config tests updated (see Divergences 1–2) |

No comments added. No `any`. `src/ui/keymap.ts` untouched.

## Red first

Step 1 — module missing:

```
test/keys.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/ui/keys' from '.../test/keys.test.ts'
 0 pass
 1 fail
 1 error
```

Step 2 — keys module present, config not yet changed (`bun test test/keys.test.ts`):

```
(fail) config keymap > defaults counts to true and the keymap to KEYMAP
  expect(received).toBe(expected)
  Expected: true
  Received: undefined
(fail) config keymap > lets the file keymap win over the default for one action
  Received: [
    'config .../config.json: unknown key "keymap" was ignored; update gitreview or remove it',
    'config .../config.json: unknown key "counts" was ignored; update gitreview or remove it',
  ]
(fail) config keymap > warns about an unknown action with the file path
  Expected to contain: "jump"
  Received: 'config ...: unknown key "keymap" was ignored; ...'
(fail) config keymap > rejects a duplicate key with both actions and the file path
  Expected to contain: ".../config.json"
  Received: ""
(fail) config keymap > rejects a keymap that is not an object of lists
  Received function did not throw
(fail) config keymap > rejects counts that are not a boolean
  Received function did not throw
 33 pass
 7 fail
```

Green: `40 pass, 0 fail, 163 expect()` for `test/keys.test.ts`; full suite `508 pass, 0 fail`.

## Test names

### defaultKeymap
- covers every action in KEYMAP with its declared keys
- hands out copies, so a caller cannot mutate the next result

### loadKeymap
- remaps one action and keeps every other default
- reads the base keymap instead of KEYMAP when one is passed
- names both actions when one key is bound twice
- names both actions when two remapped actions share a new key
- rejects a duplicate inside one action
- warns about an unknown action and ignores it
- rejects empty and blank key strings
- rejects a key with whitespace inside
- rejects an action with no keys
- rejects a value that is not a list of strings
- rejects a root that is not an object
- canonicalises case so a remap cannot sneak a duplicate in

### parseKeymapFile
- reads a valid file and surfaces unknown actions as warnings
- returns the default keymap and an error for malformed JSON
- returns the default keymap and an error for a missing file
- never throws on a duplicate binding

### resolveSequence
- resolves a single key with no count
- multiplies 1j, 2j and 10j
- treats a bare 0 as scroll-start, not a count
- holds a prefix and finishes the sequence
- applies a count typed before a prefix to the final action
- still resolves gg without a count
- clears a pending prefix on an unknown key and consumes nothing
- clears a pending count on an unknown key

### applyCount
- multiplies a base step by 1, 2 and 10
- never returns a zero or negative step
- counts only the three move actions

### escapeAction
- walks the ladder in the documented order
- returns none when nothing is open and never quits
- closes one layer per press

### formatKey
- formats every key in the help table (26 rows: ctrl+p, CTLR+P case, shift+tab, space, `" "`, arrows, pgdn/pgup, esc, enter/return, bksp, tab, G, gg, 0, /, ctrl+c, meta+enter, F13)
- leaves an empty key empty

### config keymap
- defaults counts to true and the keymap to KEYMAP
- lets the file keymap win over the default for one action
- warns about an unknown action with the file path
- rejects a duplicate key with both actions and the file path
- rejects a keymap that is not an object of lists
- rejects counts that are not a boolean

## Gates

`bun run typecheck` — clean.

`bun test` — 508 pass, 0 fail, 2930 expect, 23 files.

`bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.32 ms | 40 ms ok |
| rows: one file with 20 comments | 0.20 ms | 8 ms ok |
| row set: every file | 21.67 ms | 60 ms ok |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms ok |
| rows: every file with 2 comments | 0.07 ms | 80 ms ok |
| maxLineWidth: every file | 0.16 ms | 20 ms ok |
| commentIndex: 2,000 comments | 0.09 ms | 5 ms ok |
| fuzzy: 1,000 paths, 3 chars | 0.39 ms | 12 ms ok |
| tree: every file | 0.15 ms | 10 ms ok |

No budget raised.

## Mutation checks

| Mutation | Tests that went red |
|---|---|
| `count: typed > 0 ? typed : 1` → `count: 1` in `resolveSequence` | `multiplies 1j, 2j and 10j`; `applies a count typed before a prefix to the final action` |
| swapped `searching` / `overlay` rungs in `escapeAction` | `walks the ladder in the documented order`; `closes one layer per press` |
| removed the `detectDuplicates(keymap)` call | 5 duplicate tests: `names both actions when one key is bound twice`, `names both actions when two remapped actions share a new key`, `canonicalises case ...`, `never throws on a duplicate binding`, `rejects a duplicate key with both actions and the file path` |

Each mutation was restored; suite returned to 508 pass.

## Divergences

1. **Edited `test/cli.test.ts`** (not in my file list). `keymap` is now a known config key, so the old test that used `keymap` as its example of an unknown key asserted the opposite of the new contract. Changed its fixture to `{ zoom: true, context: 4 }`; assertions unchanged.
2. **`ResolvedConfig` exact-equality test** in `test/cli.test.ts` now compares against `DEFAULT_CONFIG` instead of a literal. Same intent, no assertion lost.
3. **`applyCount(base, count)`** takes a step size and a count, not an action id. Which actions multiply lives in `COUNTED_ACTIONS`. App wiring is `applyCount(base, COUNTED_ACTIONS.has(action) ? count : 1)`.
4. **`resolveSequence` returns `count: 0`** for a pending or unknown result (no count typed yet), and ≥1 for a resolved action. The app stores the number back. Counts are vim digits: `1`→1, `10`→10, bare `0`→`scroll-start`.
5. **Remap replaces, it does not append.** `{ "move-down": ["n"] }` leaves `j` and `down` unbound. A user who wants both writes both.
6. **`escapeAction` has no `close-composer` rung.** The five-rung union is fixed by the brief, so the comment composer is reported as `overlay` in the wiring below.
7. **`parseKeymapFile` returns `{ path, keymap, warnings, error }`** and never throws. It is not wired to a config key: the brief only asked for inline `keymap` JSON. A future `keymapFile` setting can call it.
8. **`top` ignores counts.** `2gg` carries count 2 to `top`, but `top` is not a counted action, so the app moves to the first row. Vim would treat `2gg` as line 2; that needs absolute line numbers, not a multiplier.
9. **`formatKey` shortens** `escape`→`esc`, `pagedown`→`pgdn`, `backspace`→`bksp`, arrows to `↓↑←→`. `CTRL+P` formats as `ctrl+p`. Aliases are `+`-separated (`ctrl+p`, `shift+tab`); `C-p` is a single key name, not an alias.

## Integrator wiring — exact

### `src/main.tsx`

```ts
const props = {
  // ...existing
  noColor: !config.color || process.env.NO_COLOR !== undefined,
  theme: config.theme,
  keymap: config.keymap,
  counts: config.counts,
}
```

`loadConfig` already prints `loaded.warnings`, so unknown-action warnings reach stderr without new code.

### `src/app.tsx` props

```ts
type Props = {
  // ...existing
  keymap?: Keymap
  counts?: boolean
}
```

with `import { COUNTED_ACTIONS, applyCount, escapeAction, formatKey, resolveSequence, defaultKeymap, type Keymap } from "./ui/keys"`.

### `src/app.tsx` state

Next to `const [pending, setPending] = createSignal("")`:

```ts
const [count, setCount] = createSignal(0)
const keys = () => props.keymap ?? defaultKeymap()
const countEnabled = () => props.counts !== false
```

### `src/app.tsx` key id

The app sees `key.name` / `key.ctrl`, the keymap stores `"ctrl+j"`, `"J"`, `"space"`, `"enter"`, `"shift+tab"`. Build the id once per keystroke:

```ts
const keyId = (): string => {
  if (upper && name.length === 1) return name.toUpperCase()
  if (key.shift && name === "tab") return "shift+tab"
  if (key.ctrl && name) return `ctrl+${name}`
  if (key.meta && name) return `meta+${name}`
  if (name === "space") return "space"
  if (name === "return") return "enter"
  return name
}
```

### `src/app.tsx` escape ladder

Place this immediately after `upper` is computed, before the `helpOpen()` branch. It replaces the per-branch escape blocks. `esc` never quits.

```ts
if (name === "escape") {
  const action = escapeAction({
    searching: searching(),
    overlay: helpOpen() || paletteOpen() || goTo() || picker() || checklistOpen() || composer() !== null,
    filtering: filtering() || pathFilter() !== "",
    selecting: selecting() !== null,
    panel: showBudget(),
  })
  if (action === "cancel-search") return (setSearching(false), setSearchDraft(""), setStatus("search cancelled"))
  if (action === "close-overlay") {
    setHelpOpen(false)
    setHelpQuery("")
    setPaletteOpen(false)
    setPaletteQuery("")
    setGoTo(false)
    setGoQuery("")
    setPicker(false)
    setChecklistOpen(false)
    setComposer(null)
    setSuggestionMode(false)
    return
  }
  if (action === "clear-filter") {
    setFiltering(false)
    setFilterDraft("")
    setPathFilter("")
    ensureSelection()
    persist()
    return setStatus("filter cleared")
  }
  if (action === "cancel-selection") return cancelSelection()
  if (action === "close-panel") return setShowBudget(false)
  setPending("")
  setCount(0)
  if (composer()) return // composer is an overlay above; reached only if it was not listed
  return
}
```

Delete these now-dead blocks: the `name === "escape"` arms inside `helpOpen()`, `paletteOpen()`, `goTo()`, `searching()`, `filtering()`, `composer()`, `picker()`, `selecting()`, `checklistOpen()`, and the standalone `if (name === "escape")` at the old line 851.

### `src/app.tsx` dispatch

After the prompt/overlay branches, after `if (key.ctrl && name === "c") return quit()`, and after the hand-written extras that are not in `KEYMAP` (`?`, `:`, `ctrl+x`, `F`, `n`/`N`, `H`, `t`, `x`, `V`), replace the old prefix block (old lines 859–882) and the old final `if` chain (old lines 884–996) with:

```ts
const sequence = resolveSequence(keys(), { key: keyId(), pending: pending(), count: count() })
setPending(sequence.pending)
setCount(sequence.action ? 0 : sequence.count)
if (sequence.action === null || !sequence.consumed) return

const step = (base: number) => (countEnabled() && COUNTED_ACTIONS.has(sequence.action!) ? applyCount(base, sequence.count) : base)

switch (sequence.action) {
  case "move-down": return move(step(1))
  case "move-up": return move(-1)
  case "move-file-down": return moveFile(step(1))
  case "move-file-up": return moveFile(-1)
  case "half-page-down": return move(half())
  case "half-page-up": return move(-half())
  case "page-down": return move(step(view()))
  case "page-up": return move(-view())
  case "scroll-down": return setTop((value) => Math.min(Math.max(0, rows().length - view()), value + 1))
  case "scroll-up": return setTop((value) => Math.max(0, value - 1))
  case "top": return move(-rows().length)
  case "bottom": return move(rows().length)
  case "scroll-left": return scrollLeft(-4)
  case "scroll-right": return scrollLeft(4)
  case "scroll-start": return scrollLeft(-Infinity)
  case "go-to-file": return (setGoTo(true), setGoQuery(""), setGoCursor(0), undefined)
  case "filter": return (setFiltering(true), setFilterDraft(pathFilter()), undefined)
  case "comment": return openComposer()
  case "delete-comment": return deleteComment()
  case "send-all": return void send()
  case "send-one": {
    const target = currentComment()
    if (!target) return setStatus("cursor is not on a comment")
    return void send(target)
  }
  case "pick-session": return void openPicker()
  case "reviewed": return toggleReviewed() // the current `r` body, extracted
  case "reload": return void reload("reloaded")
  case "hide-reviewed": return toggleHideReviewed() // the current `v` body, extracted
  case "toggle-noise": return toggleNoise() // the current `f` body, extracted
  case "watch": return toggleWatch()
  case "fold-open": return foldDir("open")
  case "fold-close": return foldDir("close")
  case "fold-toggle": return foldDir("toggle")
  case "quit": return quit()
}
```

`deleteComment`, `foldDir`, `openComposer`, `send`, `scrollLeft`, `toggleWatch`, `cancelSelection`, `move`, `moveFile`, `half`, `view`, `rows` already exist. `reviewed`, `hide-reviewed` and `toggle-noise` need their current bodies lifted into the three named functions; the old `upper` distinction on `r` (`R` reload) is now two separate keymap entries and disappears from the action body.

### `src/ui/help.tsx` (workstream 14 owner)

Feed user keys and the formatter into the table:

```tsx
<For each={helpEntries().map((entry) => ({ ...entry, keys: entry.keys.map(formatKey) }))}>
```

and render the resolved keymap, not `KEYMAP`: `helpEntries` in `src/ui/help-model.ts` iterates `KEYMAP` directly, so pass `props.keymap` down and read `entry.action` keys from it.

## Not done

- `src/app.tsx` untouched (owned by workstream 17 this wave).
- No `keymapFile` config key and no leader key.
- Counts are not applied to `half-page-*`, `move-up` or `scroll-*`; the brief names three actions.
- `formatKey` is tested but not yet called by `src/ui/help.tsx`.
