// Engine bot built on the move grader: solves each turn as a simultaneous game (one or two
// turns deep, material + king captures) and plays from the near-optimal mixed strategy.
// Sampling, not always the top move, because a predictable player is easy to exploit
// when both sides move at once.
import { getLegalMoves } from '../../src/gameLogic.js';
import { moveToUci } from '../format.js';
import { engineStrategy } from '../helpers.js';
import { createRng, deriveSeed } from '../prng.js';

export class EngineAgent {
  constructor(options = {}) {
    this.kind = 'engine';
    this.depth = options.depth !== undefined ? Number(options.depth) : 2;
    this.tau = options.tau !== undefined ? Number(options.tau) : 1;
    this.pick = options.pick || 'sample'; // 'sample' from the mix, or 'best' (highest value)
    // 'zero': a draw scores 0 (original). 'lead': a draw (mutual king capture or threefold
    // repetition) scores as losing the current material lead.
    this.draws = options.draws || 'zero';
    if (!['zero', 'lead'].includes(this.draws)) throw new Error(`engine draws must be zero or lead, got "${this.draws}"`);
    this.name = options.name || `Engine-${this.depth}`;
    this.spec = options.spec || `engine:depth=${this.depth}`;
  }

  validateConfig() {}

  async chooseMove(ctx) {
    const t0 = performance.now();
    const opp = ctx.color === 'w' ? 'b' : 'w';
    const mine = ctx.legalMoves;
    const theirs = getLegalMoves(ctx.board, opp, ctx.castlingRights, ctx.enPassantTarget, ctx.variant);
    const wl = ctx.color === 'w' ? mine : theirs, bl = ctx.color === 'w' ? theirs : mine;
    const opts = { tau: this.tau };
    if (this.draws === 'lead') {
      opts.drawLosesLead = true;
      if (ctx.positionCounts && ctx.positionKey) {
        opts.isRepetition = (tr) => (ctx.positionCounts.get(ctx.positionKey(tr.newBoard, tr.newCastlingRights, tr.newEnPassantTarget)) || 0) >= 2;
      }
    }
    const strat = engineStrategy(ctx.board, ctx.castlingRights, ctx.enPassantTarget, ctx.variant, wl, bl, this.depth, opts)[ctx.color];
    let choice;
    if (this.pick === 'best') {
      choice = strat.reduce((a, b) => (b.value > a.value ? b : a));
    } else {
      const rng = createRng(deriveSeed(ctx.seed, ctx.gameIndex, ctx.turnCount, ctx.color, 'engine'));
      let r = rng(), acc = 0;
      choice = strat[strat.length - 1];
      for (const s of strat) { acc += s.prob; if (r <= acc) { choice = s; break; } }
    }
    const top = [...strat].sort((a, b) => b.prob - a.prob).slice(0, 3).map((s) => `${moveToUci(s.move)} ${Math.round(s.prob * 100)}%`).join(', ');
    return {
      move: choice.move,
      reasoning: `engine depth ${this.depth}: played ${moveToUci(choice.move)} (value ${choice.value.toFixed(2)}); mix: ${top}`,
      latencyMs: performance.now() - t0,
      usage: null,
      invalidAttempts: 0,
      failed: false,
    };
  }
}
