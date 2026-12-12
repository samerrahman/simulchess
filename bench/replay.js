#!/usr/bin/env node
import fs from 'node:fs';
import { createInitialBoard } from '../src/gameLogic.js';
import { renderAsciiBoard } from './format.js';

function parseArgs(argv) {
  const opts = {
    file: null,
    game: 1,
    maxTurns: Infinity,
    showReasoning: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--game' || arg === '-g') {
      opts.game = Math.max(1, parseInt(next, 10));
      i++;
    } else if (arg === '--turns' || arg === '-t') {
      opts.maxTurns = Math.max(1, parseInt(next, 10));
      i++;
    } else if (arg === '--show-reasoning') {
      opts.showReasoning = true;
    } else if (!arg.startsWith('-') && !opts.file) {
      opts.file = arg;
    }
  }
  return opts;
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.file) {
  console.error('Usage: node bench/replay.js <path/to/games.jsonl> [--game 1] [--turns N] [--show-reasoning]');
  process.exit(1);
}

const lines = fs
  .readFileSync(opts.file, 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter(Boolean);

if (opts.game > lines.length) {
  console.error(`Requested game #${opts.game}, but file only contains ${lines.length} games.`);
  process.exit(1);
}

const game = JSON.parse(lines[opts.game - 1]);
console.log(
  `Game #${game.gameIndex} (${game.variant}) | White: ${game.white.name} vs Black: ${game.black.name}`,
);
console.log(`Result: winner=${game.winner} | reason=${game.finishReason} | turns=${game.turnsPlayed}\n`);
console.log('Initial Position:');
console.log(renderAsciiBoard(createInitialBoard(game.variant), game.variant));

const shownHistory = game.history.slice(0, opts.maxTurns);
for (const entry of shownHistory) {
  console.log(`\n--- Turn #${entry.turn} ---`);
  console.log(`White: ${entry.whiteMove} (${entry.whiteUci}, ${entry.whiteLatencyMs}ms)`);
  console.log(`Black: ${entry.blackMove} (${entry.blackUci}, ${entry.blackLatencyMs}ms)`);
  if (opts.showReasoning) {
    if (entry.whiteReasoning) console.log(`  W reasoning: ${entry.whiteReasoning}`);
    if (entry.blackReasoning) console.log(`  B reasoning: ${entry.blackReasoning}`);
  }
  if (entry.events && entry.events.length > 0) {
    console.log(`Events: ${entry.events.map((e) => e.message).join(' | ')}`);
  }
  console.log(renderAsciiBoard(entry.boardAfter, game.variant));
}

if (shownHistory.length < game.history.length) {
  console.log(`\n... truncated (${game.history.length - shownHistory.length} more turns)`);
}
