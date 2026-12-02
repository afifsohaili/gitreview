# Agent brief — read before touching anything

Every workstream in `plans/0001-100x/PLAN.md` follows this contract. The
integrator merges your branch only if every gate below is green and the tests
prove they can fail.

## Where you work

- Your worktree: given in your prompt as an absolute path, under
  `.worktrees/<id>`. `cd` there. Do not touch the main checkout.
- Your branch: `wave<N>/<id>-<slug>`, already checked out.
- You own the files listed in your brief. Do not edit files outside them unless
  the brief says so. If you need a shared change, report it instead of making it.

## TDD — mandatory

1. Write the test first. Run it. Paste the red output in your report.
2. Implement the smallest thing that turns it green.
3. Refactor. Keep the suite green.
4. A test that passes before your change is not a test. Prove the red step.

Every new module needs a test file under `test/`. Every new branch needs a case
for the sad path (empty input, bad input, missing file, network error).

## Gates

Run, from your worktree root:

```
bun run typecheck
bun test
bun run test/bench/bench.ts --check
```

All three must pass. `bun test` must show zero failures. Do not raise a bench
budget to make a gate pass unless your brief asks for it; report the number.

## Commit

One conventional commit per phase, on your branch, per `/commit`:

- `type(scope): subject`
- body line `Why: <one sentence naming the request>`
- stage only the files you changed plus `plans/0001-100x/reports/<id>-<slug>.md`
- never push; never `git add -A`

The report file is new (do not edit `PLAN.md`, five agents share it). It records
status, what shipped, divergences, next-phase must-know, test names, red output,
gate numbers and the wiring the integrator must do.

## Report back

Your final message is data, not prose. Include:

- Branch name and one conventional commit SHA (`type(scope): subject`).
- Files changed and line counts.
- New test names, and for each: the red output before the change.
- Gate results: typecheck, tests (count), bench (numbers).
- What you deliberately did not do.
- Anything the integrator must wire by hand.

## Style

- No code comments unless the existing file uses them to explain why.
- Follow the existing patterns; do not introduce a new one.
- TypeScript strict. Explicit parameter and return types. No `any` in new code.
- Pure logic goes in a module with no JSX. UI modules receive props.
- Error messages name the failing call, the input, and the next action.

## Conflict rules

- `src/app.tsx` is shared. Keep your change to one contiguous block; do not
  reformat the file; do not reorder imports for style.
- New UI belongs in a new file under `src/ui/`. Do not add a second overlay
  system.
- If two briefs collide, the integrator decides. Report the collision.
