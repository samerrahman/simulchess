import { getLegalMoves, sqToFileRank, VARIANTS } from '../../src/gameLogic.js';
import { createRng, deriveSeed, pickRandom, sampleSoftmax } from '../prng.js';
import { PIECE_VALUES } from '../format.js';

function getMoveCaptureValue(move, board) {
  if (move.captured) {
    return move.captured.type === 'k' ? 1000 : (PIECE_VALUES[move.captured.type] || 1);
  }
  const target = board[move.to];
  if (target && target.color !== move.piece.color) {
    return target.type === 'k' ? 1000 : (PIECE_VALUES[target.type] || 1);
  }
  return 0;
}

function getPromotionBonus(move) {
  if (!move.promotion) return 0;
  return PIECE_VALUES[move.promotion] || 1;
}

export class RandomAgent {
  constructor(options = {}) {
    this.kind = 'stochastic';
    this.name = options.name || 'Random';
    this.spec = options.spec || 'random';
  }

  validateConfig() {}

  async chooseMove(ctx) {
    const t0 = performance.now();
    const rng = createRng(deriveSeed(ctx.seed, ctx.gameIndex, ctx.turnCount, ctx.color));
    const move = pickRandom(rng, ctx.legalMoves);
    return {
      move,
      reasoning: 'uniform random legal move',
      latencyMs: performance.now() - t0,
      usage: null,
      invalidAttempts: 0,
      failed: !move,
    };
  }
}

export class CaptureBiasedAgent {
  constructor(options = {}) {
    this.kind = 'stochastic';
    this.temperature = options.temp !== undefined ? Number(options.temp) : 0.5;
    this.name = options.name || `CaptureBias(t=${this.temperature})`;
    this.spec = options.spec || `capture:temp=${this.temperature}`;
  }

  validateConfig() {}

  async chooseMove(ctx) {
    const t0 = performance.now();
    const rng = createRng(deriveSeed(ctx.seed, ctx.gameIndex, ctx.turnCount, ctx.color));
    const moves = ctx.legalMoves;
    const varConfig = VARIANTS[ctx.variant] || VARIANTS.standard;
    const forwardDir = ctx.color === 'w' ? 1 : -1;

    const scores = moves.map((move) => {
      let score = 0;
      const capVal = getMoveCaptureValue(move, ctx.board);
      if (capVal >= 1000) {
        score += 120;
      } else if (capVal > 0) {
        score += capVal * 2.5;
      }

      if (move.promotion) {
        score += getPromotionBonus(move);
      }

      if (move.isDefend) {
        score -= 0.75;
      } else {
        const [, rFrom] = sqToFileRank(move.from);
        const [, rTo] = sqToFileRank(move.to);
        score += (rTo - rFrom) * forwardDir * 0.15;
        const [fTo] = sqToFileRank(move.to);
        const center = (varConfig.files - 1) / 2;
        score += (center - Math.abs(fTo - center)) * 0.08;
      }

      return score;
    });

    const move = sampleSoftmax(rng, moves, scores, this.temperature);
    return {
      move,
      reasoning: 'capture-biased stochastic policy',
      latencyMs: performance.now() - t0,
      usage: null,
      invalidAttempts: 0,
      failed: !move,
    };
  }
}

export class TacticalStochasticAgent {
  constructor(options = {}) {
    this.kind = 'stochastic';
    this.temperature = options.temp !== undefined ? Number(options.temp) : 0.45;
    this.name = options.name || `Tactical(t=${this.temperature})`;
    this.spec = options.spec || `tactical:temp=${this.temperature}`;
  }

  validateConfig() {}

