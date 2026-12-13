#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './env.js';
import { uploadToWandb } from './wandb.js';
import { createAgent, listAvailableAgents } from './agents/index.js';
import { MODES, parsePromptFlags, resolvePromptOptions, describePromptOptions } from './prompt-modes.js';
import { runMatch } from './engine.js';
import {
  computeBenchmarkSummary,
  formatConsoleSummary,
  formatMarkdownReport,
} from './stats.js';

function printHelp() {
  console.log(`
SimulChess Agent Benchmark Runner

Usage:
  node bench/run.js --agent-a <spec> --agent-b <spec> [options]

Options:
  --agent-a <spec>          Agent A specification (default: tactical:temp=0.45)
  --agent-b <spec>          Agent B specification (default: random)
  --name-a <label>          Display label for Agent A
  --name-b <label>          Display label for Agent B
  --games <n>               Number of games to play (default: 10)
  --variant <name>          Board variant: standard | skirmish (default: standard)
  --max-turns <n>           Turn cap before draw (0 = unlimited, default: 150)
  --no-turn-limit           Play until king capture, repetition, or 50-move draw
  --concurrency <n>         Parallel games in flight (default: 2)
  --seed <n>                Base deterministic PRNG seed (default: 42)
  --no-swap-colors          Keep Agent A always White instead of alternating
  --max-retries <n>         Retries on invalid LLM JSON/illegal move (default: 2)
  --on-illegal <mode>       forfeit | random (default: forfeit)
  --no-legal-moves          Omit legal moves list from LLM prompt
  --timeout-ms <n>          Per-API-call timeout in ms (default: 150000)
  --resume-from <file>      Reuse non-error games from an existing games.jsonl
  --out <dir>               Output directory (default: bench/results/<timestamp>)
  --wandb                   Log run metrics, game table, and artifacts to Weights & Biases
  --wandb-project <name>    W&B project (default: WANDB_PROJECT or simulchess-bench)
  --wandb-entity <name>     W&B entity/team (default: WANDB_ENTITY)
  --wandb-name <name>       W&B run display name
  --wandb-tags <csv>        Comma-separated W&B tags
  --wandb-group <name>      W&B run group
  --mode <name>             Prompt condition for BOTH agents: ${Object.keys(MODES).join(' | ')}
  --legal-moves on|off      Show the legal move list (off = model must find legal moves itself)
  --history <n|all|0>       How many recent turns to show (default 10)
  --repetition-count        Show how often the position has occurred and which moves could repeat it
  --strategy-notes          Add a short general strategy primer to the system prompt
  --danger-map              Show which pieces can reach each piece this turn
  --calculator [1|2]        Show engine-estimated best moves looking 1 or 2 turns ahead (default 2)
  --memory                  Let each model write a note to itself, shown next turn
  --move-only               Ask for the move only, no written reasoning
  --no-board / --no-piece-list   Drop the ASCII board or the piece list
  --retry-until-legal       On an illegal move, say so (without listing moves) and ask again
  --max-illegal-retries <n> Safety cap for retry-until-legal (default 25)
  --verbose                 Print turn-by-turn summaries per game
  --help, -h                Show this help

Available Agent Specs:
  ${listAvailableAgents().join('\n  ')}

Examples:
  # Offline stochastic verification
  npm run bench -- --agent-a tactical:temp=0.4 --agent-b random --games 20 --variant skirmish

  # Benchmark Opus 5.5 vs Gemini Carbon (requires ANTHROPIC_API_KEY and GEMINI_API_KEY)
  ANTHROPIC_API_KEY=... GEMINI_API_KEY=... npm run bench -- \\
    --agent-a anthropic:claude-opus-5-5 --name-a "Opus 5.5" \\
    --agent-b gemini:gemini-carbon --name-b "Gemini Carbon" \\
    --games 10 --variant skirmish --concurrency 2
`);
}

