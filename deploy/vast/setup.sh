#!/usr/bin/env bash
# Runs ON the Vast instance (image vllm/vllm-openai:qwen4), from the repo root.
# Installs Node and the harness deps. vLLM is already in the image.
set -euo pipefail
cd "$(dirname "$0")/../.."
if ! command -v node >/dev/null || [[ "$(node -v | cut -c2- | cut -d. -f1)" -lt 20 ]]; then
  apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
npm ci --omit=dev --ignore-scripts --silent
mkdir -p bench/results logs
echo "setup done: node $(node -v), vllm $(python3 -c 'import vllm; print(vllm.__version__)' 2>/dev/null || echo '?')"
