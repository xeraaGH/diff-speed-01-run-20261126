[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/xeraaGH/diff-speed-01-run-20261126/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/xeraaGH/diff-speed-01-run-20261126/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

# Diff Speed — plain compact Myers

An exact Myers diff that is fast: a plain compact Myers implementation with row-frontier compression, about 4.7x faster than the house baseline on the practice set (265–318 ms vs 1274–1465 ms). Verified exact — 1040/1040 fuzz cases pass and 4/4 practice instances are byte-identical.

Bounty: https://make.fun/c/diff-speed-01-run-20261126

## Run it

The entry is `main.ts` (Node 22). It runs the solver over the input instances and writes the diffs to the output directory.

## Layout

- `solve.js` — the plain compact Myers diff (exact, deterministic)
- `main.ts` — entry point, runs the solver and writes the outputs
