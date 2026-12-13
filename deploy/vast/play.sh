#!/usr/bin/env bash
# Runs ON the instance. Same interface as deploy/h100/play.sh, without Docker.
#   ./play.sh qwen4-35b qwen3.8-27b --mode assisted --games 20
#   ./play.sh qwen4-35b engine:depth=2 --games 20
set -euo pipefail
cd "$(dirname "$0")"; ROOT=$(cd ../.. && pwd); source ../h100/models.sh; source "$ROOT/logs/slots.env"
A=${1:?usage: ./play.sh <model-a> <model-b|bot> [flags]}; B=${2:?}; shift 2
spec() {
  local m=$1
  if [[ -z "${REPO[$m]:-}" ]]; then echo "$m"; return; fi
  local port; if [[ "$m" == "$SLOT_A" ]]; then port=8001; elif [[ "$m" == "$SLOT_B" ]]; then port=8002; else echo "Model $m isn't being served" >&2; exit 1; fi
  echo "openai:$m:baseUrl=http://localhost:$port/v1:${SPEC[$m]}"
}
label() { [[ -n "${REPO[$1]:-}" ]] && echo "$1" || echo "${1//:/-}"; }
OUT="bench/results/$(date +%Y%m%d-%H%M%S)-$(label "$A")-vs-$(label "$B")"
cd "$ROOT" && node bench/run.js --agent-a "$(spec "$A")" --name-a "$(label "$A")" --agent-b "$(spec "$B")" --name-b "$(label "$B")" \
  --variant skirmish --no-turn-limit --timeout-ms 600000 --concurrency 8 --out "$OUT" "$@"
