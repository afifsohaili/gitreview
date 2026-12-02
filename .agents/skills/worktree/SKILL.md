---
name: worktree
description: Create, use and tear down one git worktree per phase for parallel subagent work. Use before spawning any subagent that writes code.
---

# Worktree

One phase, one worktree, one branch, one commit. The integrator's checkout is
never written by a subagent.

## Create

```sh
cd /Users/afifsohaili/Projects/gitreview
git worktree add .worktrees/<id> -b <wave>/<id>-<slug> main
ln -s "$PWD/node_modules" ".worktrees/<id>/node_modules"
```

Slug is lowercase and hyphenated. Branch is `wave<N>/<NN>-<slug>`.

## Slots

Five concurrent worktrees. A wave is five phases. The sixth waits.

## Rules

- `cd` into the worktree before any read or write. Do not edit the main checkout.
- Never `git push`. Never merge into main from inside a worktree.
- Commit on the worktree branch with the `/commit` shape:
  `type(scope): subject`, body line `Why: <one sentence>`, then the phase report.
- Report the branch, SHA, gate results and wiring notes back to the integrator.

## Tear down

Only after the integrator has merged the branch and run the merge gate:

```sh
git worktree remove .worktrees/<id>
git branch -d <wave>/<id>-<slug>
```

A failed gate keeps the worktree so the agent can fix it.
