// Prompt conditions for symmetric experiments: every option applies to BOTH agents.
// A mode is a named preset; individual CLI flags override it.

export const DEFAULT_PROMPT_OPTIONS = {
  legalMoves: true,        // show the legal move list
  history: 10,             // recent turns shown: 0 (none), N, or 'all'
  board: true,             // ASCII board
  pieceList: true,         // piece list + material line
  repetitionCount: false,  // how often the current position has occurred, and which moves could repeat it
  strategyNotes: false,    // short general strategy primer in the system prompt
  dangerMap: false,        // which enemy pieces can reach each of your pieces this turn (and vice versa)
  calculator: 0,           // 0 off, 1 or 2 = calculator hints looking that many turns ahead
  memory: false,           // model writes a note to itself that it gets back next turn
  moveOnly: false,         // no written reasoning field in the reply
  retryUntilLegal: false,  // on an illegal move, say so (without listing moves) and ask again
  maxIllegalRetries: 25,   // safety cap when retryUntilLegal is on
};

// Five presets. Everything else is still available as individual flags.
export const MODES = {
  // Current setup: board, piece list, last 10 turns, legal-move list, written reasoning.
  baseline: {},
  // Closest to a human: only the board, no legal-move list or history; illegal moves are
  // re-asked without hints; a note to self stands in for remembering the game.
  human: { legalMoves: false, history: 0, retryUntilLegal: true, memory: true },
  // Engine helpers: calculator (2 turns ahead), danger map, and repetition count.
  assisted: { calculator: 2, dangerMap: true, repetitionCount: true },
  // Knowledge, no computation: a strategy primer plus the full game history to read habits from.
  coached: { strategyNotes: true, history: 'all' },
  // Stripped output and input: move only (no written reasoning) and no ASCII board (piece list only).
  lean: { moveOnly: true, board: false },
};

export const STRATEGY_NOTES = [
  'Strategy notes (general principles for simultaneous moves):',
  '- Your opponent will usually move a threatened piece. A move that threatens one piece while attacking another can win material whichever way they respond.',
  '- A threatened king must usually move. If you threaten the king and something else at once, you can often take the other piece.',
  '- A [defend] move turns a square into a trap: if the opponent captures there, your defender strikes back. Be wary of capturing a piece that could be guarded this turn.',
  '- Two pieces moving onto each other\'s squares simply swap places. Attacking a piece that can attack you back is low-risk but often achieves nothing, and repeated swaps lead to a draw by repetition.',
  '- Predict the move your opponent is most likely to choose, not just every move they could make. Their recent moves often reveal habits.',
  '- When you are ahead, avoid repeating positions; a third repetition is a draw.',
].join('\n');

export function resolvePromptOptions(modeName = 'baseline', overrides = {}) {
  const preset = MODES[modeName];
  if (!preset) throw new Error(`Unknown --mode "${modeName}". Options: ${Object.keys(MODES).join(', ')}`);
  return { ...DEFAULT_PROMPT_OPTIONS, ...preset, ...overrides };
}

// Parse prompt-related CLI flags. Returns { mode, overrides, consumed } where consumed
// is a Set of argv indexes this parser handled.
export function parsePromptFlags(argv) {
  let mode = 'baseline';
  const overrides = {};
  const consumed = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], n = argv[i + 1];
    const take = (k, v, extra = 0) => { overrides[k] = v; consumed.add(i); for (let j = 1; j <= extra; j++) consumed.add(i + j); i += extra; };
    switch (a) {
      case '--mode': mode = n; consumed.add(i); consumed.add(i + 1); i++; break;
      case '--legal-moves': take('legalMoves', n !== 'off', 1); break;
      case '--history': take('history', n === 'all' ? 'all' : parseInt(n, 10), 1); break;
      case '--repetition-count': take('repetitionCount', true); break;
      case '--strategy-notes': take('strategyNotes', true); break;
      case '--danger-map': take('dangerMap', true); break;
      case '--calculator': {
        const depth = /^[12]$/.test(n || '') ? parseInt(n, 10) : 2;
        take('calculator', depth, /^[12]$/.test(n || '') ? 1 : 0); break;
      }
      case '--memory': take('memory', true); break;
      case '--move-only': take('moveOnly', true); break;
      case '--no-board': take('board', false); break;
      case '--no-piece-list': take('pieceList', false); break;
      case '--retry-until-legal': take('retryUntilLegal', true); break;
      case '--max-illegal-retries': take('maxIllegalRetries', parseInt(n, 10), 1); break;
      default: break;
    }
  }
  return { mode, overrides, consumed };
}

export function describePromptOptions(o) {
  const parts = [];
  if (!o.legalMoves) parts.push('no legal-move list');
  parts.push(o.history === 'all' ? 'full history' : o.history === 0 ? 'no history' : `last ${o.history} turns`);
  if (!o.board) parts.push('no board');
  if (!o.pieceList) parts.push('no piece list');
  if (o.repetitionCount) parts.push('repetition count');
  if (o.strategyNotes) parts.push('strategy notes');
  if (o.dangerMap) parts.push('danger map');
  if (o.calculator) parts.push(`calculator (${o.calculator}-turn)`);
  if (o.memory) parts.push('notes to self');
  if (o.moveOnly) parts.push('move only');
  if (o.retryUntilLegal) parts.push(`retry until legal (cap ${o.maxIllegalRetries})`);
  return parts.join(', ');
}
