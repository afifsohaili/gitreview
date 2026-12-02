# 49 — Fuzz + snapshot

Status: done. Branch `wave10/fuzz`. Commit: see `git log` for the branch tip.

## What shipped

- `scripts/fuzz.ts` — seeded generator (`mulberry32`) and invariant checks for four targets.
  Generates patches (random files, hunks, line kinds, CRLF, missing trailing newline,
  quoted paths, renames, binaries, malformed tails), fuzzy paths/queries, code
  snippets and change pairs. CLI: `--seed`, `--iterations`, `--target`
  (`patch|fuzzy|syntax|highlight|all`). On failure it prints the base seed, the
  iteration, the derived seed, every problem and the input. Exports
  `seedFor(base, index)` so a printed seed reproduces alone.
- `test/fuzz/patch.test.ts` — 40 seeds. No throws; old/new line numbers are
  `start + index` inside each hunk; `additions`/`deletions` equal the add/del
  line counts; for well-formed patches the `@@ -a,b +c,d @@` counts equal the
  lines; `serializeFiles(parsePatch(p))` re-parses to the same `DiffFile[]`.
- `test/fuzz/fuzzy.test.ts` — 30 seeds. Match indices ascend, stay in `0..len-1`,
  and spell the query (case-folded); score finite; `rankFiles` deterministic and
  equal to `rankIndex` after a prefix-cache sequence; blank query keeps input order.
- `test/fuzz/syntax.test.ts` — 30 seeds over every language plus `plain`,
  `unknown` and `""`. Tokens are contiguous, ordered, in range, non-empty, valid
  kinds, and concatenate back to the input.
- `test/fuzz/highlight.test.ts` — 30 seeds. `changeRuns` and `charRuns` concatenate
  to both sides, cover every character once, never emit an empty run, and are
  deterministic. Includes pairs over `CHAR_DIFF_CAP` (2,600 chars) to hit the
  over-cap branch.
- `test/snapshot/rows.test.ts` + `test/snapshot/fixtures/` — two checked-in
  fixtures (`basic`, `edge`) with patch, comments and `rows.json`. JSON compare,
  no ANSI. `UPDATE_SNAPSHOTS=1 bun test test/snapshot` rewrites the snapshots.
  A guard test proves the basic fixture actually attaches comments and word runs.

Safety fuzz is skipped: `src/safety.ts` does not exist on this branch, so
`test/fuzz/safety.test.ts` was not created. When 48 lands, add a target that
feeds generated control characters and secrets through `src/safety.ts`.

## Red first

`bun test test/fuzz test/snapshot` before `scripts/fuzz.ts` existed:

```
test/fuzz/patch.test.ts:
# Unhandled error between tests
error: Cannot find module '../../scripts/fuzz' from '.../test/fuzz/patch.test.ts'
(fail) ... 4 errors

test/snapshot/rows.test.ts:
error: missing fixture .../test/snapshot/fixtures/basic.rows.json: add it,
  or run UPDATE_SNAPSHOTS=1 bun test test/snapshot to write the snapshot
(fail) row model snapshots > basic: rows match the checked-in JSON snapshot
(fail) row model snapshots > edge: rows match the checked-in JSON snapshot
 19 pass, 6 fail, 4 errors
```

The fuzzer then found a real defect in the new serializer (not in `src/`):
seed `3154718587`, added file, parsed `oldPath: ""`, path with spaces.
`serializeFiles` quoted one header side only, so `headerPaths` fell back to
`rest` and `oldPath` became the whole line. Fixed with `headerPair` (quote both
header paths when either needs it). Re-ran the same seed: clean.

## Mutation checks

- `src/review/model.ts`, add-line runs `[0]` → `[1]`:
  `2 fail` in `test/snapshot/rows.test.ts` (basic and edge), restored.
- `src/patch.ts`, add-line `newNo++` → `newNo += 2`:
  `fuzz: parsePatch > line numbers are monotonic and start at the hunk header`
  failed, restored. `git diff --stat -- src/` empty afterwards.

## Gates

| Gate | Result |
|---|---|
| `bun run typecheck` | exit 0 |
| `bun test` | 1569 pass, 0 fail, 6975 expect() calls, 56 files, 4.68 s |
| `bun run test/bench/bench.ts --check` | all inside budget: parse 3.78/40 ms, rows every file 22.25/60 ms, fuzzy 0.37/12 ms, tree 0.18/10 ms |
| `bun run scripts/fuzz.ts --iterations 200` | `seed 1, 200 iterations, patch 200, fuzzy 200, syntax 200, highlight 200, 0 failures` (0.24 s) |

Extended hunt, not part of the gate: seeds `777` (3,000) and `11`, `22`, `33`
(4,000 each) across all four targets = 15,200 iterations / 60,800 cases.
0 failures. No product defect surfaced in `parsePatch`, `fuzzy`, `syntax` or
`highlight`.

Fuzz tests add ~0.1 s to `bun test`; snapshot tests add ~0.02 s.

## Divergences and findings

- `parsePatch` can return an `oldPath` containing the whole `diff --git` rest
  when one header side is quoted and the other is not, and the file is added
  (`--- /dev/null` never corrects `oldPath`). Real `git diff` writes both sides
  with the same quoting, so the fuzz generator reached this only through
  `rename`/`added` shapes and malformed tails. Not fixed: `src/` is out of
  scope. The serializer now quotes both header paths together to stay
  round-trippable.
- `rankFiles`/`rankIndex` trim the query before matching, while `fuzzyMatch`
  does not. The fuzz checks compare rank results against the trimmed needle and
  `fuzzyMatch` against the raw query; this is intended current behavior.
- Snapshot fixtures are LF, including `edge.patch` which intentionally has no
  trailing newline. CRLF patches are covered by the fuzz patch target instead of
  a checked-in fixture, so no `.gitattributes` change is needed.

## Next-phase must-know

- `scripts/fuzz.ts` is imported by the tests. Keep its exports stable or update
  `test/fuzz/*` in the same change.
- Add a target, not a new script, for new parsers: `fuzzCase`, `FUZZ_TARGETS`
  and the CLI already dispatch by name.
- The snapshot compare is exact JSON text. Any intentional row change needs
  `UPDATE_SNAPSHOTS=1 bun test test/snapshot` and the regenerated `*.rows.json`
  committed.

## Integrator wiring

None. No `src/app.tsx` change, no new runtime module. CI can add
`bun run scripts/fuzz.ts --iterations 200` as a cheap gate; it costs 0.24 s.
