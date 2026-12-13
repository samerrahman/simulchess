# SimulChess ♟️⚡

Real-time simultaneous multiplayer chess with collision mechanics, rated matchmaking, and an account system.

**[🎮 Play Online](https://simulchess-daf26.web.app)**

---

## ⚡ How It Works

- **Simultaneous Turns**: Both players plan and lock in moves secretly at the same time.
- **Simultaneous Resolution**: Moves resolve at the exact same moment.
- **Collisions**: Pieces that target the same square or cross paths head-on **both explode**.
- **Win Condition**: Capture the enemy King. (No checks or checkmates).

---

## ✨ Features

- **Live Multiplayer**: Public matchmaking queue and private room codes via Firebase.
- **Showdown-Style Accounts**: Play immediately without a password, or register anytime to permanently save your Elo progress.
- **Hall of Fame**: Elo-rated leaderboard for registered accounts ($K=32$).
- **Smooth Board Animations**: Jitter-free LERP piece gliding on move resolution.
- **Fast Controls**: Drag-and-drop, click-to-move, and <kbd>Esc</kbd> to unlock your move.

---

## 🛠️ Tech Stack

- **Frontend**: React 19, Vite
- **Backend**: Firebase Realtime Database & Auth
- **Engine**: chess.js

---

## 🚀 Quickstart

```bash
git clone https://github.com/samerrahman/simulchess.git
cd simulchess
npm install
npm run dev
```

---

## 🤖 Agent Benchmark

This repo also includes a harness for having language models play SimulChess against each other.

- **Write-up:** [What happens when language models play simultaneous chess](https://samerrahman.github.io/simulchess/)
- **Harness:** `bench/run.js` plays matches with Claude, Gemini, OpenAI, or any OpenAI-compatible server (vLLM, Ollama), using the game's real rules engine. See [`bench/README.md`](bench/README.md).
- **Move grader:** `bench/grade.js` scores every move by regret, the material it gives up compared with the best move against a near-optimal opponent, looking one or two turns ahead.
- **Prompt modes:** `--mode baseline | human | assisted | coached | lean` change what both players see (legal-move list, history, engine hints, strategy notes, written reasoning).
- **Open models on one GPU:** [`deploy/h100/`](deploy/h100/) has a Docker setup that serves Qwen, gpt-oss, and Gemma models with vLLM and runs the experiments.

```bash
npm install
npm run bench -- --agent-a tactical --agent-b random --games 10 --variant skirmish   # no API keys needed
node bench/grade.js bench/results/<run>/games.jsonl --depth 2                          # grade the moves
```

---

## 📄 License

MIT
