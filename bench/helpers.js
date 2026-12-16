// Per-turn helper text for symmetric experiments. Each helper is computed from the
// real rules engine and shown identically (from each side's point of view) to both agents.
import { getLegalMoves, resolveTurn } from '../src/gameLogic.js';
import { moveToUci } from './format.js';
import { immediateMatrix, solveMatrix, nextTurnValue, payoff, material } from './grade.js';

const NAMES = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' };
const label = (pc, sq) => `${NAMES[pc.type]} ${sq}`;
const fmt = (v) => (v >= 0 ? '+' : '') + v.toFixed(1);

// Which enemy pieces can move onto each of your pieces' squares this turn, and vice versa.
export function dangerMapText(board, color, myLegal, oppLegal) {
  const reach = (moves, targetColor) => {
    const out = {};
    for (const m of moves) {
      if (m.isDefend) continue;
      const tgt = board[m.to];
      if (tgt && tgt.color === targetColor) (out[m.to] ||= new Set()).add(label(board[m.from], m.from));
    }
    return out;
  };
  const opp = color === 'w' ? 'b' : 'w';
  const threatened = reach(oppLegal, color), targets = reach(myLegal, opp);
  const lines = ['Danger map (pieces that could land on each square this turn; a capture only succeeds if the target stays):'];
  const mine = Object.entries(threatened).map(([sq, s]) => `  your ${label(board[sq], sq)} <- ${[...s].join(', ')}`);
  const theirs = Object.entries(targets).map(([sq, s]) => `  their ${label(board[sq], sq)} <- ${[...s].join(', ')}`);
  lines.push(mine.length ? mine.join('\n') : '  none of your pieces can be reached this turn');
  lines.push(theirs.length ? theirs.join('\n') : '  you cannot reach any enemy piece this turn');
  return lines.join('\n');
}

// How often the current position has occurred, and which of your moves could produce a third occurrence.
export function repetitionText(board, cr, ep, color, wl, bl, positionCounts, keyFn) {
  const curCount = positionCounts.get(keyFn(board, cr, ep)) || 1;
  const risky = new Set();
  wl.forEach((wm) => bl.forEach((bm) => {
    const tr = resolveTurn(board, wm, bm, cr, ep);
    if (tr.winner) return;
    if ((positionCounts.get(keyFn(tr.newBoard, tr.newCastlingRights, tr.newEnPassantTarget)) || 0) >= 2) {
      risky.add(moveToUci(color === 'w' ? wm : bm));
    }
  }));
  const lines = [`Repetition: this exact position has occurred ${curCount} time${curCount === 1 ? '' : 's'}. A position occurring a 3rd time is a draw.`];
  lines.push(risky.size
    ? `  Your moves that could repeat a position for the 3rd time (depending on the opponent's move): ${[...risky].join(', ')}`
    : '  None of your moves can complete a threefold repetition this turn.');
  return lines.join('\n');
}

// Calculator: candidate moves scored by expected material change (pawns, king = 100) against a
// near-optimal opponent, looking `depth` turns ahead. Returns text for both colors from one solve.
export function calculatorTexts(board, cr, ep, variant, wl, bl, depth = 2, { tau = 1, candidates = 8, show = 5 } = {}) {
  let M = immediateMatrix(board, wl, bl, cr, ep);
  let sol = solveMatrix(M, { tau });
  let rows = wl.map((_, i) => i), cols = bl.map((_, j) => j);
  if (depth >= 2) {
    const top = (probs, k) => probs.map((v, i) => [v, i]).sort((a, b) => b[0] - a[0]).slice(0, k).map(([, i]) => i).sort((a, b) => a - b);
    rows = top(sol.p, candidates); cols = top(sol.q, candidates);
    const cache = new Map();
    M = rows.map((r) => cols.map((c) => { const tr = resolveTurn(board, wl[r], bl[c], cr, ep); return payoff(board, tr) + nextTurnValue(tr, variant, tau, cache); }));
    sol = solveMatrix(M, { tau });
  }
  const kingRisk = (r, side) => {
    // probability (under the opponent's mix) that this move loses the king this turn
    const imm = side === 'w' ? cols.map((c) => payoff(board, resolveTurn(board, wl[rows[r]], bl[c], cr, ep)))
                             : rows.map((rr) => payoff(board, resolveTurn(board, wl[rr], bl[cols[r]], cr, ep)));
    const probs = side === 'w' ? sol.q : sol.p;
    return imm.reduce((s, v, k) => s + ((side === 'w' ? v === -100 : v === 100) ? probs[k] : 0), 0);
  };
  const head = `Calculator (engine estimate looking ${depth} turn${depth > 1 ? 's' : ''} ahead; values are expected material change for you in pawns, king = 100; it only counts material and can be wrong):`;
  const wBest = sol.vsQ.map((v, k) => [v, k]).sort((a, b) => b[0] - a[0]).slice(0, show);
  const bBest = sol.vsP.map((v, k) => [-v, k]).sort((a, b) => b[0] - a[0]).slice(0, show);
  const likely = (probs, moves, idx) => probs.map((p, k) => [p, k]).sort((a, b) => b[0] - a[0]).slice(0, 3).map(([p, k]) => `${moveToUci(moves[idx[k]])} (${Math.round(p * 100)}%)`).join(', ');
  const wText = [head,
    '  Your best moves: ' + wBest.map(([v, k]) => { const kr = kingRisk(k, 'w'); return `${moveToUci(wl[rows[k]])} ${fmt(v)}${kr > 0.005 ? ` (king risk ${Math.round(kr * 100)}%)` : ''}`; }).join(', '),
    '  Opponent\'s most likely moves: ' + likely(sol.q, bl, cols)].join('\n');
  const bText = [head,
    '  Your best moves: ' + bBest.map(([v, k]) => { const kr = kingRisk(k, 'b'); return `${moveToUci(bl[cols[k]])} ${fmt(v)}${kr > 0.005 ? ` (king risk ${Math.round(kr * 100)}%)` : ''}`; }).join(', '),
    '  Opponent\'s most likely moves: ' + likely(sol.p, wl, rows)].join('\n');
  return { w: wText, b: bText };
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
