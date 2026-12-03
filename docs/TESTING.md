# Testing

Four layers, each with a different job.

## 1. Unit and integration (`bun test`)

Every pure module has a test file under `test/`. Integration tests use real
temporary git repositories (never the working copy) and injected process seams.
No network, no live agent, no editor.

```sh
bun test
bun test test/git.test.ts
```

## 2. Fuzz and snapshots

`test/fuzz/` generates patches, paths, queries and code with a seeded PRNG and
checks invariants: the parser never throws, line numbers stay monotonic, runs
concatenate back to the input.

```sh
bun run scripts/fuzz.ts --iterations 200
bun run scripts/fuzz.ts --seed 3154718587 --iterations 1000
```

`test/snapshot/` pins the row model as JSON. A rendering change that alters rows
fails until the snapshot is deliberately updated:

```sh
UPDATE_SNAPSHOTS=1 bun test test/snapshot
```

## 3. Benchmarks

```sh
bun run test/bench/bench.ts --check
```

Nine measurements with hard budgets. The gate is part of `bun run verify` and CI.

## 4. Live TUI smoke

```sh
HERDR_ENV=1 bun run smoke
```

Creates a [herdr](https://github.com/afifsohaili/herdr) tab, runs the real app on
`HEAD~20`, sends real keys, and asserts the screen after each one: movement,
counts, split, wrap, comment, delete, budget, checklist, search, syntax, help,
palette, export, focus, marks, quickfix, blame, history, outline, commit mode,
whitespace, editor handoff and quit.

It is the only test that can catch a blank screen, a trapped pane or a dead key.
It runs locally, not in CI, because it needs a browser-class terminal multiplexer.

## What to test where

| Change | Test |
|---|---|
| parser, matcher, math | unit, plus a fuzz case if it has an invariant |
| git behaviour | integration test with a temp repo |
| HTTP client | injected fetcher |
| TUI key or screen | smoke step |
| row rendering | snapshot |

## The gate

```sh
bun run verify
```

Runs typecheck, the whole suite, and the benchmark budgets. A PR is not ready
until it is green, with the red step pasted in the description.
