# SimulChess on one H100

Runs open-weight models with vLLM and plays them against each other with the repo's harness.
Two models can share the GPU at once ("slot A" on port 8001, "slot B" on port 8002).

## Requirements on the GPU box

- Linux with an 80 GB H100, NVIDIA driver, Docker with the NVIDIA container toolkit
  (most GPU rental images include these).
- About 40 GB of system RAM if you run Qwen4 35B-A3B (it keeps a 20 GB embedding table in host memory).
- About 150 GB of disk for model weights.
- A Hugging Face token (`export HF_TOKEN=...`) if a model is gated (Gemma is).

## Quick start

```bash
git clone https://github.com/samerrahman/simulchess-agents.git && cd simulchess-agents/deploy/h100
./up.sh qwen4-35b qwen3.8-27b          # start two models (first run downloads weights)
./play.sh qwen4-35b qwen3.8-27b --games 4 --mode baseline   # smoke test
./phase1.sh                             # all five modes, 20 games each, then grades them
```

Results land in `bench/results/` on the host. `bench/results/phase1-graded/` has per-move grades.
Copy them back with `scp -r <box>:simulchess-agents/bench/results ./bench/`.

## Models (`models.sh`)

| Key | Model | GPU share | Notes |
|---|---|---|---|
| `qwen4-35b` | Qwen4 35B-A3B FP8 | 0.50 | Best open model on Maxim that fits (1006) |
| `qwen3.8-27b` | Qwen 3.8 27B, FP8 on load | 0.42 | Best on Dubesor at this size (1118) |
| `qwen3.6-27b` | Qwen 3.6 27B, FP8 on load | 0.42 | Older generation, same size. Verify the repo name |
| `gpt-oss-120b` | gpt-oss-120b | 0.90 | Has a low/medium/high reasoning setting. Runs alone |
| `gpt-oss-20b` | gpt-oss-20b | 0.30 | Small; pairs with anything |
| `gemma4-31b` | Gemma 4 31B, FP8 on load | 0.45 | Non-Qwen comparison. Verify the repo name |

### What fits at once

The two GPU shares must add up to 0.92 or less (the rest is headroom).

| Pairing | Total | Fits? |
|---|---|---|
| qwen4-35b + qwen3.8-27b | 0.92 | Yes, tightly |
| qwen3.8-27b + qwen3.6-27b | 0.84 | Yes |
| any Qwen/Gemma + gpt-oss-20b | 0.72–0.80 | Yes |
| gpt-oss-120b + anything | > 0.92 | No, run it alone (mirror matches or vs bots) |
| three models | — | Only with 4-bit builds of the 27B models, which play weaker |

## Common commands

```bash
./up.sh gpt-oss-20b qwen3.8-27b                           # swap models (stops the old ones)
./play.sh qwen3.8-27b gpt-oss-20b --mode human --games 20
./play.sh gpt-oss-20b gpt-oss-20b --games 20             # mirror match
./play.sh qwen4-35b tactical --games 10                  # vs the built-in tactical bot
./play.sh qwen4-35b qwen3.8-27b --mode assisted --variant standard --games 10   # 8x8
docker compose logs -f slot-a                            # watch a server
docker compose down                                      # stop everything
```

Any harness flag works after the two model names (`--mode`, `--games`, `--variant`, `--calculator 1`, ...).
Each model's sampling settings (temperature or reasoning level, 16k output tokens) come from `SPEC` in `models.sh`.

## Notes

- The vLLM image is `vllm/vllm-openai:qwen4`, the image the vLLM team published for Qwen4.
  Override with `VLLM_IMAGE=vllm/vllm-openai:<version> ./up.sh ...` if you need a different one.
- Hopper GPUs don't support the NVFP4 KV cache from the Qwen4 recipe, so these settings use FP8.
- `--max-model-len 32768` is plenty: a turn prompt is ~2.5k tokens and thinking is capped at 16k.
- Without Docker: `uv venv && uv pip install vllm`, then run the same `vllm serve` commands from
  `models.sh` by hand, and point the harness at them with
  `openai:<name>:baseUrl=http://localhost:8001/v1:temp=0.6:maxTokens=16000`.
