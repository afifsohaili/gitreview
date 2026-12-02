#!/usr/bin/env bash
# Merge workstream branches one at a time, verifying after each.
# Usage: scripts/merge-wave.sh wave1/git-loader wave1/render-perf ...
# On a verification failure the merge is rolled back and the script stops.
set -euo pipefail

if [ -n "$(git status --porcelain)" ]; then
  echo "!! working tree is dirty; commit or stash before merging" >&2
  exit 1
fi

if [ "$#" -eq 0 ]; then
  echo "usage: scripts/merge-wave.sh <branch> [branch...]" >&2
  exit 2
fi

for branch in "$@"; do
  echo "== merge $branch"
  before=$(git rev-parse HEAD)
  if ! git merge --no-ff --no-edit "$branch"; then
    echo "!! conflict merging $branch; resolve by hand" >&2
    exit 1
  fi
  if ! ./scripts/verify.sh; then
    echo "!! verify failed after $branch; rolling back to $before" >&2
    git reset --hard "$before"
    exit 1
  fi
  echo "== $branch merged at $(git rev-parse --short HEAD)"
done

echo "== wave merged"
