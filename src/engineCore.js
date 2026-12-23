// Engine core shared by the web app's bots and the benchmark (bench/grade.js, bench/helpers.js).
// Browser-safe: depends only on the game rules.
//
// Each turn is a simultaneous zero-sum game: every White legal move against every Black legal
// move, resolved with the real rules engine. Payoff (White's view) = material change in pawns,
// or +/-100 when a king falls. engineStrategy solves it for a near-optimal (softmax, temperature
// tau pawns) equilibrium, one or two turns deep.
import { getLegalMoves, resolveTurn } from './gameLogic.js';

export const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const KING = 100;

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

// Equilibrium strategy for both sides: each legal move with its probability under the
// near-optimal (softmax) equilibrium and its expected value, looking `depth` turns ahead.
// Moves outside the depth-2 candidate set get probability 0.
// drawLosesLead / isRepetition: see payoff and immediateMatrix in grade.js.
export function engineStrategy(board, cr, ep, variant, wl, bl, depth = 2, { tau = 1, candidates = 8, drawLosesLead = false, isRepetition = null } = {}) {
  const o = { drawLosesLead, isRepetition };
  let M = immediateMatrix(board, wl, bl, cr, ep, o);
  let sol = solveMatrix(M, { tau });
  let rows = wl.map((_, i) => i), cols = bl.map((_, j) => j);
  if (depth >= 2) {
    const top = (probs, k) => probs.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, k).map(([, i]) => i).sort((a, b) => a - b);
    rows = top(sol.p, candidates); cols = top(sol.q, candidates);
    const cache = new Map();
    M = rows.map((r) => cols.map((c) => {
      const tr = resolveTurn(board, wl[r], bl[c], cr, ep);
      if (isRepetition && !tr.winner && isRepetition(tr)) return -material(board);
      return payoff(board, tr, o) + nextTurnValue(tr, variant, tau, cache, o);
    }));
    sol = solveMatrix(M, { tau });
  }
  return {
    w: rows.map((r, k) => ({ move: wl[r], prob: sol.p[k], value: sol.vsQ[k] })),
    b: cols.map((c, k) => ({ move: bl[c], prob: sol.q[k], value: -sol.vsP[k] })),
  };
}
