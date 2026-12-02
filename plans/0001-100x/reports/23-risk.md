# 23 — Risk + test gap

Status: complete, gates green, one commit on `wave5/risk`.

Commit: `feat(review): rank by risk and name the missing test` (the commit that
carries this report).

## What shipped

- `src/review/risk.ts` (327 lines), pure and framework-free.
  - `riskScore(file, options?)` returns `{ score, reasons }`, 0–100.
    Deterministic: no clock, no randomness, input order only. Every reason ends
    with the weight it added, so the score is auditable from the strings.
  - `testGaps(files)` returns `{ source, expectedTests }` for changed source
    files whose matching test path is not in the same diff, in input order.
  - `rankByRisk(files, options?)` returns a new array, highest score first,
    ties keeping input order. Input is untouched.
  - `riskLabel(score)` returns `low | medium | high | critical` at
    0–24 / 25–49 / 50–74 / 75+.
  - `expectedTestPaths(path)` and `isSourceFile(path)` are exported for the UI
    to name the candidate test and to decide where a badge belongs.
- `test/risk.test.ts` (434 lines), 55 cases across 27 files in the suite.

### Weights (documented in the module)

| Signal | Weight |
|---|---|
| changed LOC 10–49 / 50–199 / 200–499 / 500–1999 / 2000+ | 5 / 10 / 15 / 20 / 25 |
| sensitive path: auth, payment, crypto | 25 |
| sensitive path: migration | 20 |
| sensitive path: config | 15 |
| sensitive path: CI | 10 |
| deleted file | 20 |
| binary file | 15 |
| exported symbol removed | 15 |
| exported symbol added | 8 |
| no test change | 15 |

Raw total reaches 108; `score` is capped at 100. Reasons keep the raw weights,
so a capped file shows 108 across its reasons and 100 as the score.

### Test path matching

- TS/JS: `src/x.ts` → `test/x.test.ts`, `src/x/y.ts` → `test/x/y.test.ts`;
  also `.spec`, the sibling `src/x/y.test.ts`, and `src/x/__tests__/y.test.ts`.
- Go: `pkg/foo/bar.go` → `pkg/foo/bar_test.go`.
- Python: `pkg/x.py` → `pkg/test_x.py`, plus `pkg/x_test.py`,
  `tests/test_x.py`, `test/test_x.py`.
- Skipped as gap candidates: test files (`*.test.*`, `*.spec.*`, `_test.go`,
  `test_*.py`, `*_test.py`, `__tests__/`, `test/`, `tests/`, `spec/`), docs
  (`.md`, `.mdx`, `.rst`, `.txt`, `docs/`, `LICENSE` and peers), config
  (`package.json`, `tsconfig*.json`, `*.config.*`, `.env*`, `*.yml`, `*.toml`,
  `*.ini`, `*.lock`, `.github/`, Dockerfile/Makefile/Jenkinsfile), and binaries
  (the `binary` flag, `status: "binary"`, or a binary extension).

## Divergences

- The brief named the signals; the numbers are mine. They are in the module
  docblock and the table above so a later phase can argue with one line.
- A path matching several sensitive categories is charged once, at the heaviest
  weight (`src/auth/config.ts` = auth 25, not 40). Summing categories let one
  directory name inflate a file past an actual auth change.
- The API heuristic reads TS/JS `export` and CommonJS syntax only. Go, Python
  and Rust exports are not parsed; "best effort from diff text" stops there.
- A symbol present on both a deleted and an added line is treated as a changed
  signature, not a removal plus an addition. A rename therefore reports both
  sides (`oldName` removed, `newName` added).
- Binary files are never charged the missing-test weight: a binary has no test
  to change, and `src/bytes.ts` marked binary should not ask for `test/bytes.ts`.
- Deleted source files still expect their matching test to be deleted with them,
  so a surviving stale test is reported as a gap. The brief did not settle this.
- `riskScore` without `diffPaths` and without `testChanged` does not charge the
  gap. Unknown is not the same as missing.
- `rankByRisk` defaults `diffPaths` to the paths of the array it is given. That
  is the common call (`rankByRisk(allFiles())`); a caller ranking a subset must
  pass the full diff paths.
