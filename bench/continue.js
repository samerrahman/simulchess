#!/usr/bin/env node
// Continue a logged game (e.g. one that hit the turn cap) from its final
// position with the same agents, then save it as a new games.jsonl record.
//
//   node bench/continue.js --from <games.jsonl> --game <n> [--max-turns 300]
//     [--timeout-ms 300000] [--max-retries 2] [--out <dir>]
import fs from 'node:fs';
import path from 'node:path';
import { loadEnv } from './env.js';
import { createAgent } from './agents/index.js';
import { runMatch } from './engine.js';
import { formatConsoleSummary, computeBenchmarkSummary, formatMarkdownReport } from './stats.js';

function parseArgs(argv) {
  const opts = { from: null, game: 1, maxTurns: 300, timeoutMs: 300000, maxRetries: 2, out: null, onIllegal: 'forfeit' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], n = argv[i + 1];
    if (a === '--from') { opts.from = n; i++; }
    else if (a === '--game') { opts.game = parseInt(n, 10); i++; }
    else if (a === '--max-turns') { opts.maxTurns = parseInt(n, 10); i++; }
    else if (a === '--no-turn-limit') { opts.maxTurns = 0; }
    else if (a === '--timeout-ms') { opts.timeoutMs = parseInt(n, 10); i++; }
    else if (a === '--max-retries') { opts.maxRetries = parseInt(n, 10); i++; }
    else if (a === '--out') { opts.out = n; i++; }
  }
  if (!opts.from) throw new Error('--from <games.jsonl> is required');
  return opts;
}

async function main() {
  loadEnv();
  const opts = parseArgs(process.argv.slice(2));
  const games = fs.readFileSync(opts.from, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const src = games.find((g) => g.gameIndex === opts.game);
  if (!src) throw new Error(`Game ${opts.game} not found in ${opts.from}`);
  if (src.finishReason !== 'max_turns') {
    console.warn(`Warning: game ended by ${src.finishReason}, not max_turns; continuing anyway.`);
  }
  if (opts.maxTurns > 0 && opts.maxTurns <= src.turnsPlayed) {
    throw new Error(`--max-turns (${opts.maxTurns}) must exceed turns already played (${src.turnsPlayed})`);
  }

  const mk = (side) => createAgent(side.spec, { name: side.name, maxRetries: opts.maxRetries, timeoutMs: opts.timeoutMs });
  const whiteAgent = mk(src.white);
  const blackAgent = mk(src.black);
  whiteAgent.validateConfig();
  blackAgent.validateConfig();

  const outDir = path.resolve(opts.out || path.join(path.dirname(opts.from), `continued-game${opts.game}`));
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Continuing game ${opts.game} (${src.variant}) from turn ${src.turnsPlayed + 1}: ` +
    `W=${src.white.name} vs B=${src.black.name}, cap=${opts.maxTurns || 'none'}`);

  const rec = await runMatch({
    gameIndex: src.gameIndex,
    whiteAgent,
    blackAgent,
    variant: src.variant,
    maxTurns: opts.maxTurns,
    seed: src.seed,
    onIllegal: opts.onIllegal,
    resumeHistory: src.history,
    promptOptions: src.promptOptions || null,
  });
  rec.continuedFrom = { file: path.resolve(opts.from), turnsBefore: src.turnsPlayed, priorDurationMs: src.durationMs };

  fs.writeFileSync(path.join(outDir, 'games.jsonl'), JSON.stringify(rec) + '\n', 'utf8');
  const winnerLabel = rec.winner === 'w' ? `${src.white.name} (W)` : rec.winner === 'b' ? `${src.black.name} (B)` : 'Draw';
  console.log(`[Continued game ${opts.game}] -> ${winnerLabel} (${rec.finishReason}, ${rec.turnsPlayed} total turns, ` +
    `${rec.turnsPlayed - src.turnsPlayed} new, ${rec.durationMs}ms)`);

  // Telemetry/tokens in the summary cover only the new turns.
  const cfg = { nameA: src.white.name, nameB: src.black.name, specA: src.white.spec, specB: src.black.spec,
    variant: src.variant, games: 1, maxTurns: opts.maxTurns, concurrency: 1, seed: src.seed, swapColors: false, onIllegal: opts.onIllegal };
  const summary = computeBenchmarkSummary(cfg, [rec]);
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
  fs.writeFileSync(path.join(outDir, 'report.md'), formatMarkdownReport(summary), 'utf8');
  console.log(formatConsoleSummary(summary));
  console.log(`Saved: ${outDir}/games.jsonl`);
}

main().catch((err) => { console.error(err); process.exit(1); });
