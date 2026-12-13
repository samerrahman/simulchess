#!/usr/bin/env bash
# First GPU session: all five modes for one pairing, 20 games each (100 games).
#   ./up.sh qwen4-35b qwen3.8-27b && ./phase1.sh
set -euo pipefail
cd "$(dirname "$0")"
A=${A:-qwen4-35b}; B=${B:-qwen3.8-27b}; GAMES=${GAMES:-20}
for mode in baseline human assisted coached lean; do
  echo "=== $mode ==="; ./play.sh "$A" "$B" --mode "$mode" --games "$GAMES" --seed 500 "$@"
done
docker compose --profile bench run --rm bench bench/grade.js --depth 2 bench/results/*-"$A"-vs-"$B"/games.jsonl --out bench/results/phase1-graded