- LOC uses `file.additions + file.deletions`; it does not re-derive counts from
  hunk lines. A hand-built fixture must set them, a parser-produced file always
  has them.
- `riskLabel` clamps to 0–100 and treats `NaN`/`Infinity` as `low`.
- `expectedTestPaths` and `isSourceFile` are exported beyond the four functions
  in the brief, for the badge and the gap panel.
- The first implementation run was red for two test-fixture defects (strings
  spread as diff lines; a gap helper reading `.path` from a `TestGap`). They
  were test bugs, fixed in the test. The same run also exposed one real module
  bug: `basename` stripped the extension by default, so `_test.go` and
  `test_*.py` were not recognised as test files. That is Red 2 below.

## Tests

`test/risk.test.ts`, 55 cases (50 declarations, one `test.each` table of six).

- `riskScore changed LOC > a three-line change scores zero`
- `riskScore changed LOC > LOC buckets are 9/10, 49/50, 199/200, 499/500, 1999/2000`
- `riskScore changed LOC > the reason names the line count and its weight`
- `riskScore changed LOC > counts additions and deletions together`
- `riskScore sensitive paths > <path> scores <weight>` (six table cases:
  auth, payment, migration, crypto, config, CI)
- `riskScore sensitive paths > a file matching two categories counts only the heavier one`
- `riskScore sensitive paths > an ordinary source path is not sensitive`
- `riskScore status flags > a deleted file scores 20`
- `riskScore status flags > a binary file scores 15`
- `riskScore status flags > status binary without the flag still scores 15`
- `riskScore public API heuristic > a removed export scores 15 and names the symbol`
- `riskScore public API heuristic > an added export scores 8 and names the symbol`
- `riskScore public API heuristic > a changed signature is neither removed nor added`
- `riskScore public API heuristic > braced exports are read by name, including aliases`
- `riskScore public API heuristic > a rename reports both sides`
- `riskScore public API heuristic > commonjs exports are read too`
- `riskScore public API heuristic > at most three names are listed`
- `riskScore test gap > a source file with no matching test scores 15`
- `riskScore test gap > a matching test in the diff clears the reason`
- `riskScore test gap > test files themselves are never asked for a test`
- `riskScore test gap > docs, config and binary files are never asked for a test`
- `riskScore test gap > without diff paths the gap is unknown and not charged`
- `riskScore test gap > testChanged overrides the derived check`
- `riskScore sum and cap > combined reasons add up`
- `riskScore sum and cap > the score is capped at 100 and the reasons keep their weights`
- `riskScore sum and cap > the same input always returns the same result`
- `riskLabel > boundaries are 25, 50 and 75`
- `riskLabel > negative and non-finite scores are low`
- `expectedTestPaths > maps src/x.ts to test/x.test.ts first`
- `expectedTestPaths > mirrors nested directories`
- `expectedTestPaths > offers __tests__ and sibling candidates`
- `expectedTestPaths > maps Go files to _test.go`
- `expectedTestPaths > maps Python files to test_`
- `expectedTestPaths > has no candidates for docs and config`
- `testGaps > an empty diff has no gaps`
- `testGaps > names the mirror test for a flat TS source`
- `testGaps > names the nested mirror test`
- `testGaps > is quiet when the mirror test changed`
- `testGaps > is quiet when a sibling .test file changed`
- `testGaps > is quiet when an __tests__ file changed`
- `testGaps > handles Go`
- `testGaps > handles Python`
- `testGaps > skips test files`
- `testGaps > skips docs, config and binaries`
- `testGaps > a deleted source still expects its test removed`
- `testGaps > keeps input order across several gaps`
- `rankByRisk > highest score first`
- `rankByRisk > ties keep input order`
- `rankByRisk > returns a new array and leaves the input untouched`
- `rankByRisk > uses the whole diff to decide test gaps`

### Red 1 — module did not exist

```
$ bun test test/risk.test.ts
bun test v1.3.14 (0d9b296a)

test/risk.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../src/review/risk' from '/Users/afifsohaili/Projects/gitreview/.worktrees/w5-risk/test/risk.test.ts'
-------------------------------


 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [9.00ms]
```

