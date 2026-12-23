// Computer opponents, built on the same equilibrium engine the benchmark uses.
// Each turn the bot solves the simultaneous move game (one or two turns deep, counting material,
// king = 100) and samples its move from the resulting mixed strategy. It only sees the board,
// never the human's pending move.
import { getLegalMoves } from './gameLogic.js';
import { engineStrategy } from './engineCore.js';

export const BOT_LEVELS = {
  // One turn deep and fairly random: beatable.
  easy: { name: 'Easy Bot', depth: 1, tau: 1, drawLosesLead: false },
  // Two turns deep, low randomness, and a draw counts as losing its lead: the strongest
  // setting from the 1,200-game engine tournaments.
  hard: { name: 'Hard Bot', depth: 2, tau: 0.25, drawLosesLead: true },
};

export function chooseBotMove({ board, castlingRights, enPassantTarget, variant = 'standard', color, level = 'easy', random = Math.random }) {
  const cfg = BOT_LEVELS[level] || BOT_LEVELS.easy;
  const opp = color === 'w' ? 'b' : 'w';
  const mine = getLegalMoves(board, color, castlingRights, enPassantTarget, variant);
  if (!mine.length) return null;
  const theirs = getLegalMoves(board, opp, castlingRights, enPassantTarget, variant);
  if (!theirs.length) return mine[Math.floor(random() * mine.length)];

  const wl = color === 'w' ? mine : theirs;
  const bl = color === 'w' ? theirs : mine;
  const strat = engineStrategy(board, castlingRights, enPassantTarget, variant, wl, bl, cfg.depth, {
    tau: cfg.tau,
    drawLosesLead: cfg.drawLosesLead,
  })[color];

  let r = random(), acc = 0;
  for (const s of strat) {
    acc += s.prob;
    if (r <= acc) return s.move;
  }
  return strat[strat.length - 1].move;
}
