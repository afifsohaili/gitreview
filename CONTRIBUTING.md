# Contributing

Thanks for looking. This is a small, keyboard-first tool; the best contributions
are bug reports with a reproduction, and changes that make a review faster or
clearer.

## Setup

- Bun 1.3.14 or newer (`bun --version`).
- `git`.
- Optional: a running [opencode](https://opencode.ai) server for the send path.
- Optional: [herdr](https://github.com/afifsohaili/herdr) for the live TUI smoke
  test. CI does not run it.

```sh
git clone https://github.com/afifsohaili/gitreview
cd gitreview
bun install
bun run bin/gitreview.ts HEAD~5
```

## Before you open a PR

Run the same gate CI runs:

```sh
bun run verify        # typecheck + tests + benchmark budgets
```

`verify` must be green. If you touched the TUI, also run the live smoke:

```sh
bun run smoke         # needs HERDR_ENV=1 and a herdr pane
```

## Tests first

Every change starts with a failing test. The expected shape is:

1. Write the test. Run it. Keep the red output for the PR description.
2. Implement the smallest change that turns it green.
3. Refactor with the suite green.

A test that passed before your change does not test your change. For pure
modules, put the test next to the others in `test/`. For TUI behaviour, extend
`scripts/smoke-herdr.sh` and prove it with real keys.

## Where things live

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the data flow and the seams.
The short version:

| Path | Does |
|---|---|
| `src/git.ts` | runs git, loads and caches the diff |
| `src/patch.ts` | parses unified patches |
| `src/review/` | pure review logic: rows, budget, risk, playlist, notes, analytics |
| `src/ui/` | theme, components, overlays, keymap, commands |
| `src/app.tsx` | state, effects, dispatch, layout |
| `src/opencode.ts` | talks to a local opencode server |
| `src/github.ts`, `src/gitlab.ts` | review delivery to a PR/MR |
| `test/` | unit, snapshot, fuzz and integration tests |
| `test/bench/bench.ts` | performance gates |

## Adding a key

1. Add the action to `ActionId` and `KEYMAP` in `src/ui/keymap.ts`.
2. Add an `EXTRA_ACTIONS` entry in `src/ui/help-model.ts` if it has no keymap row.
3. Handle the action in `runAction` in `src/app.tsx`.
4. Regenerate the README table: `bun run scripts/gen-keymap.ts` (or `--check`).
5. Add a test that the key is free, and a smoke step if it changes the screen.

Do not add a second dispatch path. Remapping must keep working.

## Style

- TypeScript strict. Explicit parameter and return types. No `any` in new code.
- Pure logic in modules with no JSX; UI receives props.
- Follow the existing file's patterns. Do not reformat unrelated code.
- No comments unless they explain **why**; never remove an existing comment.
- Errors name the failing call, the input, and the next action.
- No new dependency without a reason in the PR.

## Commits and PRs

Conventional commits: `type(scope): subject`. Types: `feat`, `fix`, `refactor`,
`test`, `docs`, `style`, `perf`, `chore`, `ci`.

One purpose per commit. Tests land with the fix. Add a body line:

```
Why: <one sentence naming the request>
```

A PR should say what changed, how it was tested (paste the red step), and what
is still unverified. Screenshots are not useful for a TUI; a smoke transcript is.

## Security

Never commit `.env*`, keys, sessions or tokens. Diff text is untrusted: it is
stripped of control sequences before display and redacted before it is sent to an
agent. See [SECURITY.md](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the MIT
License (see [LICENSE](LICENSE)).
