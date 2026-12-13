#!/usr/bin/env bash
# Start one or two models on the GPU:  ./up.sh qwen4-35b [qwen3.8-27b]
set -euo pipefail
cd "$(dirname "$0")"; source models.sh
A=${1:?usage: ./up.sh <model-a> [model-b]   (models: ${!REPO[*]})}; B=${2:-}
for m in "$A" $B; do [[ -n "${REPO[$m]:-}" ]] || { echo "Unknown model '$m'. Options: ${!REPO[*]}"; exit 1; }; done
if [[ -n "$B" ]]; then
  total=$(python3 -c "print(${FRAC[$A]} + ${FRAC[$B]})")
  python3 -c "import sys; sys.exit(0 if ${FRAC[$A]} + ${FRAC[$B]} <= 0.92 else 1)" || { echo "$A + $B need $total of the GPU (max 0.92). Pick a smaller pair."; exit 1; }
fi
{ echo "REPO_A=${REPO[$A]}"; echo "NAME_A=$A"; echo "FRAC_A=${FRAC[$A]}"; echo "ARGS_A=${ARGS[$A]}"
  echo "REPO_B=${REPO[${B:-$A}]}"; echo "NAME_B=${B:-$A}"; echo "FRAC_B=${FRAC[${B:-$A}]}"; echo "ARGS_B=${ARGS[${B:-$A}]}"
  echo "HF_TOKEN=${HF_TOKEN:-}"; echo "VLLM_IMAGE=${VLLM_IMAGE:-vllm/vllm-openai:qwen4}"; } > .env
docker compose down --remove-orphans >/dev/null 2>&1 || true
if [[ -n "$B" ]]; then docker compose --profile two up -d slot-a slot-b; else docker compose up -d slot-a; fi
echo "Waiting for servers (first start downloads weights; can take 10-30 min)..."
for port in 8001 $([[ -n "$B" ]] && echo 8002); do
  until curl -sf "http://localhost:$port/health" >/dev/null; do sleep 10; done; echo "  port $port ready"
done
echo "Slot A: $A on :8001$([[ -n "$B" ]] && echo ", slot B: $B on :8002")"
