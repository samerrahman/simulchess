#!/usr/bin/env node
// Move grader for SimulChess games.
//
// Each turn is a simultaneous one-shot game: every White legal move against
// every Black legal move, resolved with the real rules engine. Payoff (White's
// view) = material change in pawns, or +/-100 when a king falls (0 if both do).
// We solve that matrix game for a near-optimal (softmax, temperature tau pawns)
// equilibrium, then grade each actual move by its regret: how much worse it
// scores than the best move against that opponent strategy.
//
// Scope: one turn deep, material and kings only. It measures tactical safety
// this turn, not long-term plans.
//
//   node bench/grade.js <games.jsonl> [more.jsonl ...] [--out <dir>] [--tau 1] [--iters 20000] [--depth 1|2] [--candidates 8]
import fs from 'node:fs';
import path from 'node:path';
import { createInitialGameState, getLegalMoves, resolveTurn } from '../src/gameLogic.js';
import { moveToUci } from './format.js';

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const KING = 100;
// Regret thresholds in pawns.
const CLASSES = [
  ['best', 0.25],
  ['good', 1],
  ['inaccuracy', 2],
  ['mistake', 5],
  ['blunder', Infinity],
];
const REGRET_CAP = 10; // per-move cap so one king blunder doesn't swamp averages

export function material(board) {
  let s = 0;
  for (const sq in board) {
    const p = board[sq];
    if (p) s += (p.color === 'w' ? 1 : -1) * VALUES[p.type];
  }
  return s;
}

// drawLosesLead: score a draw as giving up the current material lead (White's view:
// -material before the turn) instead of 0. Without it a side that is far ahead treats a
// mutual king capture as costless.
export function payoff(board, tr, { drawLosesLead = false } = {}) {
  if (tr.winner === 'w') return KING;
  if (tr.winner === 'b') return -KING;
  if (tr.winner === 'draw') return drawLosesLead ? -material(board) : 0;
  return material(tr.newBoard) - material(board);
}

// Entropy-regularized (logit quantal-response) equilibrium of the zero-sum
// matrix game: each side plays a softmax over its moves' expected payoffs with
// temperature TAU pawns, i.e. a near-optimal opponent with a little noise.
// Unlike a plain Nash equilibrium it is unique, so regrets are well defined.
function softmax(xs, tau) {
  const mx = Math.max(...xs);
  const e = xs.map((x) => Math.exp((x - mx) / tau));
  const z = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / z);
}

// Optimistic multiplicative weights for the entropy-regularized game
// (Cen, Wei, Chi 2021): converges linearly to the unique regularized
// equilibrium when eta <= 1 / (tau + 2 * max|M|).
export function solveMatrix(M, { tau = 1, iters = 20000, tol = 1e-7 } = {}) {
  const n = M.length, m = M[0].length;
  let maxAbs = 0;
  for (const row of M) for (const v of row) maxAbs = Math.max(maxAbs, Math.abs(v));
  const eta = 1 / (tau + 2 * Math.max(maxAbs, 1));
  const keep = 1 - eta * tau;
  const rowVals = (q_) => M.map((row) => { let s = 0; for (let c = 0; c < m; c++) s += row[c] * q_[c]; return s; });
  const colVals = (p_) => { const out = new Array(m).fill(0); for (let r = 0; r < n; r++) { const row = M[r], pr = p_[r]; for (let c = 0; c < m; c++) out[c] += row[c] * pr; } return out; };
  const step = (logBase, gain, sign) => {
    const z = logBase.map((lb, i) => keep * lb + sign * eta * gain[i]);
    const mx = Math.max(...z); const e = z.map((v) => Math.exp(v - mx)); const sum = e.reduce((a, b) => a + b, 0);
    const prob = e.map((v) => v / sum);
    return { prob, log: prob.map((v) => Math.log(Math.max(v, 1e-300))) };
  };
  let lp = new Array(n).fill(Math.log(1 / n)), lq = new Array(m).fill(Math.log(1 / m));
  let p = new Array(n).fill(1 / n), q = new Array(m).fill(1 / m);
  let resid = Infinity, t = 0;
  for (; t < iters && resid > tol; t++) {
    const pb = step(lp, rowVals(q), +1), qb = step(lq, colVals(p), -1);
    const pn = step(lp, rowVals(qb.prob), +1), qn = step(lq, colVals(pb.prob), -1);
    resid = 0;
    for (let i = 0; i < n; i++) resid = Math.max(resid, Math.abs(pn.prob[i] - p[i]));
    for (let j = 0; j < m; j++) resid = Math.max(resid, Math.abs(qn.prob[j] - q[j]));
    p = pn.prob; q = qn.prob; lp = pn.log; lq = qn.log;
  }
  const vsQ = rowVals(q), vsP = colVals(p);
  const upper = Math.max(...vsQ), lower = Math.min(...vsP);
  return { p, q, vsQ, vsP, upper, lower, value: (upper + lower) / 2, resid, iters: t };
}

function classify(regret) {
  return CLASSES.find(([, lim]) => regret <= lim)[0];
}

