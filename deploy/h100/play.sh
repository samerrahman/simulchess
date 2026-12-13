#!/usr/bin/env bash
# Play a match between the running models (or one model against itself / a bot).
#   ./play.sh <model-a> <model-b|bot> [harness flags...]
#   ./play.sh qwen4-35b qwen3.8-27b --mode assisted --games 20 --variant skirmish
#   ./play.sh qwen4-35b qwen4-35b --mode human --games 20        # mirror match
#   ./play.sh qwen4-35b tactical --games 10                      # vs a built-in bot
set -euo pipefail
cd "$(dirname "$0")"; source models.sh; source .env
A=${1:?usage: ./play.sh <model-a> <model-b|bot> [flags]}; B=${2:?}; shift 2
spec() { # model name -> harness spec pointing at whichever slot serves it
  local m=$1
  if [[ -z "${REPO[$m]:-}" ]]; then echo "$m"; return; fi   # random / capture / tactical bots
  local port; if [[ "$m" == "$NAME_A" ]]; then port=8001; elif [[ "$m" == "$NAME_B" ]]; then port=8002; else echo "Model $m isn't running; ./up.sh it first" >&2; exit 1; fi
  echo "openai:$m:baseUrl=http://localhost:$port/v1:${SPEC[$m]}"
}
SA=$(spec "$A"); SB=$(spec "$B")
OUT="bench/results/$(date +%Y%m%d-%H%M%S)-$A-vs-$B"
docker compose --profile bench run --rm bench bench/run.js \
  --agent-a "$SA" --name-a "$A" --agent-b "$SB" --name-b "$B" \
  --variant skirmish --no-turn-limit --timeout-ms 600000 --concurrency 8 --out "$OUT" "$@"
