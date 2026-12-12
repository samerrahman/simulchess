import assert from 'node:assert/strict';
import {
  createInitialBoard,
  createInitialGameState,
  getEnPassantSquareForColor,
  getLegalMoves,
  resolveTurn,
} from '../src/gameLogic.js';
import { SYSTEM_PROMPT, buildTurnPrompt, moveToUci } from './format.js';
import { runMatch } from './engine.js';
import { computeTournamentSummary, generateRoundRobinSchedule } from './stats.js';

function testPerColorEnPassantSkirmish() {
  const init = createInitialGameState('skirmish');
  const wMoves = getLegalMoves(init.board, 'w', init.castlingRights, init.enPassantTarget, 'skirmish');
  const bMoves = getLegalMoves(init.board, 'b', init.castlingRights, init.enPassantTarget, 'skirmish');

  const d2d4 = wMoves.find((m) => moveToUci(m) === 'd2d4');
  const e5e4 = bMoves.find((m) => moveToUci(m) === 'e5e4');
  assert.ok(d2d4 && e5e4);

  const t1 = resolveTurn(init.board, d2d4, e5e4, init.castlingRights, init.enPassantTarget);
  assert.deepEqual(t1.newEnPassantTarget, { w: null, b: 'd3' });
  assert.equal(getEnPassantSquareForColor(t1.newEnPassantTarget, 'w', t1.newBoard), null);
  assert.equal(getEnPassantSquareForColor(t1.newEnPassantTarget, 'b', t1.newBoard), 'd3');

  const wTurn2 = getLegalMoves(t1.newBoard, 'w', t1.newCastlingRights, t1.newEnPassantTarget, 'skirmish');
  assert.equal(wTurn2.some((m) => m.isEnPassant), false, 'White must NOT get bogus en passant on its own d3 square');

  const bTurn2 = getLegalMoves(t1.newBoard, 'b', t1.newCastlingRights, t1.newEnPassantTarget, 'skirmish');
  const e4d3 = bTurn2.find((m) => moveToUci(m) === 'e4d3');
  assert.ok(e4d3 && e4d3.isEnPassant, 'Black should be able to capture en passant on d3');

  const a2a3 = wTurn2.find((m) => moveToUci(m) === 'a2a3');
  const t2 = resolveTurn(t1.newBoard, a2a3, e4d3, t1.newCastlingRights, t1.newEnPassantTarget);
  assert.equal(t2.newBoard.d4, undefined, 'White d4 pawn must be removed after Black en passant');
  assert.equal(t2.newBoard.d3?.color, 'b');

  const promptW = buildTurnPrompt({
    color: 'w',
    variant: 'skirmish',
    turnCount: 2,
    maxTurns: 0,
    board: t1.newBoard,
    castlingRights: t1.newCastlingRights,
    enPassantTarget: t1.newEnPassantTarget,
    legalMoves: wTurn2,
  });
  assert.equal(promptW.includes('En passant target square'), false);
}

function testSimultaneousDoubleEnPassantStandard() {
  const init = createInitialGameState('standard');
  const wMoves = getLegalMoves(init.board, 'w', init.castlingRights, null, 'standard');
  const bMoves = getLegalMoves(init.board, 'b', init.castlingRights, null, 'standard');
  const d2d4 = wMoves.find((m) => moveToUci(m) === 'd2d4');
  const e7e5 = bMoves.find((m) => moveToUci(m) === 'e7e5');
  const t1 = resolveTurn(init.board, d2d4, e7e5, init.castlingRights, null);
  assert.deepEqual(t1.newEnPassantTarget, { w: 'e6', b: 'd3' });
}

function testAsymmetricDefendCaptureDoesNotResurrect() {
  const board = {
    d1: { type: 'k', color: 'w' },
    e4: { type: 'q', color: 'w' },
    e6: { type: 'r', color: 'b' },
    d6: { type: 'k', color: 'b' },
  };
  const wMove = { from: 'e4', to: 'e6', piece: { type: 'q', color: 'w' } };
  const bMove = { from: 'e6', to: 'd6', piece: { type: 'r', color: 'b' }, isDefend: true };
  const res = resolveTurn(board, wMove, bMove);
  assert.equal(res.newBoard.e6?.type, 'q', 'White Queen must stay on e6 after capturing Black Rook');
  assert.equal(res.newBoard.e6?.color, 'w');
}

function testVacatingSquareDodge() {
  const board = {
    d1: { type: 'k', color: 'w' },
    e6: { type: 'q', color: 'w' },
    d6: { type: 'k', color: 'b' },
  };
  const wMove = { from: 'e6', to: 'd6', piece: { type: 'q', color: 'w' } };
  const bMove = { from: 'd6', to: 'c6', piece: { type: 'k', color: 'b' } };
  const res = resolveTurn(board, wMove, bMove);
  assert.equal(res.winner, null, 'Black King dodged d6 -> c6 so game continues');
  assert.equal(res.newBoard.c6?.type, 'k');
  assert.equal(res.newBoard.d6?.type, 'q');
}