function findMove(legal, uci, isDefend) {
  return legal.findIndex((mv) => moveToUci(mv) === uci && Boolean(mv.isDefend) === Boolean(isDefend));
}

// opts.isRepetition(tr): optional; true when the resulting position would be a threefold
// repetition, which is then scored as a draw (only meaningful with drawLosesLead).
export function immediateMatrix(board, wl, bl, cr, ep, opts = {}) {
  return wl.map((wm) => bl.map((bm) => {
    const tr = resolveTurn(board, wm, bm, cr, ep);
    if (opts.isRepetition && !tr.winner && opts.isRepetition(tr)) return -material(board);
    return payoff(board, tr, opts);
  }));
}

// Value (White's view) of the position after a turn: the regularized equilibrium
// value of the next turn's one-turn game. Terminal positions score as-is.
export function nextTurnValue(tr, variant, tau, cache, opts = {}) {
  if (tr.winner) return 0; // the immediate payoff already carries the king result
  const b = tr.newBoard, cr = tr.newCastlingRights, ep = tr.newEnPassantTarget;
  const key = JSON.stringify([b, cr, ep]);
  if (cache.has(key)) return cache.get(key);
  const wl = getLegalMoves(b, 'w', cr, ep, variant);
  const bl = getLegalMoves(b, 'b', cr, ep, variant);
  let v = 0;
  if (wl.length && bl.length) v = solveMatrix(immediateMatrix(b, wl, bl, cr, ep, { drawLosesLead: opts.drawLosesLead }), { tau, iters: 6000, tol: 1e-5 }).value;
  cache.set(key, v);
  return v;
}

export function gradeGame(game, { tau = 1, iters = 20000, depth = 1, candidates = 8 } = {}) {
  const state = createInitialGameState(game.variant);
  let { board, castlingRights, enPassantTarget } = state;
  const moves = [];

  for (const h of game.history) {
    const wl = getLegalMoves(board, 'w', castlingRights, enPassantTarget, game.variant);
    const bl = getLegalMoves(board, 'b', castlingRights, enPassantTarget, game.variant);
    const wi = findMove(wl, h.whiteUci, h.whiteIsDefend);
    const bi = findMove(bl, h.blackUci, h.blackIsDefend);
    if (wi < 0 || bi < 0) throw new Error(`Game ${game.gameIndex} turn ${h.turn}: logged move not legal on replay`);

    let M = immediateMatrix(board, wl, bl, castlingRights, enPassantTarget);
    let sol = solveMatrix(M, { tau, iters });
    let wRows = wl.map((_, r) => r), bCols = bl.map((_, c) => c);
    if (depth >= 2) {
      // Keep each side's most plausible moves (by one-turn equilibrium weight) plus the move played,
      // then rescore each pair as this turn's payoff plus the next turn's equilibrium value.
      const top = (probs, k, must) => {
        const idx = probs.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, k).map(([, i]) => i);
        if (!idx.includes(must)) idx.push(must);
        return idx.sort((a, b) => a - b);
      };
      wRows = top(sol.p, candidates, wi); bCols = top(sol.q, candidates, bi);
      const cache = new Map();
      M = wRows.map((r) => bCols.map((c) => {
        const tr = resolveTurn(board, wl[r], bl[c], castlingRights, enPassantTarget);
        return payoff(board, tr) + nextTurnValue(tr, game.variant, tau, cache);
      }));
      sol = solveMatrix(M, { tau, iters });
    }
    const wiK = wRows.indexOf(wi), biK = bCols.indexOf(bi);
    const wlK = wRows.map((r) => wl[r]), blK = bCols.map((c) => bl[c]);

    // King safety: can the chosen move lose the king to some reply, when a move existed that can't?
    const rowMin = M.map((row) => Math.min(...row));
    const colMax = Array.from({ length: blK.length }, (_, c) => Math.max(...M.map((row) => row[c])));
    const whiteSafeExists = rowMin.some((v) => v > -KING);
    const blackSafeExists = colMax.some((v) => v < KING);
    const whiteForcedWin = rowMin.some((v) => v === KING);
    const blackForcedWin = colMax.some((v) => v === -KING);

    const actual = M[wiK][biK];
    const topW = sol.vsQ.map((v, r) => [v, r]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([, r]) => moveToUci(wlK[r]));
    const topB = sol.vsP.map((v, c) => [v, c]).sort((a, b) => a[0] - b[0]).slice(0, 3).map(([, c]) => moveToUci(blK[c]));

    const wRegret = Math.max(0, sol.upper - sol.vsQ[wiK]);
    const bRegret = Math.max(0, sol.vsP[biK] - sol.lower);
    const wHang = whiteSafeExists && rowMin[wiK] === -KING;
    const bHang = blackSafeExists && colMax[biK] === KING;
    moves.push({
      turn: h.turn, color: 'w', agent: game.white.name, move: h.whiteMove, uci: h.whiteUci,
      regret: +wRegret.toFixed(3), cls: classify(wRegret),
      kingHang: wHang, kingRiskPct: +(100 * M[wiK].reduce((s, v, c) => s + (v === -KING ? sol.q[c] : 0), 0)).toFixed(1),
      punished: wHang && actual === -KING, missedForcedWin: whiteForcedWin && rowMin[wiK] !== KING,
      equilibriumTop: topW, legalMoves: wl.length, candidates: wlK.length, solverResid: sol.resid, reasoning: h.whiteReasoning,
    });
    moves.push({
      turn: h.turn, color: 'b', agent: game.black.name, move: h.blackMove, uci: h.blackUci,
      regret: +bRegret.toFixed(3), cls: classify(bRegret),
      kingHang: bHang, kingRiskPct: +(100 * M.reduce((s, row, r) => s + (row[biK] === KING ? sol.p[r] : 0), 0)).toFixed(1),
      punished: bHang && actual === KING, missedForcedWin: blackForcedWin && colMax[biK] !== -KING,
      equilibriumTop: topB, legalMoves: bl.length, candidates: blK.length, solverResid: sol.resid, reasoning: h.blackReasoning,
    });

    const tr = resolveTurn(board, wl[wi], bl[bi], castlingRights, enPassantTarget);
    board = tr.newBoard; castlingRights = tr.newCastlingRights; enPassantTarget = tr.newEnPassantTarget;
  }
  return moves;
}

