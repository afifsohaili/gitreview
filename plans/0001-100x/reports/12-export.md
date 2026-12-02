# 12 — Export

Status: done. Branch `wave3/export`.

## What shipped

| File | Lines | What |
|---|---|---|
| `src/export.ts` | 279 | Pure exporters: markdown, versioned JSON, GitHub review payload, suggestion hunk, clipboard text, safe file name |
| `test/export.test.ts` | 294 | 25 tests |

No JSX, no `app.tsx` change. Every entry point is a pure function of
`(ReviewComment[], ExportOptions)`.

`ReviewComment` is `Comment & { endLine?: number; suggestion?: string }`. The two
extra fields are wave 3 additions; existing comments export unchanged.

Sent comments are left out of every format. Detached comments stay in markdown
and JSON (marked `detached`) and are dropped from a GitHub review.

### API

```ts
type ExportOptions = { base: string; fileCount: number; generatedAt?: string }
type ExportFormat = "markdown" | "json" | "github"

toMarkdown(comments, opts): string
toJson(comments, opts): string
toGithubReview(comments, opts): { body, event: "COMMENT", comments, excluded }
toPatchSuggestion(comment): string | null
toClipboard(comments, opts, format): string
exportFileName(format, base): string
```

- Markdown: `# Review vs <base>`, file/comment counts, a five-row severity table
  (zeros included, bold total), then one `## path` section per file and one
  `### path:line[-end] (old, detached) — severity/category` heading per comment,
  a blockquote of the line, the note, and a suggestion fence. The fence grows
  when the suggestion itself contains triple backticks.
- JSON: `{ version: 1, base, generatedAt, summary, comments }`, sorted by path,
  then line, then id. `summary` is `{ total, bySeverity }` with all five keys.
  Every comment record uses primitives only; absent range and suggestion are
  `null`.
- GitHub: `side` maps `new → RIGHT`, `old → LEFT`. Each body is note, blockquote,
  optional ```` ```suggestion ```` block. Detached comments and comments with a
  non-positive or non-integer line are excluded and counted in `excluded`.
- Patch: `@@ -line,<quote lines> +line,<suggestion lines> @@`, removed lines from
  `quote`, added lines from `suggestion`. `null` when there is no suggestion.
- File name: NFC-normalised slug of `base`, only letters, digits, `_` and `-`,
  prefixed `review-`; `feature/x` becomes `review-feature-x.md`. The extension is
  `md`, `json` or `github.json`.

## Divergences

- Accent folding was dropped. NFKD plus mark stripping turned `ブランチ` into
  `フランチ` because the dakuten is a combining mark. `normalize("NFC")` keeps
  both `café` and `機能` intact; only separators and punctuation become dashes.
- `toGithubReview` returns a fourth field, `excluded`, because the brief asks for
  unsupported comments to be counted. `body` names the count when it is non-zero.
- GitHub range comments are pinned to their first line. The prescribed payload
  shape has no `start_line`/`start_side`; a later GitHub phase should add them.
- The patch hunk's removed lines come from `quote`, split on newlines, so a range
  whose quote holds only its first line yields a one-line hunk. Line counts always
  match the emitted lines rather than the claimed range. An empty quote produces a
  zero-line old side and a pure insertion starting after `line`.
- Sent comments are excluded from the export (same rule as `buildPrompt`). The
  `excluded` count in the GitHub payload covers only comments that survived that
  filter.

## Test names

`bun test test/export.test.ts` — 25 pass.

toMarkdown:
- writes the whole review exactly
- counts severities in fixed order, zeros included
- treats a comment without a severity as minor and marks it detached
- quotes every line of a multi-line quote
- widens the fence when the suggestion contains a triple backtick
- writes an empty review without a file section

toJson:
- sorts by path, then line, then id and keeps the schema stable
- writes comment records with primitive values only
- is byte-identical for the same input
- round-trips through JSON.parse
- writes an empty comment list

toGithubReview:
- builds the review body and comment bodies, excluding what GitHub cannot place
- omits the excluded line when everything can be placed
- writes an empty review with an empty body summary

toPatchSuggestion:
- writes a one-line hunk at the comment's line
- writes counts for a multi-line quote and a multi-line suggestion
- returns null when there is no suggestion

toClipboard:
- returns the markdown document
- returns the JSON document
- returns the GitHub payload as JSON text
- returns something for an empty review in every format

exportFileName:
- turns a branch with a slash into a flat file name
- keeps unicode letters instead of dropping their marks
- never emits a path separator or a traversal segment
- falls back to review when the base has no usable characters

## Red first

Before `src/export.ts` existed:

```
$ bun test test/export.test.ts
bun test v1.3.14 (0d9b296a)

