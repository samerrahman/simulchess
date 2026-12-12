# SimulChess Agent Benchmark Harness

Zero-dependency local benchmark runner for pitting LLM agents and stochastic baseline players against each other using the exact SimulChess rules engine (`src/gameLogic.js`) and Glicko-2 rating math (`src/glicko2.js`).

## Quick Test (No API Keys Required)

Run seeded stochastic agents against each other right away:

```bash
npm run bench -- --agent-a tactical:temp=0.4 --agent-b random --games 20 --variant skirmish --concurrency 4
```

Replay any game turn-by-turn from the generated `games.jsonl`:

```bash
npm run bench:replay -- bench/results/<timestamp>/games.jsonl --game 1 --show-reasoning
```

## Benchmarking LLMs (e.g. Opus 5.5 vs Gemini Carbon)

Store API keys in gitignored `.env.local` (see `.env.example`) or export them in your shell (never hardcode them):

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
export GEMINI_API_KEY="AIza..."

npm run bench -- \
  --agent-a anthropic:claude-opus-5-5 --name-a "Opus 5.5" \
  --agent-b gemini:gemini-carbon --name-b "Gemini Carbon" \
  --games 10 \
  --variant skirmish \
  --concurrency 2 \
  --wandb
```

## Weights & Biases Tracking

Pass `--wandb` (with `WANDB_API_KEY` in `.env.local` or env) to automatically log:
- Per-game Glicko-2 rating progression, cumulative score %, turns, combat events, latencies, and token counts
- Full `games` `wandb.Table` with per-game outcomes, opening moves, and timing
- Summary metrics (`agent_a_score_pct`, `agent_a_elo_diff`, `agent_a_final_glicko2`, `agent_b_final_glicko2`, etc.)
- `summary.json`, `report.md`, and `games.jsonl` uploaded as a `benchmark-results` Artifact

Optional flags: `--wandb-project`, `--wandb-entity`, `--wandb-name`, `--wandb-tags`, `--wandb-group`.

You can also upload an existing local benchmark directory retroactively:

```bash
npm run bench:wandb -- --dir bench/results/<timestamp>
```

### Supported Agent Specs

- `random` — Uniform random legal move selector (seeded).
- `capture[:temp=0.5]` — Capture/promotion-biased softmax policy.
- `tactical[:temp=0.45]` — Simultaneous-chess tactical heuristic policy (King safety, counter-ambush defenses, captures).
- `anthropic:<model>[:temp=0.2][:thinking=2048][:maxTokens=1024]` — Anthropic `/v1/messages` (`ANTHROPIC_API_KEY`).
- `gemini:<model>[:temp=0.2][:thinking=2048][:maxTokens=1024]` — Gemini `:generateContent` (`GEMINI_API_KEY` or `GOOGLE_API_KEY`).
- `openai:<model>[:temp=0.2][:reasoning=medium][:baseUrl=...]` — OpenAI-compatible Chat Completions (`OPENAI_API_KEY`).

## Output Artifacts

Each run creates a timestamped directory under `bench/results/<timestamp>/` containing:
- `summary.json` — Win/Loss/Draw split (overall & by color), 95% score confidence interval, Elo difference estimate, sequential Glicko-2 ratings, latency stats (avg/p50/p95), invalid-move/forfeit rates, and token usage.
- `report.md` — Clean Markdown summary report.
- `games.jsonl` — Full turn-by-turn game logs, events, latencies, and model reasoning.