export function summarize(moves) {
  const n = moves.length || 1;
  const counts = Object.fromEntries(CLASSES.map(([c]) => [c, 0]));
  moves.forEach((m) => counts[m.cls]++);
  const capped = moves.map((m) => Math.min(m.regret, REGRET_CAP));
  return {
    moves: moves.length,
    avgRegret: +(capped.reduce((a, b) => a + b, 0) / n).toFixed(2),
    bestOrGoodPct: +(100 * (counts.best + counts.good) / n).toFixed(1),
    counts,
    kingHangs: moves.filter((m) => m.kingHang).length,
    punished: moves.filter((m) => m.punished).length,
    missedForcedWins: moves.filter((m) => m.missedForcedWin).length,
  };
}

function main() {
  const args = process.argv.slice(2);
  const files = [];
  let out = null, iters = 20000, tau = 1, depth = 1, candidates = 8;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') out = args[++i];
    else if (args[i] === '--iters') iters = parseInt(args[++i], 10);
    else if (args[i] === '--tau') tau = parseFloat(args[++i]);
    else if (args[i] === '--depth') depth = parseInt(args[++i], 10);
    else if (args[i] === '--candidates') candidates = parseInt(args[++i], 10);
    else files.push(args[i]);
  }
  if (!files.length) { console.error('usage: node bench/grade.js <games.jsonl> [...] [--out dir]'); process.exit(1); }

  const all = [];
  for (const f of files) {
    const games = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    for (const g of games) {
      if (!g.history?.length) continue;
      const mode = g.promptOptions?.mode || 'baseline';
      const moves = gradeGame(g, { iters, tau, depth, candidates }).map((m) => ({ file: f, game: g.gameIndex, variant: g.variant, mode, ...m }));
      all.push(...moves);
      for (const color of ['w', 'b']) {
        const s = summarize(moves.filter((m) => m.color === color));
        const name = color === 'w' ? g.white.name : g.black.name;
        console.log(`${path.basename(path.dirname(f))} g${g.gameIndex} ${color === 'w' ? 'W' : 'B'} ${name.padEnd(22)} ` +
          `regret=${s.avgRegret.toFixed(2).padStart(5)} best/good=${String(s.bestOrGoodPct).padStart(5)}% ` +
          `mistakes=${s.counts.mistake} blunders=${s.counts.blunder} kingHangs=${s.kingHangs} punished=${s.punished} missedWins=${s.missedForcedWins}`);
      }
    }
  }

  console.log('\nBy agent (all graded games):');
  const byAgent = {};
  all.forEach((m) => (byAgent[m.mode === 'baseline' ? m.agent : `${m.agent} [${m.mode}]`] ||= []).push(m));
  for (const [agent, ms] of Object.entries(byAgent)) {
    const s = summarize(ms);
    console.log(`  ${agent.padEnd(24)} moves=${String(s.moves).padStart(4)} regret=${s.avgRegret.toFixed(2).padStart(5)} ` +
      `best/good=${String(s.bestOrGoodPct).padStart(5)}% inacc=${s.counts.inaccuracy} mistakes=${s.counts.mistake} ` +
      `blunders=${s.counts.blunder} kingHangs=${s.kingHangs} punished=${s.punished} missedWins=${s.missedForcedWins}`);
  }

  if (out) {
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'graded_moves.jsonl'), all.map((m) => JSON.stringify(m)).join('\n') + '\n');
    const summary = Object.fromEntries(Object.entries(byAgent).map(([a, ms]) => [a, summarize(ms)]));
    fs.writeFileSync(path.join(out, 'grade_summary.json'), JSON.stringify(summary, null, 2));
    console.log(`\nSaved ${all.length} graded moves to ${out}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
