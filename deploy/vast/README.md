# SimulChess on a Vast.ai H100

Vast instances are Docker containers, so this path runs vLLM and the harness directly on the
instance instead of using `deploy/h100/docker-compose.yml`. Model settings are shared with
`deploy/h100/models.sh`.

## Instance

- Image: `vllm/vllm-openai:qwen4` (launch mode: SSH)
- 1× H100 80 GB, 64 GB+ RAM, 200 GB+ disk
- Optional env: `HF_TOKEN` (only needed for gated models like Gemma)

## On the instance

```bash
git clone https://github.com/samerrahman/simulchess-agents.git && cd simulchess-agents
deploy/vast/setup.sh                                 # installs Node + harness deps
deploy/vast/serve.sh qwen4-35b qwen3.8-27b           # starts both models (first run downloads ~70 GB)
deploy/vast/play.sh qwen4-35b qwen3.8-27b --games 4  # smoke test + speed check
deploy/vast/phase1.sh                                # 5 modes x 20 games, vs engine, then grading
```

Use `tmux` (or `nohup`) for long runs so a dropped SSH connection doesn't stop them.

## Copy results back and stop paying

```bash
scp -P <port> -r root@<host>:simulchess-agents/bench/results ./bench/
vastai destroy instance <id>      # stopping still bills for disk; destroy ends billing
```
