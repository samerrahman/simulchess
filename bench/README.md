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
- `engine[:depth=2][:tau=1][:pick=sample|best][:draws=zero|lead]` — Equilibrium engine: solves each turn as a simultaneous zero-sum game over material (king = 100), 1 or 2 turns deep, and samples from the softmax equilibrium at temperature `tau`. `draws=lead` scores draws (mutual king capture, threefold repetition) as losing the current material lead. Strongest tested setting: `engine:depth=2:tau=0.25:draws=lead`.
- `anthropic:<model>[:temp=0.2][:thinking=2048][:maxTokens=1024]` — Anthropic `/v1/messages` (`ANTHROPIC_API_KEY`).
- `gemini:<model>[:temp=0.2][:thinking=2048][:maxTokens=1024]` — Gemini `:generateContent` (`GEMINI_API_KEY` or `GOOGLE_API_KEY`).
- `openai:<model>[:temp=0.2][:reasoning=medium][:baseUrl=...]` — OpenAI-compatible Chat Completions (`OPENAI_API_KEY`).

## Output Artifacts

Each run creates a timestamped directory under `bench/results/<timestamp>/` containing:
- `summary.json` — Win/Loss/Draw split (overall & by color), 95% score confidence interval, Elo difference estimate, sequential Glicko-2 ratings, latency stats (avg/p50/p95), invalid-move/forfeit rates, and token usage.
- `report.md` — Clean Markdown summary report.
- `games.jsonl` — Full turn-by-turn game logs, events, latencies, and model reasoning.

Reports include an **Unforced Draws** table: draws by repetition, the 50-move rule, the turn cap, or mutual king capture while the agent was at least 5 pawns of material ahead. Run it on any logs with `node bench/draws.js <games.jsonl...> [--threshold 5]`.

## Engine Sweeps (CPU-bound bots)

Engine bots are CPU-bound and Node is single-threaded, so `bench/engine-sweep.sh` splits a round robin across processes with `tournament.js --shard k/n` and merges the shards:

```bash
SHARDS=11 DEPTHS=2 ANCHOR=0 GAMES_PER_PAIR=120 bench/engine-sweep.sh bench/results/e2-ranking
ENGINE_OPTS=":draws=lead" SHARDS=11 DEPTHS=2 ANCHOR=0 GAMES_PER_PAIR=120 bench/engine-sweep.sh bench/results/e2-ranking-drawfix
```

Results from 1,200-game depth-2 round robins (skirmish, seed 11) are in `bench/results/e2-ranking/` and `bench/results/e2-ranking-drawfix/`: `tau=0.25` ranks first under both draw scorings; `draws=lead` raises decisive games from 43% to 63% and cuts unforced draws from 39% to 21% of games.
