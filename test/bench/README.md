# Benchmarks

The synthetic performance harness for gitreview. It builds a 3.6 MB patch in
memory, parses it, and times the work that happens on a frame or a keystroke. No
network, no git, no repository: the numbers measure the code, not the machine's
disk.

## Run

```sh
bun run bench                          # median of 5, after one warm-up
bun run test/bench/bench.ts --check    # exit 1 if any benchmark is over budget
bun run test/bench/bench.ts --json     # machine-readable results
```

The CI gate is `--check`. `bun run test/bench/bench.ts` without `--check` prints
the table and always exits 0.

## What each benchmark means

The fixture is 200 files, 8 hunks each, 30 lines per hunk: 48,000 lines. A
`measure` call runs the function once to warm up, then five timed runs and
reports the median.

| Benchmark | What it times | Budget | Detail |
| --- | --- | --- | --- |
| `parse 3.6 MB patch` | `parsePatch` over the whole fixture, the cost paid once at startup | 40 ms | 200 files |
| `rows: one file with 20 comments` | `rowsForFile` for the open file with comments attached | 8 ms | 8 hunks |
| `row set: every file` | a cold row build for every file, the cost of the first paint | 100 ms | 200 files |
| `keystroke: cached rebuild, 48k lines` | `rowsForFile` again on the same file through `createRowCache`, the cost of moving the cursor | 4 ms | 48,000 lines |
| `rows: every file with 2 comments` | every file's rows when each file carries two comments | 80 ms | 200 files |
| `maxLineWidth: every file` | the horizontal scroll limit for every file | 20 ms | 200 files |
| `commentIndex: 2,000 comments` | the one-pass comment index used for per-file counts | 5 ms | one pass |
| `fuzzy: 1,000 paths, 3 chars` | `rankFiles` over 1,000 paths for the `ctrl+p` picker | 12 ms | `rankFiles` |
| `tree: every file` | `buildTree` for the file tree | 10 ms | 200 files |

Budgets are wall-clock medians with headroom for a laptop under load. They are
guards against an O(all) regression, not a promise about another machine.

## How to add one

Add a `measure` call in `test/bench/bench.ts`:

```ts
measure("name", 10, "what the number covers", () => {
  theFunction()
})
```

Rules:

1. Build the input before the call, outside the timed function. The benchmark
   measures the function, not the fixture.
2. Keep it pure and in-memory. A benchmark that spawns git or opens a socket
   belongs in a test, not here.
3. Set the budget from a measured run, not a guess: run the harness a few times
   and leave headroom for a slower machine.
4. Do not raise a budget to make CI pass. Fix the regression, or record the
   measured reason in `plans/0001-100x/reports/`. `./scripts/verify.sh` runs
   `--check` as a merge gate.

## CI tolerance

GitHub's shared runners swing up to 2.5x on the cold row build (42 ms locally,
66-109 ms observed for the same code). CI therefore runs
`--check --tolerance 2.5`; the local `bun run verify` stays strict at 1x. The
CI lane catches gross regressions, not a 10% drift.
