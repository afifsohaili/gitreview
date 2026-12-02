# 03 — Comment severity and category

Status: complete, gates green, one commit on `wave1/comment-taxonomy`.

Commit: `feat(review): give every comment a severity and a category` (the
commit that carries this report).

## What shipped

- `Comment` gained optional `severity` and `category`. No state migration:
  `loadState` is untouched, old JSON loads as-is, and helpers read a missing
  field as `minor` / `question`.
- `makeComment` accepts both fields and writes defaults when absent.
- `reanchor` preserves both fields on moved and detached comments (spread).
- New pure exports: `SEVERITIES`, `CATEGORIES`, `Severity`, `Category`,
  `severityOf`, `categoryOf`, `nextSeverity`, `nextCategory`, `severityMark`,
  `severityColor`, `categoryLabel`, `severityRank`.
- `buildPrompt` groups by severity in prompt order (blocking, major, minor,
  nit, praise), tags every line `[severity/category]`, and emits a one-line
  count header when more than one severity is present. Numbering stays
  continuous across groups; quotes and the 300-character truncation are kept.
- `src/ui/comment-badge.tsx`: presentational `CommentBadge` rendering a
  single-width severity glyph in `severityColor` plus the note. Not wired into
  `app.tsx`.

## Exact prompt output

Input: 12 files against `origin/main`; one blocking/security, one major/bug,
one minor/style.

```
Review vs origin/main — 12 files. Comments below.
1 blocking, 1 major, 1 minor

1. [blocking/security] src/a.ts:2
   > log(key)
   token is logged

2. [major/bug] src/a.ts:2
   > for (i = 0; i <= n; i++)
   off by one

3. [minor/style] src/a.ts:2
   > const x = 1
   rename this
```

Single severity present: no summary line, tags remain:

```
Review vs HEAD — 1 file. Comments below.

1. [minor/question] src/a.ts:2
   > new value
   keep it
```

## Divergences

- Added `severityOf` / `categoryOf` (not requested) so the app and the prompt
  share one defaulting rule.
- `categoryLabel("perf")` is `"performance"`; the prompt tag keeps the key
  `perf`.
- `severityColor` uses a local hex map instead of importing `src/ui/theme.ts`,
  so workstream 12 can change theme tokens without breaking this module.
- Summary counts are only emitted for two or more severity groups, matching
  "when more than one severity is present".
- `CommentBadge` accepts `category` but does not paint it; the brief specifies
  glyph + note. It also has no `selected`, `sent` or `detached` handling.

## Tests

`test/comments.test.ts`, 21 new tests; suite 73 → 94.

New test names:

- `makeComment > defaults an old-style comment to minor/question`
- `makeComment > keeps explicit severity and category`
- `makeComment > still truncates the quote to 300 characters`
- `severity and category vocabulary > lists severities in prompt order`
- `severity and category vocabulary > lists categories`
- `severity and category vocabulary > cycles severity forward and wraps praise to blocking`
- `severity and category vocabulary > cycles a legacy comment from the default severity`
- `severity and category vocabulary > cycles category forward and wraps question to bug`
- `severity and category vocabulary > cycles a legacy comment from the default category`
- `severity and category vocabulary > ranks severities from blocking to praise`
- `severity and category vocabulary > gives every severity a single-width glyph`
- `severity and category vocabulary > gives every severity a distinct hex colour`
- `severity and category vocabulary > labels every category for humans`
- `reanchor > keeps severity and category when the line moves`
- `reanchor > keeps severity and category when the line is gone`
- `buildPrompt > groups by severity, tags both fields, and counts the header`
- `buildPrompt > groups praise last and nit before it`
- `buildPrompt > writes no summary when every comment shares one severity`
- `buildPrompt > counts a single comment without pluralising the severity`
- `buildPrompt > treats comments saved before this feature as minor/question`
- `buildPrompt > keeps the 300-character quote truncation in the prompt`

Two existing tests were updated to expect the new tag
(`numbers comments, ...`, and the old-style prompt tests now go through the
defaults). No assertion was removed.

