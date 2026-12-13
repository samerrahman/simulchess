#!/usr/bin/env bash
# Runs ON the instance. Start one or two models as background vLLM servers:
#   ./serve.sh qwen4-35b [qwen3.8-27b]      (slot A on :8001, slot B on :8002)
#   ./serve.sh stop
set -euo pipefail
cd "$(dirname "$0")"; ROOT=$(cd ../.. && pwd); source ../h100/models.sh
mkdir -p "$ROOT/logs"
if [[ "${1:-}" == "stop" ]]; then pkill -f "vllm serve" || true; echo stopped; exit 0; fi
A=${1:?usage: ./serve.sh <model-a> [model-b] | stop   (models: ${!REPO[*]})}; B=${2:-}
for m in "$A" $B; do [[ -n "${REPO[$m]:-}" ]] || { echo "Unknown model '$m'"; exit 1; }; done
if [[ -n "$B" ]]; then python3 -c "import sys; sys.exit(0 if ${FRAC[$A]} + ${FRAC[$B]} <= 0.92 else 1)" || { echo "$A + $B don't fit together"; exit 1; }; fi
pkill -f "vllm serve" || true; sleep 3
start() { # name port
  nohup vllm serve "${REPO[$1]}" --served-model-name "$1" --gpu-memory-utilization "${FRAC[$1]}" \
    --host 0.0.0.0 --port "$2" ${ARGS[$1]} > "$ROOT/logs/vllm-$1.log" 2>&1 &
  echo "starting $1 on :$2 (log: logs/vllm-$1.log)"
}
start "$A" 8001
# Start the second server after the first has claimed its memory, so they don't race.
if [[ -n "$B" ]]; then
  until curl -sf localhost:8001/health >/dev/null; do sleep 10; pgrep -f "vllm serve" >/dev/null || { echo "slot A died; see logs/vllm-$A.log"; tail -20 "$ROOT/logs/vllm-$A.log"; exit 1; }; done
  start "$B" 8002
fi
for port in 8001 $([[ -n "$B" ]] && echo 8002); do
  until curl -sf "localhost:$port/health" >/dev/null; do sleep 10; done; echo "  :$port ready"
done
printf 'SLOT_A=%s\nSLOT_B=%s\n' "$A" "${B:-}" > "$ROOT/logs/slots.env"