test/export.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/export' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w3-export/test/export.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

First implementation run: 23 pass, 2 fail.

- The GitHub body expectation miscounted: adding two unplaceable comments changes
  the live total to 5, not 3. The test expectation was wrong; it now asserts 5
  included, 3 placed, 2 excluded.
- The unicode expectation exposed the NFKD bug above. The implementation changed,
  not the desired output.

## Mutation check

Changed the old-side mapping from `"LEFT"` to `"RIGHT"`, ran the file, restored.

```
-     "side": "LEFT",
+     "side": "RIGHT",

(fail) toGithubReview > builds the review body and comment bodies, excluding what GitHub cannot place [0.53ms]

 24 pass
 1 fail
 48 expect() calls
```

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | pass, no output |
| `bun test` | 362 pass, 0 fail, 2284 expect() calls, 18 files, 3.63 s |
| `bun run test/bench/bench.ts --check` | all ok, exit 0 |

Bench numbers:

| Benchmark | Median | Budget |
|---|---|---|
| parse 3.6 MB patch | 3.88 ms | 40 ms |
| rows: one file with 20 comments | 0.20 ms | 8 ms |
| row set: every file | 21.37 ms | 60 ms |
| keystroke: cached rebuild, 48k lines | 0.00 ms | 4 ms |
| rows: every file with 2 comments | 0.07 ms | 80 ms |
| maxLineWidth: every file | 0.16 ms | 20 ms |
| commentIndex: 2,000 comments | 0.07 ms | 5 ms |
| fuzzy: 1,000 paths, 3 chars | 0.38 ms | 12 ms |
| tree: every file | 0.17 ms | 10 ms |

Baseline before this workstream: 337 tests. Now 362.

## Wiring the integrator must do

All of this is in `src/app.tsx`, which this workstream did not edit.

1. Import:

```ts
import { exportFileName, toClipboard, type ExportFormat } from "./export"
```

2. Key handler, in the single-key block before the two-key prefix block. `E` is
   free; `e` is `ctrl+e` scroll and every other letter is taken.

```ts
if (name === "E") {
  const format: ExportFormat = key.shift ? "json" : "markdown"
  const body = toClipboard(comments(), { base: props.base, fileCount: files().length }, format)
  const file = exportFileName(format, props.base)
  void Bun.write(path.join(props.repo, file), body).then(
    () => setStatus(`exported ${file}`),
    (cause: unknown) =>
      setError(`export ${file} failed: ${cause instanceof Error ? cause.message : String(cause)}`),
  )
  return
}
```

`path` is already imported as `node:path`. To offer all three formats, replace the
`key.shift` choice with a small overlay in `src/ui/` that sets the format; do not
add a second overlay system.

3. GitHub submission is not wired. `toClipboard(comments(), opts, "github")` is the
   payload wave 4 workstream 19 should post, not a file. Do not add a `gh` call
   here.

4. Wave 3 workstream 11 must surface the extra fields as `endLine` and
   `suggestion` on each queued comment. If it names them differently, adapt the
   call site or rename in `ReviewComment`, not in the app.

5. Clipboard transport (OSC52) belongs to wave 10 workstream 47. Until then the
   file write above is the export path; the text `toClipboard` returns is already
   the final payload.
