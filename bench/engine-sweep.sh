#!/usr/bin/env bash
# Round-robin of engine bots across depth (1, 2) and randomness (tau, and pick=best),
# with the Tactical bot as an anchor (Opus 5.5 medium went 3-0-1 against it).
# The engine is CPU-bound and Node is single-threaded, so the schedule is split across
# SHARDS separate processes and merged at the end.
#
#   bench/engine-sweep.sh [out_dir]
#   SHARDS=10 GAMES_PER_PAIR=4 VARIANT=skirmish TAUS="0.25 0.5 1 2" DEPTHS="1 2" bench/engine-sweep.sh
#   ENGINE_OPTS=":draws=lead" DEPTHS=2 ANCHOR=0 bench/engine-sweep.sh   # draw-aware engines
set -euo pipefail
cd "$(dirname "$0")/.."

OUT=${1:-bench/results/engine-sweep-$(date +%Y%m%d-%H%M%S)}
SHARDS=${SHARDS:-10}
GAMES_PER_PAIR=${GAMES_PER_PAIR:-4}
VARIANT=${VARIANT:-skirmish}
MAX_TURNS=${MAX_TURNS:-300}
SEED=${SEED:-7}
TAUS=${TAUS:-"0.25 0.5 1 2"}
DEPTHS=${DEPTHS:-"1 2"}
ANCHOR=${ANCHOR:-1}
ENGINE_OPTS=${ENGINE_OPTS:-}   # appended to every engine spec, e.g. ":draws=lead"

AGENTS=()
for d in $DEPTHS; do
  for t in $TAUS; do AGENTS+=(--agent "engine:depth=$d:tau=$t$ENGINE_OPTS" --name "E$d tau=$t"); done
  AGENTS+=(--agent "engine:depth=$d:tau=1:pick=best$ENGINE_OPTS" --name "E$d best")
done
[ "$ANCHOR" = 1 ] && AGENTS+=(--agent "tactical:temp=0.45" --name "Tactical")

COMMON=(--games-per-pair "$GAMES_PER_PAIR" --variant "$VARIANT" --max-turns "$MAX_TURNS" --seed "$SEED" --concurrency 1)
mkdir -p "$OUT"
echo "Engine sweep -> $OUT ($SHARDS shards)"

pids=()
for ((k = 0; k < SHARDS; k++)); do
  node bench/tournament.js "${AGENTS[@]}" "${COMMON[@]}" --shard "$k/$SHARDS" --out "$OUT/shard-$k" > "$OUT/shard-$k.log" 2>&1 &
  pids+=($!)
done
fail=0
for p in "${pids[@]}"; do wait "$p" || fail=1; done
[ "$fail" = 0 ] || { echo "A shard failed; see $OUT/shard-*.log"; exit 1; }

cat "$OUT"/shard-*/games.jsonl > "$OUT/all-shards.jsonl"
node bench/tournament.js "${AGENTS[@]}" "${COMMON[@]}" --resume-from "$OUT/all-shards.jsonl" --out "$OUT" > "$OUT/merge.log" 2>&1
node bench/draws.js "$OUT/games.jsonl" > "$OUT/draws.md"
echo "Done: $OUT/report.md"