function parseArgs(rawArgv) {
  const pf = parsePromptFlags(rawArgv);
  const argv = rawArgv.filter((_, i) => !pf.consumed.has(i));
  const opts = {
    agentA: 'tactical:temp=0.45',
    agentB: 'random',
    nameA: null,
    nameB: null,
    games: 10,
    variant: 'standard',
    maxTurns: 150,
    concurrency: 2,
    seed: 42,
    swapColors: true,
    maxRetries: 2,
    onIllegal: 'forfeit',
    includeLegalMoves: true,
    timeoutMs: 150000,
    resumeFrom: null,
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
      case '--agent-a':
        opts.agentA = next;
        i++;
        break;
      case '--agent-b':
        opts.agentB = next;
        i++;
        break;
      case '--name-a':
        opts.nameA = next;
        i++;
        break;
      case '--name-b':
        opts.nameB = next;
        i++;
        break;
      case '--games':
        opts.games = Math.max(1, parseInt(next, 10));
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
      case '--no-swap-colors':
        opts.swapColors = false;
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

  opts.mode = pf.mode;
  opts.promptOptions = { ...resolvePromptOptions(pf.mode, pf.overrides), mode: pf.mode };
  if (!opts.includeLegalMoves) { opts.promptOptions.legalMoves = false; }
  return opts;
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

  let agentA;
  let agentB;
  try {
    agentA = createAgent(opts.agentA, {
      name: opts.nameA,
      maxRetries: opts.maxRetries,
      timeoutMs: opts.timeoutMs,
    });
    agentB = createAgent(opts.agentB, {
      name: opts.nameB,
      maxRetries: opts.maxRetries,
      timeoutMs: opts.timeoutMs,
    });
    agentA.validateConfig();
    agentB.validateConfig();
  } catch (err) {
    console.error(`Configuration error: ${err.message}`);
    process.exit(1);
  }

  if (agentA.name === agentB.name) {
    agentA.name = `${agentA.name} (A)`;
    agentB.name = `${agentB.name} (B)`;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.resolve(opts.out || path.join('bench', 'results', timestamp));
  fs.mkdirSync(outDir, { recursive: true });

  const gamesLogPath = path.join(outDir, 'games.jsonl');
  const summaryPath = path.join(outDir, 'summary.json');
  const reportPath = path.join(outDir, 'report.md');

  console.log(`Starting SimulChess benchmark: ${agentA.name} vs ${agentB.name}`);
  console.log(`Variant=${opts.variant} | Games=${opts.games} | Concurrency=${opts.concurrency} | Seed=${opts.seed} | Output=${outDir}`);
  console.log(`Mode=${opts.mode} (${describePromptOptions(opts.promptOptions)})`);

  const results = new Array(opts.games);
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

      const idx = results.findIndex((existing, slotIdx) => {
        if (existing) return false;
        const aIsWhite = opts.swapColors ? slotIdx % 2 === 0 : true;
        const expectedW = aIsWhite ? agentA : agentB;
        const expectedB = aIsWhite ? agentB : agentA;
        return (
          g.white?.name === expectedW.name &&
          g.white?.spec === expectedW.spec &&
          g.black?.name === expectedB.name &&
          g.black?.spec === expectedB.spec
        );
      });

      if (idx !== -1) {
        results[idx] = { ...g, gameIndex: idx + 1 };
        reusedCount += 1;
      }
    }
  }

  let nextIndex = 0;

  function checkpointGames() {
    const completed = results.filter(Boolean).sort((a, b) => a.gameIndex - b.gameIndex);
    if (completed.length > 0) {
      fs.writeFileSync(gamesLogPath, completed.map((g) => JSON.stringify(g)).join('\n') + '\n', 'utf8');
    }
  }

  if (reusedCount > 0) {
    checkpointGames();
    console.log(`Reused ${reusedCount}/${opts.games} completed non-error game(s) from ${opts.resumeFrom}; ${opts.games - reusedCount} remaining.`);
  }

  async function worker() {
    while (true) {
      const idx = nextIndex++;
      if (idx >= opts.games) break;
      if (results[idx]) continue;

      const gameNumber = idx + 1;
      const aIsWhite = opts.swapColors ? idx % 2 === 0 : true;
      const whiteAgent = aIsWhite ? agentA : agentB;
      const blackAgent = aIsWhite ? agentB : agentA;

      const gameRecord = await runMatch({
        gameIndex: gameNumber,
        whiteAgent,
        blackAgent,
        variant: opts.variant,
        maxTurns: opts.maxTurns,
        seed: opts.seed,
        includeLegalMoves: opts.includeLegalMoves,
        onIllegal: opts.onIllegal,
        promptOptions: opts.promptOptions,
      });

      results[idx] = gameRecord;
      checkpointGames();
      const winnerLabel = gameRecord.winner === 'w'
        ? `${whiteAgent.name} (W)`
        : gameRecord.winner === 'b'
        ? `${blackAgent.name} (B)`
        : 'Draw';

      console.log(
        `[Game ${String(gameNumber).padStart(String(opts.games).length, ' ')}/${opts.games}] ` +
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

  const workerCount = Math.min(opts.concurrency, opts.games);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const jsonlBody = results.map((g) => JSON.stringify(g)).join('\n') + '\n';
  fs.writeFileSync(gamesLogPath, jsonlBody, 'utf8');

  const configSummary = {
    nameA: agentA.name,
    nameB: agentB.name,
    specA: agentA.spec,
    specB: agentB.spec,
    variant: opts.variant,
    games: opts.games,
    maxTurns: opts.maxTurns,
    concurrency: opts.concurrency,
    seed: opts.seed,
    swapColors: opts.swapColors,
    onIllegal: opts.onIllegal,
    mode: opts.mode,
    promptOptions: opts.promptOptions,
  };

  const summary = computeBenchmarkSummary(configSummary, results);
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');
  fs.writeFileSync(reportPath, formatMarkdownReport(summary), 'utf8');

  console.log(formatConsoleSummary(summary));
  console.log(`Saved artifacts:\n  - ${summaryPath}\n  - ${reportPath}\n  - ${gamesLogPath}`);

  if (opts.wandb) {
    console.log('Uploading benchmark run to Weights & Biases...');
    const wbRes = uploadToWandb({
      outDir,
      project: opts.wandbProject,
      entity: opts.wandbEntity,
      runName: opts.wandbName,
      tags: [opts.wandbTags, `mode:${opts.mode}`].filter(Boolean).join(','),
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
