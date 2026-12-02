#!/usr/bin/env bash
# Merge gate. Run from a worktree root. Exits non-zero on the first failure.
set -euo pipefail

echo "== typecheck"
bun run typecheck

echo "== tests"
bun test

echo "== benchmarks"
bun run test/bench/bench.ts --check

echo "== all gates passed"
