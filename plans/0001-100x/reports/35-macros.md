# 35 — Macros

Status: done. Branch `wave7/macros`. All gates green, smoke green.

## What shipped

- `src/ui/macros.ts` (231 lines): `Macro`, `MacroBook`, `startRecording`,
  `recordKey`, `stopRecording`, `playKeys`, `canPlay`, `describeMacro`,
  `parseMacros`, `serializeMacros`, `keyToken`, `keyEvent`, `MacroError`.
- `test/macros.test.ts` (207 lines, 27 tests).
- `src/app.tsx`: `Q` then `a-z` records, `Q` again stops, `@` then `a-z` replays.
  Recording captures the resolved key token the dispatcher sees. Replay feeds
  synthetic strokes through the same `onKey` handler under an active-macro stack,
  so `@a` inside `@a` is refused before it runs. Status: `recording @a`,
  `recorded @a (2 keys: j j)`, `played @a (2 keys)`. The footer carries a
  `recording @a` marker while recording.
- `scripts/smoke-herdr.sh`: records `j j`, replays it, and checks the cursor
  moved two rows and the status line reported both counts.

## Divergences and limits

1. Macros last for the session only. `Persisted` in `src/state.ts` has no
   `macros` field and `src/state.ts` is outside this brief's file set.
   `parseMacros` / `serializeMacros` are ready for it.
   Integrator: add `macros?: string` to `Persisted`, copy it in `migrate`, pass
   it into `AppProps`, seed `createSignal<MacroBook>(parseMacros(...))`, and add
   `macros: serializeMacros(macros())` to `persist()`.
2. Stop is a second `Q`, not `qq`, as briefed. `q` still quits.
3. Recording captures every resolved key name, including keys typed while an
   overlay is open. Replay starts in browse mode, so a macro recorded inside the
   composer can do something different on replay. Named, not papered over.
4. An empty recording is stored and described as `@a (empty)`, but `canPlay`
   returns false, so `@a` reports `macro @a is not recorded`. Vim stores the
   empty register; this app does not replay it.
5. Self-replay is refused with `MacroError`. Indirect cycles (`@a` plays `@b`
   plays `@a`) are refused by the active-macro stack. A 500-key cap bounds a
   macro that fans out to different keys.
6. `parseMacros` caps a stored macro at 500 keys, so a hand-edited state file
   cannot smuggle in an unbounded replay.
7. Terminal shape, measured with `parseKeypress` from `@opentui/core`:
   `@` arrives as `{ name: "@", sequence: "@" }`, not `name: "at"`. `Q` arrives
   as `{ name: "q", sequence: "Q", shift: true }`. The app handles both the `at`
   name and the `@` sequence.

## Test names

Recording: stores the keys typed after the recording starts; records digits
instead of treating them as counts; ignores the stop key and empty keys; does not
mutate the book it was given; replaces an earlier macro under the same key and
keeps the rest; stores an empty recording as an empty macro; refuses a key that
is not one letter a-z.

Playback: returns the recorded keys in order; refuses a macro that replays
itself; refuses a macro that is already on the play stack; allows a macro that
replays a different key; caps a runaway macro at the default limit; honours an
explicit cap and floors junk; returns nothing for an empty macro; says whether a
key can be played; describes a macro for the status line.

Serialization: round-trips a book of macros; skips junk keys and junk entries on
write; reads a bare book, a wrapped book and a versioned book; reads the array
shorthand; returns an empty book for every kind of junk; drops non-string keys
and empty strings; caps a huge stored macro.

Key tokens: records the resolved name of a dispatched key; rebuilds a key event
that the app dispatches.

Keymap conflicts: leaves Q and @ free for macro recording and replay; can play a
macro recorded under a plain letter.

## Red output

First run, before `src/ui/macros.ts` existed:

```
test/macros.test.ts:
# Unhandled error between tests
error: Cannot find module '../src/ui/macros' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w7-macros/test/macros.test.ts'
 0 pass
 1 fail
 1 error
```

First implementation run caught two real token bugs:

```
error: expect(received).toBe(expected)
- "return"
+ "\r"
(fail) key tokens > records the resolved name of a dispatched key

error: expect(received).toEqual(expected)
    "name": "o",
-   "sequence": "",
+   "sequence": "o",
(fail) key tokens > rebuilds a key event that the app dispatches
 25 pass
 2 fail
```

Mutation check: changed `if (replaysSelf(macro, key))` to
`if (false && replaysSelf(macro, key))`.

```
error: expect(received).toThrow(expected)
(fail) playback > refuses a macro that replays itself
 26 pass
 1 fail
```

Restored, suite green again.

## Gates

- `bun run typecheck`: clean, no output after `$ tsc --noEmit`.
- `bun test`: 1013 pass, 0 fail, 4848 expect() calls, 37 files, 4.48 s.
  Baseline was 986; this wave adds 27.
- `bun run test/bench/bench.ts --check`: every line `ok`.
  parse 3.59 ms / 40; rows one file 0.19 / 8; row set 22.19 / 60; keystroke
  0.00 / 4; rows + 2 comments 0.07 / 80; maxLineWidth 0.16 / 20; commentIndex
  0.08 / 5; fuzzy 0.42 / 12; tree 0.16 / 10.
- `HERDR_ENV=1 ./scripts/smoke-herdr.sh`: `smoke passed`. Macro lines:
  `ok: Q a starts recording macro a`, `ok: Q stops recording and reports the
  key count`, `ok: replaying @a reports its key count`, `ok: @a replays j j`.

## Wiring the integrator must do

1. Persist macros through `Persisted` (field, migration, app prop, `persist()`).
2. Nothing else. `src/app.tsx` dispatch is wired; no other key moved.