  async chooseMove(ctx) {
    const t0 = performance.now();
    const rng = createRng(deriveSeed(ctx.seed, ctx.gameIndex, ctx.turnCount, ctx.color));
    const moves = ctx.legalMoves;
    const enemyColor = ctx.color === 'w' ? 'b' : 'w';
    const varConfig = VARIANTS[ctx.variant] || VARIANTS.standard;
    const center = (varConfig.files - 1) / 2;
    const forwardDir = ctx.color === 'w' ? 1 : -1;

    const enemyMoves = getLegalMoves(
      ctx.board,
      enemyColor,
      ctx.castlingRights,
      ctx.enPassantTarget,
      ctx.variant,
    );

    const enemyTargets = new Set();
    const enemyMinAttackerValue = new Map();
    for (const em of enemyMoves) {
      if (em.isDefend) continue;
      enemyTargets.add(em.to);
      const attackerVal = em.piece.type === 'k' ? 12 : (PIECE_VALUES[em.piece.type] || 1);
      const prev = enemyMinAttackerValue.get(em.to);
      if (prev === undefined || attackerVal < prev) {
        enemyMinAttackerValue.set(em.to, attackerVal);
      }
    }

    let ownKingSq = null;
    for (const sq in ctx.board) {
      const p = ctx.board[sq];
      if (p && p.color === ctx.color && p.type === 'k') {
        ownKingSq = sq;
        break;
      }
    }
    const ownKingInDanger = ownKingSq ? enemyTargets.has(ownKingSq) : false;

    const scores = moves.map((move) => {
      let score = 0;
      const attackerVal = move.piece.type === 'k' ? 12 : (PIECE_VALUES[move.piece.type] || 1);

      // 1. Immediate captures (King capture wins the game)
      const capVal = getMoveCaptureValue(move, ctx.board);
      if (capVal >= 1000) {
        score += 200;
      } else if (capVal > 0) {
        const riskDiscount = enemyTargets.has(move.to) ? attackerVal * 0.35 : 0;
        score += capVal * 3.0 - riskDiscount;
      }

      // 2. Promotion value
      if (move.promotion) {
        score += getPromotionBonus(move);
      }

      // 3. Defend & counter-ambush logic
      if (move.isDefend) {
        const defendedPiece = ctx.board[move.to];
        const defendedVal = defendedPiece?.type === 'k' ? 14 : (PIECE_VALUES[defendedPiece?.type] || 1);
        if (enemyTargets.has(move.to)) {
          score += defendedPiece?.type === 'k' ? 12 : Math.max(1.0, defendedVal - attackerVal * 0.3);
        } else {
          score -= 2.0;
        }
      } else {
        // 4. King safety & dodging simultaneous attacks
        if (move.piece.type === 'k') {
          if (enemyTargets.has(move.to)) {
            score -= 15;
          } else if (ownKingInDanger) {
            score += 9;
          }
        } else {
          if (enemyTargets.has(move.from)) {
            score += Math.min(4.0, attackerVal * 0.45);
          }
          if (enemyTargets.has(move.to) && capVal === 0) {
            score -= attackerVal * 0.4;
          }
        }

        // 5. Castling & positional center/advancement
        if (move.isCastling) {
          score += 1.8;
        }

        const [fTo, rTo] = sqToFileRank(move.to);
        const [, rFrom] = sqToFileRank(move.from);
        const centerDist = Math.abs(fTo - center) + Math.abs(rTo - center);
        score += Math.max(0, (varConfig.files - centerDist) * 0.14);

        if (move.piece.type === 'p') {
          score += (rTo - rFrom) * forwardDir * 0.35;
        } else if (move.piece.type === 'n' || move.piece.type === 'b') {
          const isBackRank = ctx.color === 'w' ? rFrom === 0 : rFrom === varConfig.ranks - 1;
          if (isBackRank) score += 0.6;
        }
      }

      return score;
    });

    const move = sampleSoftmax(rng, moves, scores, this.temperature);
    return {
      move,
      reasoning: 'tactical stochastic policy',
      latencyMs: performance.now() - t0,
      usage: null,
      invalidAttempts: 0,
      failed: !move,
    };
  }
}
