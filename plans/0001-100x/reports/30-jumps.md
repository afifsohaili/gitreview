# 30 — marks + jumplist

Status: done, gates green, not wired into `src/app.tsx` (integrator's step).
Branch: `wave6/jumps`
Files: `src/ui/jumps.ts` (new, 159 lines), `test/jumps.test.ts` (new, 33 tests).

## What shipped

`src/ui/jumps.ts`, pure, no JSX, no `any`:

- `Mark = { path, line, side }`, `Marks = Record<string, Mark>`, keys `a-z` only.
- `setMark(marks, key, mark)` → `{ ok: true, marks }` or `{ ok: false, error }`.
  `getMark(marks, key)` → `{ ok: true, mark: Mark | null }` or the same failure.
  `clearMark(marks, key)` → `{ ok: true, marks }` or the failure.
  `listMarks(marks)` → `{ key, mark }[]` sorted by key (no failure: takes no key).
  `isMarkKey(key)` for prefix dispatch.
- `JumpList = { entries: Mark[], index: number }` with `push(list, mark, { dedupe, limit })`,
  `back`, `forward`, `canBack`, `canForward`, `jumpTarget`.
  `push` truncates the forward tail, trims the oldest entries past `limit`
  (default `DEFAULT_JUMP_LIMIT = 100`, clamped to >= 1), and clones the mark.
- `serializeMarks(marks)` writes `{ "version": 1, "marks": { ... } }`.
  `parseMarks(json)` tolerates junk, validates keys and each mark, returns `{}`
  on anything unusable. Also reads a bare `{ "a": {...} }` map.
- `describeMark(mark)` → `path:line`, or `path:line (old)` for an old-side mark.

Every function returns a new object; the input is never mutated. Caller marks are
cloned in and cloned out, so editing a mark after `setMark` or reading one from
`jumpTarget` cannot corrupt stored state.

## Divergences

- `dedupe` is off by default. The brief gave a default only for `limit`, and a
  repeat visit is still a visit. The app should pass `{ dedupe: true }` when it
  records a jump, or a run of identical marks will fill the list.
- A missing key is `{ ok: true, mark: null }`; only a malformed key is a failure.
  `getMark` returning a failure for "no mark under `q`" would make the common case
  an error path.
- `describeMark` names the old side as `path:line (old)`. The brief said "no side
  suffix unless old" and left the suffix shape open.
- `push` clamps `limit` to at least 1 rather than returning an empty list.
- Limit overflow drops the oldest entries; the index always lands on the new mark.
- `parseMarks` accepts the serialized wrapper and a bare key map. Existing state
  files that stored marks without a wrapper keep working.

## Tests (33, `test/jumps.test.ts`)

marks: stores a mark under its key and reads it back · reads a missing key as an
empty mark, not a failure · clears a mark and leaves the others · clears an absent
key without failing · lists marks sorted by key, not insertion order · lists an
empty set as an empty array · refuses a key that is not one letter a-z · never
mutates the marks it was given · stores a copy, so later edits to the caller's
mark do not leak in.

jump list push: appends a mark and moves the index to it · starts an empty list at
the pushed mark · truncates the forward tail when pushing after going back ·
collapses consecutive identical marks when dedupe is on · keeps a repeated mark
when dedupe is off · treats a different side or line as a different mark · treats
a different line or path as a different mark · drops the oldest entries past the
limit and keeps the index on the newest · defaults the limit to 100 · never mutates
the list it was given.

jump list walk: stops at the start going back · stops at the end going forward ·
moves one step back and forward again · has no target on an empty list · walks a
single-entry list in place.

serializeMarks: round-trips a mark set · round-trips an empty set · writes valid
JSON · drops keys that are not one letter a-z when writing · returns an empty set
for junk instead of throwing · keeps the good marks and drops the bad ones ·
reads a mark with no side as the new side.

describeMark: prints path and line for a new-side mark · names the old side when
the mark is old.

## Red output

Before `src/ui/jumps.ts` existed:

```
test/jumps.test.ts:
# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/ui/jumps' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w6-jumps/test/jumps.test.ts'
-------------------------------
 0 pass
 1 fail
 1 error
```

First implementation run, 3 red (two were my own test bugs, fixed before green):

```
(fail) jump list push > never mutates the list it was given
(fail) serializeMarks > keeps the good marks and drops the bad ones
(fail) serializeMarks > reads a mark with no side as the new side
 29 pass
 3 fail
```

`error: expect(received).toEqual(expected) - {...} + {}` on both parse cases (the
parser only accepted the wrapper form) and `expect(pushed.index).toBe(1)` against
`2` (my expectation was wrong, the code was right).

## Mutation checks

1. Removed `left.line === right.line &&` from `sameMark`. The first suite did not
   catch it: every dedupe case repeated the same line. Added "treats a different
   line or path as a different mark", then the mutation went red:
   `(fail) jump list push > treats a different line or path as a different mark`.
2. Loosened `canBack` from `index > 0` to `index >= 0`. Three red:
   `(fail) jump list walk > moves one step back and forward again`,
   `(fail) jump list walk > walks a single-entry list in place`,
   `(fail) jump list walk > stops at the start going back`.
3. Restored both. Final run green.

## Gates

```
bun run typecheck                 tsc --noEmit, no output
bun test                          837 pass, 0 fail, 3815 expect() calls, 32 files, 4.49 s
bun run test/bench/bench.ts --check
  parse 3.6 MB patch                3.80 ms  budget 40 ms  ok
  rows: one file with 20 comments   0.18 ms  budget  8 ms  ok
  row set: every file              21.77 ms  budget 60 ms  ok
  keystroke: cached rebuild, 48k    0.00 ms  budget  4 ms  ok
  rows: every file with 2 comments  0.08 ms  budget 80 ms  ok
  maxLineWidth: every file          0.16 ms  budget 20 ms  ok
  commentIndex: 2,000 comments      0.08 ms  budget  5 ms  ok
  fuzzy: 1,000 paths, 3 chars       0.40 ms  budget 12 ms  ok
  tree: every file                  0.17 ms  budget 10 ms  ok
```

Baseline before this workstream: 804 tests. Now 837.

## App wiring (integrator)

`src/app.tsx` is owned by workstream 26 in this wave; `src/ui/keymap.ts` and
`src/state.ts` are shared. Nothing below is done. All of it is needed for the
feature to exist at the keyboard.

1. Import, aliasing to avoid the local `forward` idea:

   ```ts
   import {
     back as jumpBack,
     canBack,
     canForward,
     describeMark,
     forward as jumpForward,
     getMark,
     isMarkKey,
     jumpTarget,
     parseMarks,
     push,
     serializeMarks,
     setMark,
     type JumpList,
     type Mark,
     type Marks,
   } from "./ui/jumps"
   ```

2. State, next to `cursor`/`top`:

   ```ts
   const [marks, setMarks] = createSignal<Marks>({})
   const [jumps, setJumps] = createSignal<JumpList>({ entries: [], index: -1 })
   ```

3. `jumpTo(mark: Mark, record = true)` modelled on the existing `jumpToMatch`
   (`src/app.tsx:540-552`): find the file, `selectFile(mark.path)`, build rows
   with `rowCache.rowsForFile(file, comments())`, then
   `list.findIndex((row) => row.kind === "line" && sideOf(row.line) === mark.side && numberOf(row.line) === mark.line)`,
   `setCursor(index >= 0 ? index : 0)`, `setTop(Math.max(0, index - 3))`, and
   `setStatus(describeMark(mark))`. When `record`, also
   `setJumps(push(jumps(), mark, { dedupe: true }))`.

4. Prefix keys: add `if (name === "m") return setPending("m")` and
   `if (name === "'") return setPending("'")` beside the existing `z` / `d` /
   `]` handlers (`src/app.tsx:1190-1192`). In the pending block
   (`src/app.tsx:1111-1137`):

   ```ts
   if (pending() === "m") {
     setPending("")
     if (!isMarkKey(name)) return
     const row = rows()[cursor()]
     if (row?.kind !== "line") return setStatus("cursor is not on a diff line")
     const outcome = setMark(marks(), name, {
       path: currentPath(),
       line: numberOf(row.line),
       side: sideOf(row.line),
     })
     if (!outcome.ok) return setStatus(outcome.error)
     setMarks(outcome.marks)
     return setStatus(`mark ${name} ${describeMark(outcome.marks[name])}`)
   }
   if (pending() === "'") {
     setPending("")
     if (!isMarkKey(name)) return
     const found = getMark(marks(), name)
     if (!found.ok) return setStatus(found.error)
     if (!found.mark) return setStatus(`mark ${name} is not set`)
     return jumpTo(found.mark)
   }
   ```

5. `ctrl+o` / `ctrl+i` beside the other ctrl handlers (`src/app.tsx:1144-1145`).
   Both are unbound today (checked). Skip the push on the walk or the list will
   grow on every step:

   ```ts
   if (key.ctrl && name === "o") {
     if (!canBack(jumps())) return setStatus("no earlier jump")
     setJumps(jumpBack(jumps()))
     const target = jumpTarget(jumps())
     if (target) jumpTo(target, false)
     return
   }
   if (key.ctrl && name === "i") {
     if (!canForward(jumps())) return setStatus("no later jump")
     setJumps(jumpForward(jumps()))
     const target = jumpTarget(jumps())
     if (target) jumpTo(target, false)
     return
   }
   ```

6. `src/ui/keymap.ts`: add actions `set-mark`, `jump-mark`, `jump-back`,
   `jump-forward` with keys `m`, `'`, `ctrl+o`, `ctrl+i`. The two-key prefixes
   list only the first key, the way `gg` does. `hint: false` on all four.

7. `src/state.ts`: add `marks?: string` to `Persisted`, write
   `marks: serializeMarks(marks())` in `main.tsx`'s persist path, and seed with
   `parseMarks(props.state?.marks ?? "")`. This is the only way a mark survives a
   restart; the module's tests cover the format.

Unverified: what OpenTUI reports for the apostrophe key (`"'"`
vs `"quote"`). Print `key.name` once and match that. `ctrl+o` and `ctrl+i` are
free in the current dispatch.

## Deliberately not done

- No `src/app.tsx`, `src/ui/keymap.ts`, `src/state.ts` edit: not my files this
  wave.
- No jumps overlay or `:marks` list. `listMarks` is the data a list needs; no
  brief asked for the surface.
- No jump on file switch. Whether `selectFile` auto-records is an app-owner call;
  the list does not observe the app.
- No dedupe of non-consecutive repeats. `dedupe` only collapses a run, as asked.
