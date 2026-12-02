# 27 — comment ops

Status: done. Branch `wave6/comment-ops`, one commit:
`feat(review): merge duplicate comments and apply one to every occurrence`
(branch head; the SHA cannot be embedded in the commit that defines it).
Files: `src/review/comment-ops.ts` (267 lines, new), `test/comment-ops.test.ts` (380 lines, new).

## What shipped

Pure module, no JSX, no `app.tsx` or `comments.ts` change.

| Export | Behaviour |
|---|---|
| `normalizeNote` | lowercase, collapse whitespace, trim, strip trailing ASCII and CJK punctuation |
| `findDuplicates` | groups of queued/detached comments sharing path + normalised note, first-appearance order |
| `mergeDuplicates` | oldest id survives, ranges widen to min/max, notes deduped once, strongest severity, `{ comments, merged }` |
| `occurrences` | exact trimmed line text, every file, source side for context lines, cap 50 |
| `applyToAll` | new queued comments for uncommented occurrences, same note/severity/category, ids from factory |
| `moveComment` | retarget path/side/line/quote, status back to `queued`, range dropped |
| `summarizeOps` | one status line: `No duplicate comments.` or `Merged N duplicate groups, removed M comments.` |

`OCCURRENCE_LIMIT = 50` is exported. `MergeGroup = { kept, removed }`.

## Test names

Normalisation: lowercases and collapses whitespace; strips trailing punctuation;
keeps punctuation inside the note; normalises unicode case, spaces and punctuation;
returns an empty string for an empty note.

Duplicates: groups the same path and normalised note; keeps the same note on
different paths in separate groups; ignores sent comments and includes detached
ones; keeps groups and ids in first-appearance order; does not group empty or
punctuation-only notes; returns nothing for no comments.

Merge: keeps the oldest id and records the removed ids; widens the range to the
minimum and maximum line; joins different notes once each; never loses severity
and keeps a category; takes a category from a removed duplicate; leaves sent and
ungrouped comments untouched in place; returns the comments unchanged when
nothing duplicates.

Occurrences: finds exact text across files with the right side and line; matches
whole line text only; uses the comment's side for a context line; caps the result
at `OCCURRENCE_LIMIT`; returns nothing for an empty quote or no files.

Apply-to-all: creates one queued comment per uncommented occurrence; copies note,
severity and category; skips a location that already has a comment; skips the same
line on the other side; takes ids from the factory in occurrence order; returns
nothing when there are no files.

Move: resets a detached comment to queued at the target; drops the range on a
move; keeps identity, note, severity, category and suggestion.

Summary: says so when nothing merged; counts a single group and comment;
pluralises groups and comments.

35 tests in the file.

## Red first

Before the module existed:

```
test/comment-ops.test.ts:
# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/comment-ops' from '.../test/comment-ops.test.ts'
-------------------------------
 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [68.00ms]
```

Mutation check after green: changed `mergedSeverity` to keep the first defined
severity instead of the strongest.

```
(fail) mergeDuplicates > never loses severity and keeps a category
error: expect(received).toBe(expected)
Expected: "blocking"
Received: "nit"
 33 pass
 1 fail
```

Restored; suite green again.

## Gates

- `bun run typecheck`: pass, no output.
- `bun test`: 839 pass, 0 fail, 3771 expect calls, 32 files, 4.52 s.
- `bun run test/bench/bench.ts --check`: all inside budget. parse 3.75 ms / 40,
  row set 22.78 ms / 60, keystroke 0.00 ms / 4, single-file rows 0.21 ms / 8,
  commentIndex 0.09 ms / 5, fuzzy 0.36 ms / 12, tree 0.15 ms / 10.

## Divergences

- `occurrences` accepts `_comments` to match the assigned signature but does not
  read it. Every match is reported; filtering "already commented" belongs to
  `applyToAll`. The parameter is underscore-prefixed, so a strict lint can ignore
  it.
- A context line exists on both sides. `occurrences` returns one occurrence, using
  the source comment's side, rather than two. Returning both would double-comment
  the same rendered line.
- `applyToAll` also skips an occurrence when another comment covers the same
  physical diff line on the other side, matched by hunk index + line index. This
  is why moving an old-side comment does not get a twin new-side comment.
- Two test fixtures were corrected after the first green run: one expected a
  "Name it" note to merge with "Extract this" (different notes never group), and
  one omitted a real match on line 1. No implementation behaviour changed to fit
  them.
- Oldest id is lexicographic. `makeComment` prefixes ids with `Date.now().toString(36)`,
  so this is creation order while the base36 timestamp keeps one length.

## Integrator wiring

No app change shipped. Suggested wiring for the wave-6 app owner (26):

- Palette or keys: merge duplicates (`mergeDuplicates(comments)` then
  `summarizeOps(result)` in the status bar), apply-to-all on the selected comment
  with `makeComment`-style id factory, move/detach with `moveComment`.
- `applyToAll` returns only the new comments; append them to the existing set.
- Rebuild rows after any op; `commentKey` already includes status, severity and
  category.
- `findDuplicates` can drive a duplicate badge without mutating anything.
