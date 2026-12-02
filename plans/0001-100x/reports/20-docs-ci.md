# Workstream 20 — Docs + CI

Status: done. Branch `wave4/docs-ci`, one commit
(`docs: document the reviewer the code actually is`).
Gates: typecheck clean, 475 tests pass, bench inside budget, Herdr smoke passed.

Files: `README.md` (rewritten), `.github/workflows/ci.yml` (new),
`test/bench/README.md` (new), `scripts/gen-keymap.ts` (new),
`test/docs.test.ts` (new). No `src/` file was touched.

## What shipped

- `scripts/gen-keymap.ts` prints one markdown row per entry from `KEYMAP` plus
  `EXTRA_ACTIONS`, merged by id through `helpEntries()`: key, action label,
  help group. Order is module order, so output is byte-stable. `--check` reads
  the block between `<!-- KEYMAP:START -->` and `<!-- KEYMAP:END -->` in
  `README.md`, compares it to the generated table, and exits 1 with the next
  action on drift.
- `README.md` rewritten against the shipped code: what it is and who it is for;
  install and the two run forms; every `HELP` flag; the generated key table;
  budget, checklist, comments/severity, range and suggestion, search, export,
  send and resume; opencode discovery, prompt contents and the no-retry-on-
  unknown-delivery rule; config shape and precedence; state location and
  version 2; limits; measured numbers; development and CI.
- `.github/workflows/ci.yml`: `ubuntu-latest`, `oven-sh/setup-bun@v2` pinned to
  Bun 1.3.14, `bun install --frozen-lockfile`, `bun run typecheck`, `bun test`,
  `bun run test/bench/bench.ts --check`. The Herdr smoke is not in CI; the
  README says it is local-only.
- `test/bench/README.md`: what each of the nine benchmarks measures, its current
  budget, how to run plain/`--check`/`--json`, and the four rules for adding one.
- `test/docs.test.ts`: seven tests that tie the README to `src/` and
  `package.json`.

## Test names

`test/docs.test.ts`, 7 cases:

- `README against the code > the key block is the generated table`
- `README against the code > every key and label in KEYMAP and EXTRA_ACTIONS reaches the table`
- `README against the code > the generator agrees the README is current`
- `README against the code > every CLI flag in HELP appears in the README`
- `README against the code > every bun run target exists as a script or a file`
- `README against the code > every bunx target is the package bin or its absolute path`
- `README against the code > no placeholder work is left`

## Red output

Red 1, before `scripts/gen-keymap.ts` existed:

```
$ bun test test/docs.test.ts
test/docs.test.ts:

# Unhandled error between tests
-------------------------------
error: Cannot find module '../scripts/gen-keymap' from
'/Users/afifsohaili/Projects/gitreview/.worktrees/w4-docs/test/docs.test.ts'
-------------------------------

 0 pass
 1 fail
 1 error
Ran 1 test across 1 file. [12.00ms]
```

Red 2, after the generator existed and before the README rewrite:

```
error: README.md: missing <!-- KEYMAP:START --> / <!-- KEYMAP:END -->;
run bun run scripts/gen-keymap.ts
(fail) README against the code > the key block is the generated table [0.18ms]

Expected: 0
Received: 1
(fail) README against the code > the generator agrees the README is current [154.39ms]

 {
   "flag": "--staged",
-  "seen": true,
+  "seen": false,
 }
(fail) README against the code > every CLI flag in HELP appears in the README [0.43ms]
```

## Mutation check

Mutated `keymapTable()` to `helpEntries().slice(0, 3)`:

```
(fail) README against the code > the key block is the generated table [0.53ms]
(fail) README against the code > every key and label in KEYMAP and EXTRA_ACTIONS reaches the table [0.17ms]
(fail) README against the code > the generator agrees the README is current [147.13ms]
 4 pass
 3 fail
README.md: KEYMAP block is stale; run bun run scripts/gen-keymap.ts and replace the block
check exit=1
```

Restored before the final gate run.

## Gates

```
bun run typecheck                          clean ($ tsc --noEmit)
bun test                                   475 pass, 0 fail, 2911 expect() calls, 23 files
bun run test/bench/bench.ts --check        exit 0
./scripts/smoke-herdr.sh                   smoke passed (18 ok lines)
```

Bench medians from the final run: parse 3.56 ms / 40; rows one file 0.28 / 8;
row set 30.53 / 60; keystroke 0.00 / 4; rows 2 comments 0.09 / 80; maxLineWidth
0.18 / 20; commentIndex 0.08 / 5; fuzzy 0.39 / 12; tree 0.15 / 10.

Smoke keys proven live: first frame + budget footer, `j`, `gg`, `ctrl+p`, `c`,
`enter`, `dd`, `t`, `ctrl+x`, `F`, `n`, `H`, `?`, `:`, palette run, `E`, `q`.
Not exercised by the smoke: `V`, `S`, `o`, `w`, `r`, `zo`/`zc`/`za`, `G`, `]f`.

## Divergences and decisions

1. **One table row per help entry, not per key.** A row lists all keys for an
   action (`j / down`). `ctrl+u` therefore appears twice: half-page up in `move`
   and clear-input in `system`. The README calls this out; the test expects it.
2. **`EXTRA_ACTIONS` is merged through `helpEntries()`**, so `ctrl+y`
   (scroll-up) collapses into the `KEYMAP` row instead of duplicating, and
   `ctrl+u` clear-input keeps its own `system` row.
3. **Test count in the README is 475**, the count after these seven tests, not
   the 468 baseline.
4. **The 200-untracked figure (~0.42 s) is not re-measured here.** It is the
   wave-1 measurement already recorded in `plans/0001-100x/PLAN.md`; the README
   names that source.
5. **CI does not run `scripts/gen-keymap.ts --check` separately.** The docs test
   spawns it and asserts exit 0 inside `bun test`, so a stale block fails CI.
6. **The smoke is local-only and needs Herdr**, as required; CI never invokes it.

## Wiring the integrator must do

- `tsconfig.json` still has `"include": ["bin", "src", "test"]`. It is not in
  this workstream's file list, so it was left alone. `scripts/gen-keymap.ts` is
  typechecked transitively because `test/docs.test.ts` imports it; add
  `"scripts"` to `include` if the script should be a first-class project file.
- New keys or actions added in a later wave must regenerate the README block:
  `bun run scripts/gen-keymap.ts`, replace the block, and run `bun test`.
- If a later wave wires split view, GitHub PR mode, exports beyond Markdown/JSON,
  or content-search regex, the README must be updated in that wave; several
  modules (`src/export.ts` GitHub shape, `src/diff.ts` folding) exist and are
  tested but are not exposed by a key, and the README does not claim they are.

## Report back

- Branch: `wave4/docs-ci`.
- Commit: `docs: document the reviewer the code actually is`.
- Changed: `README.md`, `.github/workflows/ci.yml`, `test/bench/README.md`,
  `scripts/gen-keymap.ts`, `test/docs.test.ts`, this report.
- Deliberately not done: no `src/` edit, no tsconfig edit, no GitHub PR mode, no
  CI smoke, no bench budget change.
