#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './env.js';
import { uploadToWandb } from './wandb.js';
import { createAgent, listAvailableAgents } from './agents/index.js';
import { runMatch } from './engine.js';
import {
  generateRoundRobinSchedule,
  computeTournamentSummary,
  formatTournamentConsoleSummary,
  formatTournamentMarkdownReport,
} from './stats.js';

function printHelp() {
  console.log(`
SimulChess Round-Robin Tournament Runner

Usage:
  node bench/tournament.js --agent <spec> [--name <label>] --agent <spec> [--name <label>] ... [options]

Options:
  --agent <spec>            Add a participant (repeatable; at least 2 required)
  --name <label>            Optional display label for the preceding --agent
  --games-per-pair <n>      Games played between each unordered pair (default: 2)
  --variant <name>          Board variant: standard | skirmish (default: skirmish)
  --max-turns <n>           Turn cap before draw (0 = unlimited, default: 150)
  --no-turn-limit           Play until king capture, repetition, or 50-move draw
  --concurrency <n>         Parallel games in flight (default: 2)
  --seed <n>                Base deterministic PRNG seed (default: 42)
  --max-retries <n>         Retries on invalid LLM JSON/illegal move (default: 2)
  --on-illegal <mode>       forfeit | random (default: forfeit)
  --no-legal-moves          Omit legal moves list from LLM prompt
  --timeout-ms <n>          Per-API-call timeout in ms (default: 90000)
  --resume-from <file>      Reuse non-error games from an existing games.jsonl
  --shard <k/n>             Play only scheduled games with index % n == k (0-based), so
                            n processes can split a CPU-bound tournament. Merge the shards'
                            games.jsonl files and rerun with --resume-from for the full report.
  --out <dir>               Output directory (default: bench/results/tournament-<timestamp>)
  --wandb                   Log tournament metrics, tables, and artifacts to Weights & Biases
  --wandb-project <name>    W&B project (default: WANDB_PROJECT or simulchess-bench)
  --wandb-entity <name>     W&B entity/team (default: WANDB_ENTITY)
  --wandb-name <name>       W&B run display name
  --wandb-tags <csv>        Comma-separated W&B tags
  --wandb-group <name>      W&B run group
  --verbose                 Print turn-by-turn summaries per game
  --help, -h                Show this help

Available Agent Specs:
  ${listAvailableAgents().join('\n  ')}
`);
}