### Red 2 — real module bug: test files not skipped

After the first implementation, 14 cases failed. Twelve were fixture defects
(corrected in the test). The failure below was the module: `basename` stripped
the extension, so `_test.go` and `test_*.py` looked like source.

```
(fail) testGaps > skips test files
error: expect(received).toEqual(expected)

- []
+ [
+   { "expectedTests": ["pkg/bar_test_test.go"], "source": "pkg/bar_test.go" },
+   { "expectedTests": ["test_test_x.py", "test_x_test.py", ...], "source": "test_x.py" },
+ ]

 41 pass
 14 fail
Ran 55 tests across 1 file.
```

The fixture defects were test-only and never shipped. The `basename` fix made
the seven remaining failures green.

### Mutation check — config weight

Changed `config: 15` to `config: 10` in `SENSITIVE_WEIGHTS`.

```
test/risk.test.ts:
94 |     const result = riskScore(file({ path }), quiet)
95 |     expect(result.score).toBe(expected)
                              ^
error: expect(received).toBe(expected)

Expected: 15
Received: 10

      at <anonymous> (test/risk.test.ts:95:26)
(fail) riskScore sensitive paths > src/config.ts scores 15 [0.14ms]

 54 pass
 1 fail
```

Restored `config: 15`, re-ran: 55 pass, 0 fail.

## Gates

Run from `/Users/afifsohaili/Projects/gitreview/.worktrees/w5-risk`:

- `bun run typecheck`: clean (`tsc --noEmit`, no output).
- `bun test`: 673 pass, 0 fail, 3433 expect calls, 27 files. Suite 618 → 673.
- `bun run test/bench/bench.ts --check`: all under budget, exit 0.
  - parse 3.6 MB patch: 4.49 ms / 40
  - rows one file, 20 comments: 0.19 ms / 8
  - row set every file: 22.07 ms / 60
  - keystroke cached rebuild: 0.00 ms / 4
  - rows every file, 2 comments: 0.07 ms / 80
  - maxLineWidth every file: 0.16 ms / 20
  - commentIndex 2,000: 0.07 ms / 5
  - fuzzy 1,000 paths: 0.42 ms / 12
  - tree every file: 0.18 ms / 10

No bench case was added for `riskScore` or `rankByRisk`; the bench file belongs
to workstream 02/20 and a 200-file rank is a handful of regex passes.

## Integrator wiring

`src/app.tsx` is owned by workstream 25 this wave, so this branch does not touch
it. Three calls, no new overlay:

```ts
import { rankByRisk, riskLabel, riskScore, testGaps } from "./review/risk"

const ranked = createMemo(() => rankByRisk(allFiles()))
const gaps = createMemo(() => testGaps(allFiles()))
const riskOf = (file: DiffFile) => riskScore(file, { diffPaths: allFiles().map((item) => item.path) })
```

- Tree order: when a risk sort is toggled, feed `ranked()` to the tree instead
  of `allFiles()`. `rankByRisk` defaults its `diffPaths` to the array it is
  given, so the one-argument call already consults the whole diff for test gaps.
- File header: append `riskLabel(riskScore(file).score)`; `score` alone is
  enough for a `12 medium` badge.
- Missing tests: `gaps()` is a list of `{ source, expectedTests }`. Show the
  first candidate in a panel row and add a `missing test: <path>` line to the
  outgoing prompt when a file has a gap.
- Suggested key: `X` (free in `src/ui/keymap.ts` and `src/app.tsx`; `R` is
  reload, `r` is reviewed, `x` is unclaimed but lowercase reads as a verb).
  The app owner picks.

## Not done

- No UI, no `src/app.tsx`, no `src/ui/keymap.ts` changes: outside the brief.
- No Go/Python export parsing; the public-API signal is TS/JS only.
- No churn history (`git log`), no per-author, no coupling analysis. The brief
  listed size, churn, sensitive path and tests touched; churn is not in the
  weights because it needs a git call and this module is pure. Rank by diff
  size is the proxy.
- No bench entry for the new module.
- No edit to `plans/0001-100x/PLAN.md`.
