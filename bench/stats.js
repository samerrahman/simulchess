import { calculateGlicko2Match, GLICKO_DEFAULTS } from '../src/glicko2.js';
import { emptyDrawStats, accumulateDrawStats, finalizeDrawStats, formatDrawLine, DRAW_TABLE_HEADER, DEFAULT_LEAD_THRESHOLD } from './draws.js';

function percentile(sorted, p) {
  if (!sorted || sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function summarizeLatencies(latencies) {
  if (!latencies || latencies.length === 0) {
    return { avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    avgMs: Number((sum / sorted.length).toFixed(2)),
    p50Ms: Number(percentile(sorted, 50).toFixed(2)),
    p95Ms: Number(percentile(sorted, 95).toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
  };
}

function computeScoreConfidenceInterval(scores) {
  const n = scores.length;
  if (n === 0) return { mean: 0.5, low: 0, high: 1 };
  const mean = scores.reduce((a, b) => a + b, 0) / n;
  if (n === 1) return { mean, low: 0, high: 1 };

  const variance = scores.reduce((acc, s) => acc + (s - mean) * (s - mean), 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  const z = 1.96;
  return {
    mean,
    low: Math.max(0, mean - z * se),
    high: Math.min(1, mean + z * se),
  };
}

function scoreToEloDiff(score) {
  const clamped = Math.min(0.995, Math.max(0.005, score));
  return Math.round(-400 * Math.log10((1 / clamped) - 1));
}

export function computeBenchmarkSummary(config, games) {
  const orderedGames = [...games].sort((a, b) => a.gameIndex - b.gameIndex);
  const nameA = config.nameA;
  const nameB = config.nameB;

  const recordA = {
    wins: 0,
    losses: 0,
    draws: 0,
    asWhite: { wins: 0, losses: 0, draws: 0 },
    asBlack: { wins: 0, losses: 0, draws: 0 },
  };
  const recordB = {
    wins: 0,
    losses: 0,
    draws: 0,
    asWhite: { wins: 0, losses: 0, draws: 0 },
    asBlack: { wins: 0, losses: 0, draws: 0 },
  };

  const telemetryByAgent = {
    a: {
      name: nameA,
      spec: config.specA,
      moves: 0,
      latenciesMs: [],
      invalidAttempts: 0,
      forfeits: 0,
      fallbacks: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
    b: {
      name: nameB,
      spec: config.specB,
      moves: 0,
      latenciesMs: [],
      invalidAttempts: 0,
      forfeits: 0,
      fallbacks: 0,
      inputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
    },
  };

  const finishReasons = {};
  const eventTotals = {
    collisions: 0,
    counterAmbushes: 0,
    swaps: 0,
    captures: 0,
    defendHolds: 0,
  };
  const turnsList = [];
  const scoresA = [];
  const progression = [];
  let cumCaptures = 0;
  let cumCollisions = 0;
  let cumCounterAmbushes = 0;
  let cumSwaps = 0;
  let cumTokensA = 0;
  let cumTokensB = 0;

  const drawA = emptyDrawStats();
  const drawB = emptyDrawStats();
  let glickoA = { rating: GLICKO_DEFAULTS.RATING, rd: GLICKO_DEFAULTS.RD, vol: GLICKO_DEFAULTS.VOLATILITY };
  let glickoB = { rating: GLICKO_DEFAULTS.RATING, rd: GLICKO_DEFAULTS.RD, vol: GLICKO_DEFAULTS.VOLATILITY };

  for (const game of orderedGames) {
    const aIsWhite = game.white.name === nameA && game.white.spec === config.specA;
    const aSide = aIsWhite ? 'w' : 'b';
    const bSide = aIsWhite ? 'b' : 'w';

    finishReasons[game.finishReason] = (finishReasons[game.finishReason] || 0) + 1;
    turnsList.push(game.turnsPlayed);
    accumulateDrawStats(game, aIsWhite ? drawA : drawB, aIsWhite ? drawB : drawA);

    for (const k of Object.keys(eventTotals)) {
      eventTotals[k] += Number(game.eventCounts?.[k] || 0);
    }

    let scoreA = 0.5;
    if (game.winner === aSide) {
      scoreA = 1;
      recordA.wins += 1;
      recordB.losses += 1;
      recordA[aIsWhite ? 'asWhite' : 'asBlack'].wins += 1;
      recordB[aIsWhite ? 'asBlack' : 'asWhite'].losses += 1;
    } else if (game.winner === bSide) {
      scoreA = 0;
      recordA.losses += 1;
      recordB.wins += 1;
      recordA[aIsWhite ? 'asWhite' : 'asBlack'].losses += 1;
      recordB[aIsWhite ? 'asBlack' : 'asWhite'].wins += 1;
    } else {
      recordA.draws += 1;
      recordB.draws += 1;
      recordA[aIsWhite ? 'asWhite' : 'asBlack'].draws += 1;
      recordB[aIsWhite ? 'asBlack' : 'asWhite'].draws += 1;
    }

    scoresA.push(scoreA);

    const gRes = calculateGlicko2Match(glickoA, glickoB, scoreA);
    glickoA = { rating: gRes.player1.rating, rd: gRes.player1.rd, vol: gRes.player1.vol };
    glickoB = { rating: gRes.player2.rating, rd: gRes.player2.rd, vol: gRes.player2.vol };

    const telA = game.telemetry?.[aSide];
    const telB = game.telemetry?.[bSide];

    for (const [key, tel] of [['a', telA], ['b', telB]]) {
      if (!tel) continue;
      telemetryByAgent[key].moves += Number(tel.moves || 0);
      telemetryByAgent[key].latenciesMs.push(...(tel.latenciesMs || []));
      telemetryByAgent[key].invalidAttempts += Number(tel.invalidAttempts || 0);
      telemetryByAgent[key].fallbacks += Number(tel.fallbacks || 0);
      if (tel.error) telemetryByAgent[key].forfeits += 1;
      telemetryByAgent[key].inputTokens += Number(tel.usage?.inputTokens || 0);
      telemetryByAgent[key].outputTokens += Number(tel.usage?.outputTokens || 0);
      telemetryByAgent[key].reasoningTokens += Number(tel.usage?.reasoningTokens || 0);
    }

    const aLat = telA?.latenciesMs || [];
    const bLat = telB?.latenciesMs || [];
    const aAvgLatencyMs = aLat.length > 0 ? Number((aLat.reduce((x, y) => x + y, 0) / aLat.length).toFixed(2)) : 0;
    const bAvgLatencyMs = bLat.length > 0 ? Number((bLat.reduce((x, y) => x + y, 0) / bLat.length).toFixed(2)) : 0;
    const aTokens = Number(telA?.usage?.inputTokens || 0) + Number(telA?.usage?.outputTokens || 0) + Number(telA?.usage?.reasoningTokens || 0);
    const bTokens = Number(telB?.usage?.inputTokens || 0) + Number(telB?.usage?.outputTokens || 0) + Number(telB?.usage?.reasoningTokens || 0);
    const cumScoreMean = scoresA.reduce((x, y) => x + y, 0) / scoresA.length;
    const cumScoreAPct = Number((cumScoreMean * 100).toFixed(2));

    cumCaptures += Number(game.eventCounts?.captures || 0);
    cumCollisions += Number(game.eventCounts?.collisions || 0);
    cumCounterAmbushes += Number(game.eventCounts?.counterAmbushes || 0);
    cumSwaps += Number(game.eventCounts?.swaps || 0);
    cumTokensA += aTokens;
    cumTokensB += bTokens;

    progression.push({
      gameIndex: game.gameIndex,
      white: game.white.name,
      black: game.black.name,
      winner: game.winner,
      finishReason: game.finishReason,
      turns: game.turnsPlayed,
      durationMs: game.durationMs,
      scoreA,
      cumScoreAPct,
      runningEloDiff: scoreToEloDiff(cumScoreMean),
      runningAvgTurns: Number((turnsList.reduce((x, y) => x + y, 0) / turnsList.length).toFixed(2)),
      cumWinsA: recordA.wins,
      cumLossesA: recordA.losses,
      cumDrawsA: recordA.draws,
      glickoA: { rating: glickoA.rating, rd: glickoA.rd },
      glickoB: { rating: glickoB.rating, rd: glickoB.rd },
      captures: Number(game.eventCounts?.captures || 0),
      collisions: Number(game.eventCounts?.collisions || 0),
      counterAmbushes: Number(game.eventCounts?.counterAmbushes || 0),
      swaps: Number(game.eventCounts?.swaps || 0),
      defendHolds: Number(game.eventCounts?.defendHolds || 0),
      cumCaptures,
      cumCollisions,
      cumCounterAmbushes,
      cumSwaps,
      aAvgLatencyMs,
      bAvgLatencyMs,
      aInvalidAttempts: Number(telA?.invalidAttempts || 0),
      bInvalidAttempts: Number(telB?.invalidAttempts || 0),
      aTokens,
      bTokens,
      cumTokensA,
      cumTokensB,
    });
  }

  const ci = computeScoreConfidenceInterval(scoresA);
  const totalGames = orderedGames.length;
  const avgTurns = totalGames > 0 ? Number((turnsList.reduce((a, b) => a + b, 0) / totalGames).toFixed(1)) : 0;
  const minTurns = totalGames > 0 ? Math.min(...turnsList) : 0;
  const maxTurnsObserved = totalGames > 0 ? Math.max(...turnsList) : 0;

  return {
    config,
    totalGames,
    scoreA: {
      pct: Number((ci.mean * 100).toFixed(1)),
      ci95LowPct: Number((ci.low * 100).toFixed(1)),
      ci95HighPct: Number((ci.high * 100).toFixed(1)),
      eloDiff: scoreToEloDiff(ci.mean),
    },
    agents: {
      a: {
        ...recordA,
        glicko2: glickoA,
        drawStats: finalizeDrawStats(drawA, totalGames),
        telemetry: {
          ...telemetryByAgent.a,
          latency: summarizeLatencies(telemetryByAgent.a.latenciesMs),
        },
      },
      b: {
        ...recordB,
        glicko2: glickoB,
        drawStats: finalizeDrawStats(drawB, totalGames),
        telemetry: {
          ...telemetryByAgent.b,
          latency: summarizeLatencies(telemetryByAgent.b.latenciesMs),
        },
      },
    },
    turns: { avg: avgTurns, min: minTurns, max: maxTurnsObserved },
    finishReasons,
    eventTotals,
    progression,
  };
}

export function formatConsoleSummary(summary) {
  const { config, totalGames, scoreA, agents, turns, finishReasons, eventTotals } = summary;
  const a = agents.a;
  const b = agents.b;

  const lines = [
    '',
    '========================================================================',
    `SimulChess Benchmark Results (${totalGames} games, variant=${config.variant})`,
    '========================================================================',
    `Agent A: ${config.nameA} (${config.specA})`,
    `Agent B: ${config.nameB} (${config.specB})`,
    '------------------------------------------------------------------------',
    `Agent A Score : ${scoreA.pct}% (95% CI: ${scoreA.ci95LowPct}% - ${scoreA.ci95HighPct}%) | Est. Elo diff: ${scoreA.eloDiff >= 0 ? '+' : ''}${scoreA.eloDiff}`,
    `Agent A W-L-D : ${a.wins}-${a.losses}-${a.draws}  (White: ${a.asWhite.wins}-${a.asWhite.losses}-${a.asWhite.draws}, Black: ${a.asBlack.wins}-${a.asBlack.losses}-${a.asBlack.draws})`,
    `Agent B W-L-D : ${b.wins}-${b.losses}-${b.draws}  (White: ${b.asWhite.wins}-${b.asWhite.losses}-${b.asWhite.draws}, Black: ${b.asBlack.wins}-${b.asBlack.losses}-${b.asBlack.draws})`,
    `Glicko-2      : ${config.nameA} = ${a.glicko2.rating} (RD ${a.glicko2.rd}) | ${config.nameB} = ${b.glicko2.rating} (RD ${b.glicko2.rd})`,
    '------------------------------------------------------------------------',
    `Turns / game  : avg=${turns.avg}, min=${turns.min}, max=${turns.max}`,
    `Finish reasons: ${Object.entries(finishReasons).map(([k, v]) => `${k}=${v}`).join(', ')}`,
    `Combat events : captures=${eventTotals.captures}, collisions=${eventTotals.collisions}, counterAmbushes=${eventTotals.counterAmbushes}, swaps=${eventTotals.swaps}, defendHolds=${eventTotals.defendHolds}`,
    '------------------------------------------------------------------------',
    `${config.nameA} telemetry : moves=${a.telemetry.moves}, avg=${a.telemetry.latency.avgMs}ms, p95=${a.telemetry.latency.p95Ms}ms, invalid=${a.telemetry.invalidAttempts}, forfeits=${a.telemetry.forfeits}, tokens(in/out/reason)=${a.telemetry.inputTokens}/${a.telemetry.outputTokens}/${a.telemetry.reasoningTokens}`,
    `${config.nameB} telemetry : moves=${b.telemetry.moves}, avg=${b.telemetry.latency.avgMs}ms, p95=${b.telemetry.latency.p95Ms}ms, invalid=${b.telemetry.invalidAttempts}, forfeits=${b.telemetry.forfeits}, tokens(in/out/reason)=${b.telemetry.inputTokens}/${b.telemetry.outputTokens}/${b.telemetry.reasoningTokens}`,
    '========================================================================',
  ];

  return lines.join('\n');
}

function drawSection(rows) {
  if (!rows.every(([, d]) => d)) return [];
  return [
    '## Unforced Draws',
    '',
    `Draws by repetition, the 50-move rule, the turn cap, or mutual king capture while ahead by at least ${DEFAULT_LEAD_THRESHOLD} pawns of material. Reprieves are draws the agent got while behind.`,
    '',
    ...DRAW_TABLE_HEADER,
    ...rows.map(([name, d]) => formatDrawLine(name, d)),
    '',
  ];
}

export function formatMarkdownReport(summary) {
  const { config, totalGames, scoreA, agents, turns, finishReasons, eventTotals } = summary;
  const a = agents.a;
  const b = agents.b;

  const lines = [
    `# SimulChess Benchmark Report`,
    '',
    `- **Matchup**: \`${config.nameA}\` (\`${config.specA}\`) vs \`${config.nameB}\` (\`${config.specB}\`)`,
    `- **Variant**: \`${config.variant}\``,
    `- **Games**: ${totalGames} (swap colors: ${config.swapColors ? 'yes' : 'no'}, maxTurns: ${config.maxTurns}, seed: ${config.seed})`,
    `- **Score (${config.nameA})**: **${scoreA.pct}%** (95% CI: ${scoreA.ci95LowPct}% – ${scoreA.ci95HighPct}%, Est. Elo diff: \`${scoreA.eloDiff >= 0 ? '+' : ''}${scoreA.eloDiff}\`)`,
    '',
    '## Standings & Ratings',
    '',
    '| Agent | Wins | Losses | Draws | As White (W-L-D) | As Black (W-L-D) | Glicko-2 Rating |',
    '| --- | ---: | ---: | ---: | --- | --- | --- |',
    `| ${config.nameA} | ${a.wins} | ${a.losses} | ${a.draws} | ${a.asWhite.wins}-${a.asWhite.losses}-${a.asWhite.draws} | ${a.asBlack.wins}-${a.asBlack.losses}-${a.asBlack.draws} | ${a.glicko2.rating} (RD ${a.glicko2.rd}) |`,
    `| ${config.nameB} | ${b.wins} | ${b.losses} | ${b.draws} | ${b.asWhite.wins}-${b.asWhite.losses}-${b.asWhite.draws} | ${b.asBlack.wins}-${b.asBlack.losses}-${b.asBlack.draws} | ${b.glicko2.rating} (RD ${b.glicko2.rd}) |`,
    '',
    '## Agent Telemetry',
    '',
    '| Agent | Moves | Avg Latency | p95 Latency | Invalid Attempts | Forfeits | Fallbacks | Input Tokens | Output Tokens | Reasoning Tokens |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    `| ${config.nameA} | ${a.telemetry.moves} | ${a.telemetry.latency.avgMs} ms | ${a.telemetry.latency.p95Ms} ms | ${a.telemetry.invalidAttempts} | ${a.telemetry.forfeits} | ${a.telemetry.fallbacks} | ${a.telemetry.inputTokens} | ${a.telemetry.outputTokens} | ${a.telemetry.reasoningTokens} |`,
    `| ${config.nameB} | ${b.telemetry.moves} | ${b.telemetry.latency.avgMs} ms | ${b.telemetry.latency.p95Ms} ms | ${b.telemetry.invalidAttempts} | ${b.telemetry.forfeits} | ${b.telemetry.fallbacks} | ${b.telemetry.inputTokens} | ${b.telemetry.outputTokens} | ${b.telemetry.reasoningTokens} |`,
    '',
    ...drawSection([[config.nameA, a.drawStats], [config.nameB, b.drawStats]]),
    '## Game & Combat Summary',
    '',
    `- **Turns per game**: avg ${turns.avg} (min ${turns.min}, max ${turns.max})`,
    `- **Finish reasons**: ${Object.entries(finishReasons).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Combat events**: captures=${eventTotals.captures}, collisions=${eventTotals.collisions}, counter-ambushes=${eventTotals.counterAmbushes}, swaps=${eventTotals.swaps}, defend-holds=${eventTotals.defendHolds}`,
    '',
  ];

  return lines.join('\n');
}

export function generateRoundRobinSchedule(agents, gamesPerPair = 2) {
  if (!Array.isArray(agents) || agents.length < 2) {
    throw new Error('Round-robin tournament requires at least 2 agents.');
  }
  const cycles = Math.max(1, Math.floor(gamesPerPair));
  const indices = agents.map((_, idx) => idx);
  if (indices.length % 2 === 1) {
    indices.push(null); // bye slot for odd player counts
  }

  const n = indices.length;
  const numRounds = n - 1;
  const half = n / 2;
  const basePairs = [];

  const rot = [...indices];
  for (let round = 0; round < numRounds; round++) {
    for (let i = 0; i < half; i++) {
      const a = rot[i];
      const b = rot[n - 1 - i];
      if (a === null || b === null) continue;
      // Alternate White/Black across rounds and boards for fair color distribution
      const swapBase = (round + i) % 2 === 1;
      basePairs.push({
        round: round + 1,
        whiteIndex: swapBase ? b : a,
        blackIndex: swapBase ? a : b,
      });
    }
    const last = rot.pop();
    rot.splice(1, 0, last);
  }

  const schedule = [];
  let gameIndex = 1;
  for (let cycle = 0; cycle < cycles; cycle++) {
    const flipCycle = cycle % 2 === 1;
    for (const pair of basePairs) {
      schedule.push({
        gameIndex: gameIndex++,
        round: cycle * numRounds + pair.round,
        cycle: cycle + 1,
        whiteIndex: flipCycle ? pair.blackIndex : pair.whiteIndex,
        blackIndex: flipCycle ? pair.whiteIndex : pair.blackIndex,
      });
    }
  }

  return schedule;
}

export function computeTournamentSummary(config, games) {
  const orderedGames = [...games].sort((a, b) => a.gameIndex - b.gameIndex);
  const agentList = config.agents || [];
  const statsByName = new Map();
  const glickoByName = new Map();
  const scoresByName = new Map();
  const headToHead = {};

  for (const agent of agentList) {
    statsByName.set(agent.name, {
      name: agent.name,
      spec: agent.spec,
      wins: 0,
      losses: 0,
      draws: 0,
      gamesPlayed: 0,
      points: 0,
      scorePct: 0,
      asWhite: { wins: 0, losses: 0, draws: 0 },
      asBlack: { wins: 0, losses: 0, draws: 0 },
      telemetry: {
        moves: 0,
        latenciesMs: [],
        invalidAttempts: 0,
        forfeits: 0,
        fallbacks: 0,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
      },
    });
    glickoByName.set(agent.name, {
      rating: GLICKO_DEFAULTS.RATING,
      rd: GLICKO_DEFAULTS.RD,
      vol: GLICKO_DEFAULTS.VOLATILITY,
    });
    scoresByName.set(agent.name, []);
    headToHead[agent.name] = {};
    for (const opp of agentList) {
      if (opp.name === agent.name) continue;
      headToHead[agent.name][opp.name] = { wins: 0, losses: 0, draws: 0, games: 0, points: 0 };
    }
  }

  function ensureAgent(agentMeta) {
    if (statsByName.has(agentMeta.name)) return;
    statsByName.set(agentMeta.name, {
      name: agentMeta.name,
      spec: agentMeta.spec,
      wins: 0,
      losses: 0,
      draws: 0,
      gamesPlayed: 0,
      points: 0,
      scorePct: 0,
      asWhite: { wins: 0, losses: 0, draws: 0 },
      asBlack: { wins: 0, losses: 0, draws: 0 },
      telemetry: {
        moves: 0,
        latenciesMs: [],
        invalidAttempts: 0,
        forfeits: 0,
        fallbacks: 0,
        inputTokens: 0,
        outputTokens: 0,
        reasoningTokens: 0,
        totalTokens: 0,
      },
    });
    glickoByName.set(agentMeta.name, {
      rating: GLICKO_DEFAULTS.RATING,
      rd: GLICKO_DEFAULTS.RD,
      vol: GLICKO_DEFAULTS.VOLATILITY,
    });
    scoresByName.set(agentMeta.name, []);
    headToHead[agentMeta.name] = headToHead[agentMeta.name] || {};
  }

  const finishReasons = {};
  const eventTotals = {
    collisions: 0,
    counterAmbushes: 0,
    swaps: 0,
    captures: 0,
    defendHolds: 0,
  };
  const turnsList = [];
  const progression = [];
  let cumCaptures = 0;
  let cumCollisions = 0;
  let cumCounterAmbushes = 0;
  let cumSwaps = 0;
  const drawByName = new Map();
  const drawOf = (name) => {
    if (!drawByName.has(name)) drawByName.set(name, emptyDrawStats());
    return drawByName.get(name);
  };

  for (const game of orderedGames) {
    ensureAgent(game.white);
    ensureAgent(game.black);
    const wName = game.white.name;
    const bName = game.black.name;
    const wStat = statsByName.get(wName);
    const bStat = statsByName.get(bName);

    finishReasons[game.finishReason] = (finishReasons[game.finishReason] || 0) + 1;
    turnsList.push(game.turnsPlayed);
    accumulateDrawStats(game, drawOf(wName), drawOf(bName));
    for (const k of Object.keys(eventTotals)) {
      eventTotals[k] += Number(game.eventCounts?.[k] || 0);
    }

    let scoreW = 0.5;
    if (game.winner === 'w') {
      scoreW = 1;
      wStat.wins += 1;
      wStat.asWhite.wins += 1;
      bStat.losses += 1;
      bStat.asBlack.losses += 1;
    } else if (game.winner === 'b') {
      scoreW = 0;
      wStat.losses += 1;
      wStat.asWhite.losses += 1;
      bStat.wins += 1;
      bStat.asBlack.wins += 1;
    } else {
      wStat.draws += 1;
      wStat.asWhite.draws += 1;
      bStat.draws += 1;
      bStat.asBlack.draws += 1;
    }

    wStat.gamesPlayed += 1;
    bStat.gamesPlayed += 1;
    wStat.points = Number((wStat.wins + 0.5 * wStat.draws).toFixed(1));
    bStat.points = Number((bStat.wins + 0.5 * bStat.draws).toFixed(1));
    wStat.scorePct = Number(((wStat.points / wStat.gamesPlayed) * 100).toFixed(1));
    bStat.scorePct = Number(((bStat.points / bStat.gamesPlayed) * 100).toFixed(1));

    scoresByName.get(wName).push(scoreW);
    scoresByName.get(bName).push(1 - scoreW);

    headToHead[wName][bName] = headToHead[wName][bName] || { wins: 0, losses: 0, draws: 0, games: 0, points: 0 };
    headToHead[bName][wName] = headToHead[bName][wName] || { wins: 0, losses: 0, draws: 0, games: 0, points: 0 };
    const hW = headToHead[wName][bName];
    const hB = headToHead[bName][wName];
    hW.games += 1;
    hB.games += 1;
    if (scoreW === 1) {
      hW.wins += 1;
      hW.points += 1;
      hB.losses += 1;
    } else if (scoreW === 0) {
      hB.wins += 1;
      hB.points += 1;
      hW.losses += 1;
    } else {
      hW.draws += 1;
      hW.points += 0.5;
      hB.draws += 1;
      hB.points += 0.5;
    }

    const gRes = calculateGlicko2Match(glickoByName.get(wName), glickoByName.get(bName), scoreW);
    glickoByName.set(wName, { rating: gRes.player1.rating, rd: gRes.player1.rd, vol: gRes.player1.vol });
    glickoByName.set(bName, { rating: gRes.player2.rating, rd: gRes.player2.rd, vol: gRes.player2.vol });

    for (const [stat, tel] of [[wStat, game.telemetry?.w], [bStat, game.telemetry?.b]]) {
      if (!tel) continue;
      stat.telemetry.moves += Number(tel.moves || 0);
      stat.telemetry.latenciesMs.push(...(tel.latenciesMs || []));
      stat.telemetry.invalidAttempts += Number(tel.invalidAttempts || 0);
      stat.telemetry.fallbacks += Number(tel.fallbacks || 0);
      if (tel.error) stat.telemetry.forfeits += 1;
      const inTok = Number(tel.usage?.inputTokens || 0);
      const outTok = Number(tel.usage?.outputTokens || 0);
      const rsnTok = Number(tel.usage?.reasoningTokens || 0);
      stat.telemetry.inputTokens += inTok;
      stat.telemetry.outputTokens += outTok;
      stat.telemetry.reasoningTokens += rsnTok;
      stat.telemetry.totalTokens += inTok + outTok + rsnTok;
    }

    cumCaptures += Number(game.eventCounts?.captures || 0);
    cumCollisions += Number(game.eventCounts?.collisions || 0);
    cumCounterAmbushes += Number(game.eventCounts?.counterAmbushes || 0);
    cumSwaps += Number(game.eventCounts?.swaps || 0);

    const ratingsSnapshot = {};
    for (const [name, gVal] of glickoByName.entries()) {
      const s = statsByName.get(name);
      ratingsSnapshot[name] = {
        rating: gVal.rating,
        rd: gVal.rd,
        scorePct: s.scorePct,
        wins: s.wins,
        losses: s.losses,
        draws: s.draws,
        cumTokens: s.telemetry.totalTokens,
      };
    }

    progression.push({
      gameIndex: game.gameIndex,
      white: wName,
      black: bName,
      winner: game.winner,
      finishReason: game.finishReason,
      turns: game.turnsPlayed,
      durationMs: game.durationMs,
      captures: Number(game.eventCounts?.captures || 0),
      collisions: Number(game.eventCounts?.collisions || 0),
      counterAmbushes: Number(game.eventCounts?.counterAmbushes || 0),
      swaps: Number(game.eventCounts?.swaps || 0),
      defendHolds: Number(game.eventCounts?.defendHolds || 0),
      cumCaptures,
      cumCollisions,
      cumCounterAmbushes,
      cumSwaps,
      runningAvgTurns: Number((turnsList.reduce((x, y) => x + y, 0) / turnsList.length).toFixed(2)),
      ratings: ratingsSnapshot,
    });
  }

  const standings = Array.from(statsByName.values())
    .map((stat) => {
      const ci = computeScoreConfidenceInterval(scoresByName.get(stat.name) || []);
      return {
        ...stat,
        ci95LowPct: Number((ci.low * 100).toFixed(1)),
        ci95HighPct: Number((ci.high * 100).toFixed(1)),
        glicko2: glickoByName.get(stat.name),
        drawStats: finalizeDrawStats(drawByName.get(stat.name) || emptyDrawStats(), stat.gamesPlayed),
        telemetry: {
          ...stat.telemetry,
          latency: summarizeLatencies(stat.telemetry.latenciesMs),
        },
      };
    })
    .sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if ((b.glicko2?.rating || 0) !== (a.glicko2?.rating || 0)) {
        return (b.glicko2?.rating || 0) - (a.glicko2?.rating || 0);
      }
      return b.wins - a.wins;
    })
    .map((entry, idx) => ({ rank: idx + 1, ...entry }));

  const totalGames = orderedGames.length;
  const avgTurns = totalGames > 0 ? Number((turnsList.reduce((a, b) => a + b, 0) / totalGames).toFixed(1)) : 0;
  const minTurns = totalGames > 0 ? Math.min(...turnsList) : 0;
  const maxTurnsObserved = totalGames > 0 ? Math.max(...turnsList) : 0;

  return {
    mode: 'tournament',
    config,
    totalGames,
    standings,
    headToHead,
    turns: { avg: avgTurns, min: minTurns, max: maxTurnsObserved },
    finishReasons,
    eventTotals,
    progression,
  };
}

export function formatTournamentConsoleSummary(summary) {
  const { config, totalGames, standings, headToHead, turns, finishReasons, eventTotals } = summary;
  const names = standings.map((s) => s.name);

  const lines = [
    '',
    '========================================================================',
    `SimulChess Round-Robin Tournament (${totalGames} games, variant=${config.variant})`,
    '========================================================================',
    'Standings:',
  ];

  for (const s of standings) {
    lines.push(
      `  #${s.rank} ${s.name.padEnd(28, ' ')} | ${s.wins}-${s.losses}-${s.draws} | Pts=${s.points}/${s.gamesPlayed} (${s.scorePct}%) | Glicko-2=${s.glicko2.rating} (RD ${s.glicko2.rd})`,
    );
  }

  lines.push('------------------------------------------------------------------------', 'Head-to-Head (W-L-D from row perspective):');
  for (const rowName of names) {
    const cells = names.map((colName) => {
      if (rowName === colName) return '---';
      const rec = headToHead?.[rowName]?.[colName];
      return rec ? `${rec.wins}-${rec.losses}-${rec.draws}` : '0-0-0';
    });
    lines.push(`  ${rowName.padEnd(28, ' ')}: ${cells.join(' | ')}`);
  }

  lines.push('------------------------------------------------------------------------');
  lines.push(`Turns / game  : avg=${turns.avg}, min=${turns.min}, max=${turns.max}`);
  lines.push(`Finish reasons: ${Object.entries(finishReasons).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  lines.push(`Combat events : captures=${eventTotals.captures}, collisions=${eventTotals.collisions}, counterAmbushes=${eventTotals.counterAmbushes}, swaps=${eventTotals.swaps}, defendHolds=${eventTotals.defendHolds}`);
  lines.push('------------------------------------------------------------------------', 'Telemetry:');

  for (const s of standings) {
    const t = s.telemetry;
    lines.push(
      `  ${s.name.padEnd(28, ' ')} | moves=${t.moves}, avg=${t.latency.avgMs}ms, p95=${t.latency.p95Ms}ms, invalid=${t.invalidAttempts}, forfeits=${t.forfeits}, tok(in/out/rsn/tot)=${t.inputTokens}/${t.outputTokens}/${t.reasoningTokens}/${t.totalTokens}`,
    );
  }
  lines.push('========================================================================');

  return lines.join('\n');
}

export function formatTournamentMarkdownReport(summary) {
  const { config, totalGames, standings, headToHead, turns, finishReasons, eventTotals } = summary;
  const names = standings.map((s) => s.name);

  const lines = [
    '# SimulChess Round-Robin Tournament Report',
    '',
    `- **Models**: ${standings.map((s) => `\`${s.name}\` (\`${s.spec}\`)`).join(', ')}`,
    `- **Variant**: \`${config.variant}\``,
    `- **Games**: ${totalGames} (${config.gamesPerPair} per pair, maxTurns: ${config.maxTurns}, seed: ${config.seed})`,
    '',
    '## Standings & Glicko-2 Ratings',
    '',
    '| Rank | Agent | W-L-D | Points | Score % (95% CI) | As White | As Black | Glicko-2 |',
    '| ---: | --- | --- | ---: | --- | --- | --- | --- |',
  ];

  for (const s of standings) {
    lines.push(
      `| ${s.rank} | ${s.name} | ${s.wins}-${s.losses}-${s.draws} | ${s.points}/${s.gamesPlayed} | ${s.scorePct}% (${s.ci95LowPct}%–${s.ci95HighPct}%) | ${s.asWhite.wins}-${s.asWhite.losses}-${s.asWhite.draws} | ${s.asBlack.wins}-${s.asBlack.losses}-${s.asBlack.draws} | ${s.glicko2.rating} (RD ${s.glicko2.rd}) |`,
    );
  }

  lines.push(
    '',
    '## Head-to-Head Matrix (W-L-D)',
    '',
    `| Agent | ${names.join(' | ')} |`,
    `| --- | ${names.map(() => '---').join(' | ')} |`,
  );

  for (const rowName of names) {
    const rowCells = names.map((colName) => {
      if (rowName === colName) return '—';
      const rec = headToHead?.[rowName]?.[colName];
      return rec ? `${rec.wins}-${rec.losses}-${rec.draws}` : '0-0-0';
    });
    lines.push(`| ${rowName} | ${rowCells.join(' | ')} |`);
  }

  lines.push('', ...drawSection(standings.map((s) => [s.name, s.drawStats])));

  lines.push(
    '## Agent Telemetry & Token Usage',
    '',
    '| Agent | Moves | Avg Latency | p95 Latency | Invalid | Forfeits | Fallbacks | Input Tokens | Output Tokens | Reasoning Tokens | Total Tokens |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
  );

  for (const s of standings) {
    const t = s.telemetry;
    lines.push(
      `| ${s.name} | ${t.moves} | ${t.latency.avgMs} ms | ${t.latency.p95Ms} ms | ${t.invalidAttempts} | ${t.forfeits} | ${t.fallbacks} | ${t.inputTokens} | ${t.outputTokens} | ${t.reasoningTokens} | ${t.totalTokens} |`,
    );
  }

  lines.push(
    '',
    '## Game & Combat Summary',
    '',
    `- **Turns per game**: avg ${turns.avg} (min ${turns.min}, max ${turns.max})`,
    `- **Finish reasons**: ${Object.entries(finishReasons).map(([k, v]) => `\`${k}\`: ${v}`).join(', ')}`,
    `- **Combat events**: captures=${eventTotals.captures}, collisions=${eventTotals.collisions}, counter-ambushes=${eventTotals.counterAmbushes}, swaps=${eventTotals.swaps}, defend-holds=${eventTotals.defendHolds}`,
    '',
  );

  return lines.join('\n');
}
