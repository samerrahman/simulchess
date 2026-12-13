#!/usr/bin/env bash
# Runs ON the instance after ./serve.sh qwen4-35b qwen3.8-27b
# All five modes for the pairing, then each model vs the two-turn engine, then grading.
set -euo pipefail
cd "$(dirname "$0")"; ROOT=$(cd ../.. && pwd)
A=${A:-qwen4-35b}; B=${B:-qwen3.8-27b}; GAMES=${GAMES:-20}
for mode in baseline human assisted coached lean; do
  echo "=== $mode ==="; ./play.sh "$A" "$B" --mode "$mode" --games "$GAMES" --seed 500 "$@"
done
for m in "$A" "$B"; do echo "=== $m vs engine-2 ==="; ./play.sh "$m" engine:depth=2 --games 10 --seed 600 "$@"; done
cd "$ROOT" && node bench/grade.js --depth 2 bench/results/2*/games.jsonl --out bench/results/phase1-graded
