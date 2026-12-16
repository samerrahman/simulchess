#!/usr/bin/env node
// Unforced draws: games drawn by repetition, the 50-move rule, the turn cap, or both kings
// being captured on the same turn, while one side was materially ahead. The side that was
// ahead is charged with the unforced draw: it had something to play for and either let the
// game peter out or walked its king into a mutual capture.
//
// Not counted: positions with no legal moves, and games that ended on API errors or illegal moves.
//
//   node bench/draws.js <games.jsonl> [more.jsonl ...] [--threshold 5]
import fs from 'node:fs';

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const UNFORCED_DRAW_REASONS = new Set(['threefold_repetition', 'fifty_move_rule', 'max_turns', 'mutual_king_loss']);
export const DEFAULT_LEAD_THRESHOLD = 5; // pawns: a rook, or a minor piece plus two pawns

function material(board) {
  let s = 0;
  for (const sq in board || {}) {
    const p = board[sq];
    if (p) s += (p.color === 'w' ? 1 : -1) * (VALUES[p.type] || 0);
  }
  return s;
}

// Per-game verdict. finalLead is White's material minus Black's at the end of the game.
export function analyzeDraw(game, { threshold = DEFAULT_LEAD_THRESHOLD } = {}) {
  const last = game.history?.[game.history.length - 1];
  const finalLead = last?.boardAfter ? material(last.boardAfter) : 0;
  const isDraw = game.winner === 'draw';
  const eligible = isDraw && UNFORCED_DRAW_REASONS.has(game.finishReason);
  const aheadSide = finalLead >= threshold ? 'w' : finalLead <= -threshold ? 'b' : null;
  return {
    isDraw,
    finalLead,
    unforced: eligible && aheadSide !== null,
    aheadSide: eligible ? aheadSide : null,
    reason: game.finishReason,
  };
}

export function emptyDrawStats() {
  return { draws: 0, drawsAhead: 0, drawsBehind: 0, leadSum: 0, byReason: {} };
}

// Updates per-side draw stats for one game. `w` and `b` are the two players' stat objects.
export function accumulateDrawStats(game, w, b, opts) {
  const d = analyzeDraw(game, opts);
  if (!d.isDraw) return d;
  w.draws += 1; b.draws += 1;
  if (d.unforced) {
    const ahead = d.aheadSide === 'w' ? w : b, behind = d.aheadSide === 'w' ? b : w;
    ahead.drawsAhead += 1; behind.drawsBehind += 1;
    ahead.leadSum += Math.abs(d.finalLead);
    ahead.byReason[d.reason] = (ahead.byReason[d.reason] || 0) + 1;
  }
  return d;
}

export function finalizeDrawStats(s, gamesPlayed) {
  return {
    draws: s.draws,
    unforcedDraws: s.drawsAhead,
    unforcedPctOfDraws: s.draws ? Number(((100 * s.drawsAhead) / s.draws).toFixed(1)) : 0,
    unforcedPctOfGames: gamesPlayed ? Number(((100 * s.drawsAhead) / gamesPlayed).toFixed(1)) : 0,
    avgLeadWhenDrawn: s.drawsAhead ? Number((s.leadSum / s.drawsAhead).toFixed(2)) : 0,
    reprieves: s.drawsBehind, // draws this agent got while behind
    byReason: s.byReason,
  };
}

export function formatDrawLine(name, f) {
  const reasons = Object.entries(f.byReason).map(([k, v]) => `${k}=${v}`).join(', ');
  return `| ${name} | ${f.draws} | ${f.unforcedDraws} | ${f.unforcedPctOfDraws}% | ${f.unforcedPctOfGames}% | ${f.avgLeadWhenDrawn} | ${f.reprieves} | ${reasons || '-'} |`;
}

export const DRAW_TABLE_HEADER = [
  '| Agent | Draws | Unforced draws | % of draws | % of games | Avg lead (pawns) | Reprieves | Unforced by reason |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
];

function main() {
  const args = process.argv.slice(2);
  let threshold = DEFAULT_LEAD_THRESHOLD;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--threshold') threshold = parseFloat(args[++i]);
    else files.push(args[i]);
  }
  if (!files.length) {
    console.error('Usage: node bench/draws.js <games.jsonl> [more.jsonl ...] [--threshold 5]');
    process.exit(1);
  }
  const byName = new Map();
  const games = new Map();
  const get = (name) => {
    if (!byName.has(name)) { byName.set(name, emptyDrawStats()); games.set(name, 0); }
    return byName.get(name);
  };
  const examples = [];
  for (const f of files) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const g = JSON.parse(line);
      if (g.finishReason === 'api_error') continue;
      const w = get(g.white.name), b = get(g.black.name);
      games.set(g.white.name, games.get(g.white.name) + 1);
      games.set(g.black.name, games.get(g.black.name) + 1);
      const d = accumulateDrawStats(g, w, b, { threshold });
      if (d.unforced) examples.push(`${f} game ${g.gameIndex}: ${d.aheadSide === 'w' ? g.white.name : g.black.name} ahead by ${Math.abs(d.finalLead)} (${d.reason}, ${g.turnsPlayed} turns)`);
    }
  }
  console.log(`Unforced draws (draw by repetition / 50-move / turn cap / mutual king capture while ahead by >= ${threshold} pawns)\n`);
  console.log(DRAW_TABLE_HEADER.join('\n'));
  for (const [name, s] of byName) console.log(formatDrawLine(name, finalizeDrawStats(s, games.get(name))));
  if (examples.length) console.log(`\nGames:\n  ${examples.join('\n  ')}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
