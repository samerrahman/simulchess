# Model catalog for one 80 GB H100. Sourced by up.sh and play.sh.
# Each entry: HF repo | vLLM args | GPU memory fraction | extra bench spec params
# "GPU fraction" is what this model's vLLM server may use; two servers must sum to <= 0.92.
# VERIFY = repo name not confirmed; check huggingface.co before your first run.

declare -A REPO ARGS FRAC SPEC NOTE

# Qwen4 35B-A3B, FP8 (MoE, ~3B active). Maxim: 1006 (high). Dubesor: 957.
# Its 20 GB n-gram embedding table is kept in pinned host RAM, so the box needs ~40 GB+ system RAM.
REPO[qwen4-35b]="Qwen/Qwen4-35B-A3B-FP8"
ARGS[qwen4-35b]="--reasoning-parser qwen4 --kv-cache-dtype fp8 --max-model-len 32768"
FRAC[qwen4-35b]=0.50
SPEC[qwen4-35b]="temp=0.6:maxTokens=16000"
NOTE[qwen4-35b]="strongest open model on Maxim that fits"

# Qwen 3.8 27B dense, quantized to FP8 on load (~28 GB). Maxim: 846 (4-bit). Dubesor: 1118.
REPO[qwen3.8-27b]="Qwen/Qwen3.8-27B"
ARGS[qwen3.8-27b]="--quantization fp8 --reasoning-parser qwen3 --kv-cache-dtype fp8 --max-model-len 32768"
FRAC[qwen3.8-27b]=0.42
SPEC[qwen3.8-27b]="temp=0.6:maxTokens=16000"
NOTE[qwen3.8-27b]="strongest on Dubesor of this size"

# Qwen 3.6 27B dense, FP8 on load. Maxim: 270 (4-bit). Dubesor: 749.  VERIFY repo name.
REPO[qwen3.6-27b]="Qwen/Qwen3.6-27B"
ARGS[qwen3.6-27b]="--quantization fp8 --reasoning-parser qwen3 --kv-cache-dtype fp8 --max-model-len 32768"
FRAC[qwen3.6-27b]=0.42
SPEC[qwen3.6-27b]="temp=0.6:maxTokens=16000"
NOTE[qwen3.6-27b]="older Qwen generation, same size (VERIFY repo)"

# gpt-oss-120b (MXFP4, ~63 GB). Dubesor: 844. Has a low/medium/high reasoning setting. Runs alone.
REPO[gpt-oss-120b]="openai/gpt-oss-120b"
ARGS[gpt-oss-120b]="--max-model-len 32768"
FRAC[gpt-oss-120b]=0.90
SPEC[gpt-oss-120b]="reasoning=high:maxTokens=16000"
NOTE[gpt-oss-120b]="reasoning-setting experiments; needs the GPU to itself"

# gpt-oss-20b (~14 GB). Dubesor: 870. Same reasoning setting, very cheap.
REPO[gpt-oss-20b]="openai/gpt-oss-20b"
ARGS[gpt-oss-20b]="--max-model-len 32768"
FRAC[gpt-oss-20b]=0.30
SPEC[gpt-oss-20b]="reasoning=high:maxTokens=16000"
NOTE[gpt-oss-20b]="small, pairs with anything"

# Gemma 4 31B dense, FP8 on load. Dubesor: 783.  VERIFY repo name.
REPO[gemma4-31b]="google/gemma-4-31b-it"
ARGS[gemma4-31b]="--quantization fp8 --kv-cache-dtype fp8 --max-model-len 32768"
FRAC[gemma4-31b]=0.45
SPEC[gemma4-31b]="temp=0.7:maxTokens=16000"
NOTE[gemma4-31b]="non-Qwen comparison (VERIFY repo)"