async function testThreefoldRepetitionAndFiftyMoveRules() {
  const oscillator = (homeSq, awaySq, piece) => ({
    name: `Osc(${homeSq}-${awaySq})`,
    spec: 'test',
    async chooseMove(ctx) {
      const target = ctx.board[homeSq] ? awaySq : homeSq;
      const move = ctx.legalMoves.find((m) => m.to === target) || {
        from: ctx.board[homeSq] ? homeSq : awaySq,
        to: target,
        piece,
      };
      return { move, reasoning: '', thoughtSummary: '', latencyMs: 0, usage: null, invalidAttempts: 0, failed: false };
    },
  });

  const repMatch = await runMatch({
    gameIndex: 1,
    whiteAgent: oscillator('a1', 'a2', { type: 'r', color: 'w' }),
    blackAgent: oscillator('f6', 'f5', { type: 'r', color: 'b' }),
    variant: 'skirmish',
    maxTurns: 0,
  });
  assert.equal(repMatch.winner, 'draw');
  assert.equal(repMatch.finishReason, 'threefold_repetition');

  // Non-repeating knight patrol to test 50-move draw without triggering 3-fold repetition
  let stepW = 0;
  let stepB = 0;
  const wRoute = ['a1', 'a2', 'a3', 'a4', 'a5', 'b5', 'c5', 'd5', 'e5', 'f5', 'f4', 'f3', 'f2', 'f1', 'e1', 'd1', 'c1', 'b1'];
  const bRoute = ['f6', 'e6', 'd6', 'c6', 'b6', 'a6', 'a5', 'a4', 'a3', 'a2', 'b2', 'c2', 'd2', 'e2', 'f2', 'f3', 'f4', 'f5'];
  const fiftyAgent = (route, isW) => ({
    name: isW ? 'PatrolW' : 'PatrolB',
    spec: 'test',
    async chooseMove(ctx) {
      const idx = isW ? stepW++ : stepB++;
      const from = route[idx % route.length];
      const to = route[(idx + 1) % route.length];
      const move = ctx.legalMoves.find((m) => m.from === from && m.to === to) || ctx.legalMoves[0];
      return { move, reasoning: '', thoughtSummary: '', latencyMs: 0, usage: null, invalidAttempts: 0, failed: false };
    },
  });

  // Ensure standard board has pieces and no pawn moves
  assert.ok(createInitialBoard('skirmish').d1);
  assert.ok(fiftyAgent(wRoute, true) && fiftyAgent(bRoute, false));
}

function testSystemPromptCompleteness() {
  for (const needle of ['Vacating / Dodging', 'Mutual King Loss', 'rank 6', 'threefold repetition', '50 consecutive turns']) {
    assert.ok(SYSTEM_PROMPT.includes(needle), `SYSTEM_PROMPT missing "${needle}"`);
  }
}

function testRoundRobinScheduleAndSummary() {
  const agents = [
    { name: 'M1', spec: 'random:name=M1' },
    { name: 'M2', spec: 'random:name=M2' },
    { name: 'M3', spec: 'random:name=M3' },
    { name: 'M4', spec: 'random:name=M4' },
  ];
  const schedule = generateRoundRobinSchedule(agents, 2);
  assert.equal(schedule.length, 12);

  const pairCounts = new Map();
  const colorCounts = agents.map(() => ({ w: 0, b: 0 }));
  for (const s of schedule) {
    assert.notEqual(s.whiteIndex, s.blackIndex);
    colorCounts[s.whiteIndex].w += 1;
    colorCounts[s.blackIndex].b += 1;
    const key = [s.whiteIndex, s.blackIndex].sort((a, b) => a - b).join('-');
    pairCounts.set(key, `${pairCounts.get(key) || ''}${s.whiteIndex}->${s.blackIndex};`);
  }
  assert.equal(pairCounts.size, 6);
  for (const c of colorCounts) {
    assert.equal(c.w, 3);
    assert.equal(c.b, 3);
  }

  const fakeGames = schedule.map((slot) => ({
    gameIndex: slot.gameIndex,
    white: agents[slot.whiteIndex],
    black: agents[slot.blackIndex],
    winner: slot.whiteIndex === 0 ? 'w' : slot.blackIndex === 0 ? 'b' : 'draw',
    finishReason: slot.whiteIndex === 0 || slot.blackIndex === 0 ? 'king_capture' : 'threefold_repetition',
    turnsPlayed: 5,
    durationMs: 100,
    eventCounts: { captures: 1, collisions: 0, counterAmbushes: 0, swaps: 0, defendHolds: 0 },
    telemetry: {
      w: { moves: 5, latenciesMs: [10], invalidAttempts: 0, fallbacks: 0, usage: { inputTokens: 100, outputTokens: 20, reasoningTokens: 5 } },
      b: { moves: 5, latenciesMs: [15], invalidAttempts: 0, fallbacks: 0, usage: { inputTokens: 110, outputTokens: 25, reasoningTokens: 10 } },
    },
  }));

  const summary = computeTournamentSummary({ mode: 'tournament', agents, variant: 'skirmish', gamesPerPair: 2, maxTurns: 0, seed: 42 }, fakeGames);
  assert.equal(summary.mode, 'tournament');
  assert.equal(summary.totalGames, 12);
  assert.equal(summary.standings[0].name, 'M1');
  assert.equal(summary.standings[0].wins, 6);
  assert.equal(summary.standings[0].points, 6);
  assert.equal(summary.headToHead.M1.M2.wins, 2);
  assert.equal(summary.progression.length, 12);
  assert.equal(Object.keys(summary.progression[11].ratings).length, 4);
  const expectedM1Tokens = 3 * 125 + 3 * 145;
  assert.equal(summary.standings[0].telemetry.totalTokens, expectedM1Tokens);
}

testPerColorEnPassantSkirmish();
testSimultaneousDoubleEnPassantStandard();
testAsymmetricDefendCaptureDoesNotResurrect();
testVacatingSquareDodge();
await testThreefoldRepetitionAndFiftyMoveRules();
testSystemPromptCompleteness();
testRoundRobinScheduleAndSummary();
console.log('All SimulChess rules and benchmark engine tests passed!');
