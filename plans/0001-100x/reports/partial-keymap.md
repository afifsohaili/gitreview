# Partial — custom keymap dispatch

Branch: `partials/keymap`
Status: done. Closes the "custom keymap JSON (validated, dispatch still fixed)"
partial from the wiring audit. No new features.

## What shipped

| File | Change |
|---|---|
| `src/ui/keys.ts` | `bindingTable`, `actionForKey`, `prefixStarts`, `countDigit`, `BindingTable`; one shared key normaliser |
| `src/config.ts` | untouched; `keymap` and `counts` were already resolved |
| `src/main.tsx` | passes `keymap: config.keymap` and `counts: config.counts` to `App` |
| `src/app.tsx` | `AppProps` gains `keymap?` and `counts?`; one table built at mount; `runAction(id)` covers every `ActionId`; keys resolve through the table before the default ifs; counts gate the digit capture and `takeCount()` |
| `test/keys.test.ts` | 4 new describes, 28 new tests |
| `scripts/smoke-herdr.sh` | a second pane under `GITREVIEW_CONFIG` with `{ "keymap": { "move-down": ["n"] } }`; pressing `n` moves the cursor |

The default ifs stay. A key resolved by the table runs its action and returns;
every other key falls through to the existing hand-written handling. Multi-key
prefixes `gg`, `dd`, `zo`/`zc`/`za`, `]f`/`[f`, `m{a-z}` and `'{a-z}` still work.

## Red first

Before `src/ui/keys.ts` had the new exports:

```
test/keys.test.ts:
# Unhandled error between tests
SyntaxError: Export named 'prefixStarts' not found in module '.../src/ui/keys.ts'.
 0 pass
 1 fail
 1 error
```

## Tests added

### bindingTable
- maps every key in the keymap to its action
- keeps multi-key sequences whole and records their starts
- normalises modifier aliases to their canonical token
- does not crash when a key appears twice, and names one owner
- tolerates an action with no keys

### actionForKey
- resolves a remapped key to the new action
- resolves aliases from the keyboard and from config (`return`→`enter`, `pgdn`→`pagedown`, `control+p`→`ctrl+p`, `ctrL+J`→`ctrl+j`)
- falls back to the default table for an uncovered key
- returns null for a key nobody bound
- lets a single key win once its action stops being a prefix
- keeps a prefix start ahead of a custom single-key binding

### countDigit
- reads 1-9 as a count when counts are on
- ignores 0, modifiers, named keys and anything when counts are off

### config keymap
Existing block unchanged; it already asserts `counts: false` and a remapped
`move-down` survive `loadConfig` and `resolveConfig`.

## Mutation checks

| Mutation | Test that went red |
|---|---|
| `actionForKey` reads `keyToken` without `normaliseKey` | `actionForKey > resolves aliases from the keyboard and from config` — `Expected: "comment", Received: null` |
| `countDigit` ignores `enabled` | `countDigit > ignores 0, modifiers, named keys and anything when counts are off` — `Expected: null, Received: 5` |

Both restored; the suite returned to green.

## Gates

`bun run typecheck` — clean.

`bun test` — 1772 pass, 0 fail, 7714 expect, 60 files (was 1739).

`bun run test/bench/bench.ts --check`:

| benchmark | median | budget |
|---|---|---|
| parse 3.6 MB patch | 3.62 ms | 40 ms ok |
| rows: one file with 20 comments | 0.45 ms | 8 ms ok |
| row set: every file | 46.17 ms | 60 ms ok |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms ok |
| rows: every file with 2 comments | 0.07 ms | 80 ms ok |
| maxLineWidth: every file | 0.16 ms | 20 ms ok |
| commentIndex: 2,000 comments | 0.09 ms | 5 ms ok |
| fuzzy: 1,000 paths, 3 chars | 0.47 ms | 12 ms ok |
| tree: every file | 0.19 ms | 10 ms ok |

No budget raised.

`./scripts/smoke-herdr.sh` — passed, including the new step:

```
ok: the keymap pane paints
ok: a custom keymap moves down on n
ok: q quits to the shell
smoke passed
```

The existing 60-odd steps (counts, macros, marks, prefixes, overlays, commit
view, export) ran unchanged and green.

## Divergences

1. **A remap re-enables the old key through `defaults`.** `actionForKey` checks
   the effective table first, then the default table, as the brief specifies.
   `{ "move-down": ["n"] }` therefore leaves `j` working through the default
   fallback, and the kept `if (name === "j")` would have run it anyway. Workstream
   16's report says remap replaces; this partial does not remove the old key.
   Removing it needs per-action "touched" tracking, which is outside this brief.
2. **A custom single key that is still a prefix start never fires.** Binding
   `g` while `gg` still exists leaves `g` waiting for the second key, per
   "a custom single-key binding wins over a prefix only if it is not a prefix
   start". Rebinding `top` away removes `gg` and frees `g`.
3. **`prefixStarts` derives only from the effective table.** It does not treat
   the hardcoded `m` and `'` prefixes as table entries. Those keep working
   because no keymap action owns them and the default ifs still set the pending
   key; binding `m` to an action would shadow the mark prefix.
4. **Empty key lists cannot reach the app through config.** `loadKeymap` still
   rejects `[]` (an existing test asserts it). `bindingTable` tolerates an empty
   list in case a caller passes a keymap directly, which is what "must not crash"
   needs here.
5. **`counts: false` also forces `takeCount()` to 1.** Digits no longer start a
   count and any leftover count is cleared; `0` falls through to `scroll-start`.
6. **Aliases live in `keys.ts`, not a new table.** `normaliseKey` mirrors the
   loader's canonical form, so `return`/`enter`, `esc`/`escape`, `pgdn`/`pagedown`
   and modifier spellings resolve the same way on both sides.

## Not verified

- No manual key-by-key run of every remapped action beyond the keymap smoke.
- The smoke's keymap pane uses a temporary config path; it does not test a
  user-level `~/.config/gitreview/config.json`.
