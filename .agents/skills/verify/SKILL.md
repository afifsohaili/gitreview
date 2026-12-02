---
name: verify
description: Check a phase actually works before it is merged. Use after every phase and before every merge to main.
---

# Verify

Evidence, not assertion. Four checks, in order. A phase is not done until all
four pass.

## 1. Red first

The phase report must contain the failing test output from before the
implementation. A test that passed before the change does not test the change.
No red output, no merge.

## 2. Gates

From the worktree root:

```sh
bun run typecheck
bun test
bun run test/bench/bench.ts --check
```

Zero failures, zero type errors, every benchmark inside budget. A raised budget
needs a measured reason in the report.

## 3. Feature spec at the boundary

The test calls the real entry point and asserts the observable result:
input -> function/endpoint -> output record, file, prompt string or rendered
row. Edge cases (empty, malformed, unicode, missing file, network error) live in
unit tests.

## 4. Mutation check

Break the implementation on purpose, run the suite, and confirm the intended
test goes red. Restore it. Pick at least one test per phase. This proves the
suite is not vacuous.

## Report

- Branch, commit SHA, `git show --stat`.
- Gate output: test count, bench table.
- The red output, the mutation you tried, and the test that caught it.
- Anything not verified, named as unverified.
