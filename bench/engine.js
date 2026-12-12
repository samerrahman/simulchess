import {
  createInitialGameState,
  getLegalMoves,
  resolveTurn,
} from '../src/gameLogic.js';
import { moveToUci } from './format.js';
import { createRng, deriveSeed, pickRandom } from './prng.js';

function serializePositionKey(board, castlingRights, enPassantTarget) {
  const pieces = Object.keys(board || {})
    .sort()
    .map((sq) => `${sq}:${board[sq].color}${board[sq].type}`)
    .join(',');
  const cr = castlingRights
    ? `${castlingRights.w?.k ? 'K' : ''}${castlingRights.w?.q ? 'Q' : ''}${castlingRights.b?.k ? 'k' : ''}${castlingRights.b?.q ? 'q' : ''}`
    : '-';
  const ep = !enPassantTarget
    ? '-'
    : typeof enPassantTarget === 'string'
    ? enPassantTarget
    : `${enPassantTarget.w || '-'}/${enPassantTarget.b || '-'}`;
  return `${pieces}|${cr}|${ep}`;
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
}

function accumulateUsage(target, delta) {
  if (!delta) return;
  target.inputTokens += Number(delta.inputTokens || 0);
  target.outputTokens += Number(delta.outputTokens || 0);
  target.reasoningTokens += Number(delta.reasoningTokens || 0);
}

async function selectAgentMove(agent, ctx, onIllegal) {
  const result = await agent.chooseMove(ctx);
  if (!result.failed && result.move) {
    return { ...result, fallbackUsed: false };
  }

  if (onIllegal === 'random' && ctx.legalMoves.length > 0) {
    const rng = createRng(deriveSeed(ctx.seed, ctx.gameIndex, ctx.turnCount, ctx.color, 'fallback'));
    const fallbackMove = pickRandom(rng, ctx.legalMoves);
    return {
      ...result,
      move: fallbackMove,
      failed: false,
      fallbackUsed: true,
      reasoning: `[FALLBACK: ${result.error}] ${result.reasoning || ''}`.trim(),
    };
  }

  return { ...result, fallbackUsed: false };
}