### Red 1 — vocabulary did not exist

```
$ bun test test/comments.test.ts
SyntaxError: Export named 'nextCategory' not found in module
  '/Users/afifsohaili/Projects/gitreview/.worktrees/w1-comments/src/comments.ts'.
 0 pass
 1 fail
 1 error
```

### Red 2 — helpers existed, prompt was ungrouped and untagged

```
(fail) buildPrompt > groups by severity, tags both fields, and counts the header
@@ -1,9 +1,9 @@
  "Review vs main — 2 files. Comments below.
- 1 blocking, 1 nit, 1 praise
- 1. [blocking/bug] src/a.ts:2
+ 1. src/a.ts:2
(fail) buildPrompt > groups praise last and nit before it
(fail) buildPrompt > counts a single comment without pluralising the severity
  Expected to contain: "1 blocking, 1 major\n"
  Received: "Review vs HEAD — 1 file. Comments below.\n\n1. src/a.ts:2\n..."
(fail) buildPrompt > treats comments saved before this feature as minor/question
  Expected to contain: "1. [minor/question] src/a.ts:2"
  Received: "1. src/a.ts:2"
(fail) buildPrompt > numbers comments, names file:line, quotes the line, leaves sent ones out

 22 pass
 5 fail
```

## Mutation check

Mutated the summary guard from `groups.length > 1` to `groups.length > 0`,
expecting the one-severity rule to break. Result:

```
(fail) buildPrompt > writes no summary when every comment shares one severity
 26 pass
 1 fail
```

Restored the guard, re-ran: 27 pass, 0 fail.

## Gates

Run from the worktree, in this order:

- `bun test test/comments.test.ts`: 27 pass, 0 fail, 78 expect calls.
- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun run test/bench/bench.ts --check`: all under budget.
  - parse 3.6 MB: 4.02 ms / 40
  - rows one file, 20 comments: 0.19 ms / 8
  - row set every file: 21.31 ms / 60
  - maxLineWidth every file: 0.17 ms / 20
  - commentIndex 2,000: 0.07 ms / 5
  - fuzzy 1,000 paths: 0.38 ms / 12
  - tree every file: 0.17 ms / 10
- Full suite: `bun test` → 94 pass, 0 fail, 10 files.

## App wiring required (hand-off)

Keys (plain `a` and `A` are unused; `a` only appears after the `z` prefix):

- `a` on a comment row: `severity: nextSeverity(comment.severity)`.
- `A` on a comment row: `category: nextCategory(comment.category)`.
- Same two keys while the composer is open: cycle the draft severity/category.
- Optional: `1`–`5` set severity directly by `SEVERITIES` index.

State:

- Add `draftSeverity` / `draftCategory` signals next to `draft`.
- `makeComment` call in `saveComposer` gains
  `severity: draftSeverity(), category: draftCategory()`; defaults are applied
  by `makeComment` when omitted.
- Persist after a cycle, as `deleteComment` does.

Props:

- `<CommentBadge severity={row.comment.severity} category={row.comment.category} note={row.comment.note} />`
- `CommentBadge` has no `selected` prop and does not render sent/detached
  state. Either wrap it in a `<box bg={selected ? C.selected : undefined}>`, or
  extend the badge; `CommentView` in `components.tsx` is untouched and still
  renders those states today.
- Imports available from `src/comments.ts`: `nextSeverity`, `nextCategory`,
  `severityOf`, `categoryOf`, `severityMark`, `severityColor`,
  `categoryLabel`, `severityRank`, `SEVERITIES`, `CATEGORIES`.

## Not done

- Did not edit `src/app.tsx`, `src/ui/components.tsx`, or
  `src/ui/overlays.tsx`; the keys and composer display are the integrator's
  wiring.
- Did not change `src/state.ts`; old state needs no migration.
- Did not add a component test for `CommentBadge`; the harness has no Solid
  renderer, and the brief scoped tests to `test/comments.test.ts`.
- Did not add direct-severity number keys; recommendation only.
- Did not edit `plans/0001-100x/PLAN.md`.