function parseArgs(argv) {
  const opts = {
    agentEntries: [],
    gamesPerPair: 2,
    variant: 'skirmish',
    maxTurns: 150,
    concurrency: 2,
    seed: 42,
    maxRetries: 2,
    onIllegal: 'forfeit',
    includeLegalMoves: true,
    timeoutMs: 90000,
    resumeFrom: null,
    shard: null,
    out: null,
    wandb: false,
    wandbProject: null,
    wandbEntity: null,
    wandbName: null,
    wandbTags: '',
    wandbGroup: null,
    verbose: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    switch (arg) {
      case '--help':
      case '-h':
        opts.help = true;
        break;
      case '--agent':
        if (!next) throw new Error('--agent requires a spec value');
        opts.agentEntries.push({ spec: next, name: null });
        i++;
        break;
      case '--name':
        if (!next) throw new Error('--name requires a label value');
        if (opts.agentEntries.length === 0) {
          throw new Error('--name must follow an --agent <spec> argument');
        }
        opts.agentEntries[opts.agentEntries.length - 1].name = next;
        i++;
        break;
      case '--games-per-pair':
        opts.gamesPerPair = Math.max(1, parseInt(next, 10));
        i++;
        break;
      case '--variant':
        opts.variant = next;
        i++;
        break;
      case '--max-turns':
        opts.maxTurns = Math.max(0, parseInt(next, 10));
        i++;
        break;
      case '--no-turn-limit':
        opts.maxTurns = 0;
        break;
      case '--concurrency':
        opts.concurrency = Math.max(1, parseInt(next, 10));
        i++;
        break;
      case '--seed':
        opts.seed = parseInt(next, 10);
        i++;
        break;
      case '--max-retries':
        opts.maxRetries = Math.max(0, parseInt(next, 10));
        i++;
        break;
      case '--on-illegal':
        opts.onIllegal = next;
        i++;
        break;
      case '--no-legal-moves':
        opts.includeLegalMoves = false;
        break;
      case '--timeout-ms':
        opts.timeoutMs = Math.max(1000, parseInt(next, 10));
        i++;
        break;
      case '--shard': {
        const m = /^(\d+)\/(\d+)$/.exec(next || '');
        if (!m || Number(m[1]) >= Number(m[2])) throw new Error('--shard expects k/n with 0 <= k < n, e.g. 0/4');
        opts.shard = { k: Number(m[1]), n: Number(m[2]) };
        i++;
        break;
      }
      case '--resume-from':
        opts.resumeFrom = next;
        i++;
        break;
      case '--out':
        opts.out = next;
        i++;
        break;
      case '--wandb':
        opts.wandb = true;
        break;
      case '--wandb-project':
        opts.wandbProject = next;
        i++;
        break;
      case '--wandb-entity':
        opts.wandbEntity = next;
        i++;
        break;
      case '--wandb-name':
        opts.wandbName = next;
        i++;
        break;
      case '--wandb-tags':
        opts.wandbTags = next;
        i++;
        break;
      case '--wandb-group':
        opts.wandbGroup = next;
        i++;
        break;
      case '--verbose':
        opts.verbose = true;
        break;
      default:
        throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

function disambiguateNames(agents) {
  const counts = new Map();
  for (const agent of agents) {
    counts.set(agent.name, (counts.get(agent.name) || 0) + 1);
  }
  const seen = new Map();
  for (const agent of agents) {
    if ((counts.get(agent.name) || 0) <= 1) continue;
    const idx = (seen.get(agent.name) || 0) + 1;
    seen.set(agent.name, idx);
    agent.name = `${agent.name} (${idx})`;
  }
}

async function main() {
  loadEnv();

  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (opts.agentEntries.length < 2) {
    console.error('Configuration error: pass at least 2 participants via --agent <spec>.');
    process.exit(1);
  }

  if (opts.wandb && !process.env.WANDB_API_KEY) {
    console.error('Configuration error: --wandb requires WANDB_API_KEY in environment or .env.local.');
    process.exit(1);
  }

  if (!['standard', 'skirmish'].includes(opts.variant)) {
    console.error(`Invalid --variant "${opts.variant}". Must be "standard" or "skirmish".`);
    process.exit(1);
  }

  if (!['forfeit', 'random'].includes(opts.onIllegal)) {
    console.error(`Invalid --on-illegal "${opts.onIllegal}". Must be "forfeit" or "random".`);
    process.exit(1);
  }

  const agents = [];
  try {
    for (const entry of opts.agentEntries) {
      const agent = createAgent(entry.spec, {
        name: entry.name,
        maxRetries: opts.maxRetries,
        timeoutMs: opts.timeoutMs,
      });
      agent.validateConfig();
      agents.push(agent);
    }
  } catch (err) {
    console.error(`Configuration error: ${err.message}`);
    process.exit(1);
  }

  disambiguateNames(agents);

  const schedule = generateRoundRobinSchedule(agents, opts.gamesPerPair);
  const totalGames = schedule.length;

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.resolve(opts.out || path.join('bench', 'results', `tournament-${timestamp}`));
  fs.mkdirSync(outDir, { recursive: true });

  const gamesLogPath = path.join(outDir, 'games.jsonl');
  const summaryPath = path.join(outDir, 'summary.json');
  const reportPath = path.join(outDir, 'report.md');

  console.log(`Starting SimulChess Round-Robin Tournament (${agents.length} models, ${totalGames} games)`);
  console.log(`Participants: ${agents.map((a) => a.name).join(' | ')}`);
  console.log(`Variant=${opts.variant} | Games/Pair=${opts.gamesPerPair} | MaxTurns=${opts.maxTurns} | Concurrency=${opts.concurrency} | Seed=${opts.seed} | Output=${outDir}`);

  const results = new Array(totalGames);
  let reusedCount = 0;

  if (opts.resumeFrom && fs.existsSync(opts.resumeFrom)) {
    const rawLines = fs.readFileSync(opts.resumeFrom, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of rawLines) {
      let g;
      try {
        g = JSON.parse(line);
      } catch {
        continue;
      }
      if (!g || g.finishReason === 'api_error') continue;

      const slotIdx = schedule.findIndex((slot, idx) => {
        if (results[idx]) return false;
        const w = agents[slot.whiteIndex];
        const b = agents[slot.blackIndex];
        return (
          g.white?.name === w.name &&
          g.white?.spec === w.spec &&
          g.black?.name === b.name &&
          g.black?.spec === b.spec
        );
      });

      if (slotIdx !== -1) {
        const slot = schedule[slotIdx];
        results[slotIdx] = {
          ...g,
          gameIndex: slot.gameIndex,
          round: slot.round,
          cycle: slot.cycle,
        };
        reusedCount += 1;
      }
    }
  }

  let nextIdx = 0;

  function checkpointGames() {
    const completed = results.filter(Boolean).sort((a, b) => a.gameIndex - b.gameIndex);
    if (completed.length > 0) {
      fs.writeFileSync(gamesLogPath, completed.map((g) => JSON.stringify(g)).join('\n') + '\n', 'utf8');
    }
  }

  if (reusedCount > 0) {
    checkpointGames();
    console.log(`Reused ${reusedCount}/${totalGames} completed non-error game(s) from ${opts.resumeFrom}; ${totalGames - reusedCount} remaining.`);
  }

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= totalGames) break;
      if (results[idx]) continue;
      if (opts.shard && idx % opts.shard.n !== opts.shard.k) continue;

      const slot = schedule[idx];
      const whiteAgent = agents[slot.whiteIndex];
      const blackAgent = agents[slot.blackIndex];

      const gameRecord = await runMatch({
        gameIndex: slot.gameIndex,
        whiteAgent,
        blackAgent,
        variant: opts.variant,
        maxTurns: opts.maxTurns,
        seed: opts.seed,
        includeLegalMoves: opts.includeLegalMoves,
        onIllegal: opts.onIllegal,
      });

      results[idx] = { ...gameRecord, round: slot.round, cycle: slot.cycle };
      checkpointGames();

      const winnerLabel = gameRecord.winner === 'w'
        ? `${whiteAgent.name} (W)`
        : gameRecord.winner === 'b'
        ? `${blackAgent.name} (B)`
        : 'Draw';

      console.log(
        `[Game ${String(slot.gameIndex).padStart(String(totalGames).length, ' ')}/${totalGames}] ` +
        `W=${whiteAgent.name} vs B=${blackAgent.name} -> ${winnerLabel} ` +
        `(${gameRecord.finishReason}, ${gameRecord.turnsPlayed} turns, ${gameRecord.durationMs}ms)`,
      );

      if (opts.verbose) {
        for (const h of gameRecord.history) {
          const evts = h.events.length > 0 ? ` [${h.events.map((e) => e.message).join('; ')}]` : '';
          console.log(`    #${h.turn}: W=${h.whiteUci} B=${h.blackUci}${evts}`);
        }
      }
    }
  }

  const workerCount = Math.min(opts.concurrency, totalGames);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const finalGames = results.filter(Boolean).sort((a, b) => a.gameIndex - b.gameIndex);
  fs.writeFileSync(gamesLogPath, finalGames.map((g) => JSON.stringify(g)).join('\n') + '\n', 'utf8');

  const configSummary = {
    mode: 'tournament',
    agents: agents.map((a) => ({ name: a.name, spec: a.spec })),
    gamesPerPair: opts.gamesPerPair,
    variant: opts.variant,
    games: totalGames,
    maxTurns: opts.maxTurns,
    concurrency: opts.concurrency,
    seed: opts.seed,
    onIllegal: opts.onIllegal,
    ...(opts.shard ? { shard: `${opts.shard.k}/${opts.shard.n}` } : {}),
  };

  const summary = computeTournamentSummary(configSummary, finalGames);
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');
  fs.writeFileSync(reportPath, formatTournamentMarkdownReport(summary), 'utf8');

  console.log(formatTournamentConsoleSummary(summary));
  console.log(`Saved artifacts:\n  - ${summaryPath}\n  - ${reportPath}\n  - ${gamesLogPath}`);

  if (opts.wandb) {
    console.log('Uploading tournament run to Weights & Biases...');
    const wbRes = uploadToWandb({
      outDir,
      project: opts.wandbProject,
      entity: opts.wandbEntity,
      runName: opts.wandbName,
      tags: opts.wandbTags,
      group: opts.wandbGroup,
    });

    if (!wbRes.ok) {
      console.error('W&B logging failed:');
      if (wbRes.stderr) console.error(wbRes.stderr.trim());
      if (wbRes.stdout) console.error(wbRes.stdout.trim());
      process.exit(wbRes.status || 1);
    }

    if (wbRes.runUrl) {
      console.log(`W&B Run URL: ${wbRes.runUrl}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