export async function runMatch({
  gameIndex = 1,
  whiteAgent,
  blackAgent,
  variant = 'standard',
  maxTurns = 150,
  seed = 42,
  includeLegalMoves = true,
  onIllegal = 'forfeit',
}) {
  const startedAt = Date.now();
  const state = createInitialGameState(variant);
  let board = state.board;
  let castlingRights = state.castlingRights;
  let enPassantTarget = state.enPassantTarget;
  let capturedPieces = state.capturedPieces;
  const history = [];

  const telemetry = {
    w: {
      moves: 0,
      latenciesMs: [],
      invalidAttempts: 0,
      fallbacks: 0,
      usage: emptyUsage(),
      error: null,
    },
    b: {
      moves: 0,
      latenciesMs: [],
      invalidAttempts: 0,
      fallbacks: 0,
      usage: emptyUsage(),
      error: null,
    },
  };

  const eventCounts = {
    collisions: 0,
    counterAmbushes: 0,
    swaps: 0,
    captures: 0,
    defendHolds: 0,
  };

  let winner = null;
  let finishReason = null;
  let turnCount = 1;
  let turnsWithoutProgress = 0;
  const positionCounts = new Map([
    [serializePositionKey(board, castlingRights, enPassantTarget), 1],
  ]);

  while (maxTurns <= 0 || turnCount <= maxTurns) {
    const whiteLegal = getLegalMoves(board, 'w', castlingRights, enPassantTarget, variant);
    const blackLegal = getLegalMoves(board, 'b', castlingRights, enPassantTarget, variant);

    if (whiteLegal.length === 0 && blackLegal.length === 0) {
      winner = 'draw';
      finishReason = 'no_legal_moves';
      break;
    }
    if (whiteLegal.length === 0) {
      winner = 'b';
      finishReason = 'no_legal_moves';
      break;
    }
    if (blackLegal.length === 0) {
      winner = 'w';
      finishReason = 'no_legal_moves';
      break;
    }

    const commonCtx = {
      gameIndex,
      variant,
      turnCount,
      maxTurns,
      seed,
      board,
      castlingRights,
      enPassantTarget,
      capturedPieces,
      history,
      includeLegalMoves,
    };

    const [wChoice, bChoice] = await Promise.all([
      selectAgentMove(whiteAgent, { ...commonCtx, color: 'w', legalMoves: whiteLegal }, onIllegal),
      selectAgentMove(blackAgent, { ...commonCtx, color: 'b', legalMoves: blackLegal }, onIllegal),
    ]);

    telemetry.w.latenciesMs.push(Number(wChoice.latencyMs || 0));
    telemetry.b.latenciesMs.push(Number(bChoice.latencyMs || 0));
    telemetry.w.invalidAttempts += Number(wChoice.invalidAttempts || 0);
    telemetry.b.invalidAttempts += Number(bChoice.invalidAttempts || 0);
    if (wChoice.fallbackUsed) telemetry.w.fallbacks += 1;
    if (bChoice.fallbackUsed) telemetry.b.fallbacks += 1;
    accumulateUsage(telemetry.w.usage, wChoice.usage);
    accumulateUsage(telemetry.b.usage, bChoice.usage);

    if (wChoice.failed || bChoice.failed) {
      if (wChoice.failed) telemetry.w.error = wChoice.error || 'Move selection failed';
      if (bChoice.failed) telemetry.b.error = bChoice.error || 'Move selection failed';

      if (wChoice.failed && bChoice.failed) {
        winner = 'draw';
        finishReason = wChoice.failureType === 'api_error' || bChoice.failureType === 'api_error'
          ? 'api_error'
          : 'illegal_move';
      } else if (wChoice.failed) {
        winner = 'b';
        finishReason = wChoice.failureType === 'api_error' ? 'api_error' : 'illegal_move';
      } else {
        winner = 'w';
        finishReason = bChoice.failureType === 'api_error' ? 'api_error' : 'illegal_move';
      }
      break;
    }

    telemetry.w.moves += 1;
    telemetry.b.moves += 1;

    const wMove = wChoice.move;
    const bMove = bChoice.move;

    const turnResult = resolveTurn(board, wMove, bMove, castlingRights, enPassantTarget);

    for (const evt of turnResult.events || []) {
      if (evt.type === 'collision') eventCounts.collisions += 1;
      else if (evt.type === 'counter_ambush') eventCounts.counterAmbushes += 1;
      else if (evt.type === 'pass') eventCounts.swaps += 1;
      else if (evt.type === 'capture') eventCounts.captures += 1;
      else if (evt.type === 'defend_hold') eventCounts.defendHolds += 1;
    }

    const mergedCaptured = {
      w: [...capturedPieces.w, ...(turnResult.capturedPieces?.w || [])],
      b: [...capturedPieces.b, ...(turnResult.capturedPieces?.b || [])],
    };

    history.push({
      turn: turnCount,
      whiteMove: wMove.san || moveToUci(wMove),
      blackMove: bMove.san || moveToUci(bMove),
      whiteUci: moveToUci(wMove),
      blackUci: moveToUci(bMove),
      whiteIsDefend: Boolean(wMove.isDefend),
      blackIsDefend: Boolean(bMove.isDefend),
      whiteLatencyMs: Number((wChoice.latencyMs || 0).toFixed(2)),
      blackLatencyMs: Number((bChoice.latencyMs || 0).toFixed(2)),
      whiteReasoning: wChoice.reasoning || '',
      blackReasoning: bChoice.reasoning || '',
      whiteThought: String(wChoice.thoughtSummary || '').slice(0, 1200),
      blackThought: String(bChoice.thoughtSummary || '').slice(0, 1200),
      events: turnResult.events || [],
      boardAfter: turnResult.newBoard,
    });

    board = turnResult.newBoard;
    castlingRights = turnResult.newCastlingRights;
    enPassantTarget = turnResult.newEnPassantTarget;
    capturedPieces = mergedCaptured;

    if (turnResult.winner) {
      winner = turnResult.winner;
      finishReason = winner === 'draw' ? 'mutual_king_loss' : 'king_capture';
      break;
    }

    const madeProgress =
      (turnResult.capturedPieces?.w?.length || 0) > 0 ||
      (turnResult.capturedPieces?.b?.length || 0) > 0 ||
      wMove.piece?.type === 'p' ||
      bMove.piece?.type === 'p';

    turnsWithoutProgress = madeProgress ? 0 : turnsWithoutProgress + 1;

    const posKey = serializePositionKey(board, castlingRights, enPassantTarget);
    const seenCount = (positionCounts.get(posKey) || 0) + 1;
    positionCounts.set(posKey, seenCount);

    if (seenCount >= 3) {
      winner = 'draw';
      finishReason = 'threefold_repetition';
      break;
    }

    if (turnsWithoutProgress >= 50) {
      winner = 'draw';
      finishReason = 'fifty_move_rule';
      break;
    }

    turnCount += 1;
  }

  if (!winner) {
    winner = 'draw';
    finishReason = 'max_turns';
  }

  return {
    gameIndex,
    variant,
    seed,
    white: { name: whiteAgent.name, spec: whiteAgent.spec },
    black: { name: blackAgent.name, spec: blackAgent.spec },
    winner, // 'w' | 'b' | 'draw'
    finishReason,
    turnsPlayed: history.length,
    durationMs: Date.now() - startedAt,
    eventCounts,
    telemetry,
    history,
  };
}
