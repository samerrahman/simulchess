import { FILES, VARIANTS, getEnPassantSquareForColor } from '../src/gameLogic.js';

export const PIECE_VALUES = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};

export function moveToUci(move) {
  if (!move) return '';
  return `${move.from}${move.to}${move.promotion || ''}`.toLowerCase();
}

export function renderAsciiBoard(board, variant = 'standard') {
  const varConfig = VARIANTS[variant] || VARIANTS.standard;
  const maxFiles = varConfig.files;
  const maxRanks = varConfig.ranks;

  const lines = [];
  for (let r = maxRanks - 1; r >= 0; r--) {
    const rankNum = r + 1;
    const rowCells = [];
    for (let f = 0; f < maxFiles; f++) {
      const sq = `${FILES[f]}${rankNum}`;
      const piece = board?.[sq];
      if (!piece) {
        rowCells.push('.');
      } else {
        rowCells.push(piece.color === 'w' ? piece.type.toUpperCase() : piece.type.toLowerCase());
      }
    }
    lines.push(`${rankNum} | ${rowCells.join(' ')}`);
  }

  const divider = `  +-${'--'.repeat(maxFiles)}`;
  const fileLabels = `    ${FILES.slice(0, maxFiles).join(' ')}`;
  lines.push(divider, fileLabels);
  return lines.join('\n');
}

export function formatPieceList(board) {
  const w = [];
  const b = [];
  const material = { w: 0, b: 0 };

  for (const sq of Object.keys(board || {}).sort()) {
    const piece = board[sq];
    if (!piece) continue;
    const label = `${piece.type.toUpperCase()}@${sq}`;
    const val = PIECE_VALUES[piece.type] || 0;
    if (piece.color === 'w') {
      w.push(label);
      material.w += val;
    } else if (piece.color === 'b') {
      b.push(label);
      material.b += val;
    }
  }

  return { w, b, material };
}

export const SYSTEM_PROMPT = [
  'You are playing SimulChess, a simultaneous-move chess variant.',
  '',
  'Core Rules:',
  '1. Simultaneous Moves: Every turn, BOTH White and Black secretly choose and lock in one move at the same time. Move legality is determined strictly from the board at the start of the turn.',
  '2. Win & Draw Conditions: There is NO check or checkmate. You win immediately by capturing the enemy King (or leaving the opponent with 0 pieces).',
  '   - Mutual King Loss = Draw: If both Kings are captured (or destroyed in a collision) on the same turn, the game ends in a Draw.',
  '   - Repetition / Stalling = Draw: Repeating the exact same board position 3 times (threefold repetition) or playing 50 consecutive turns with no capture and no pawn move ends the game in a Draw.',
  '3. Vacating / Dodging a Square: Captures only succeed if the enemy piece stays on that square or you intercept it on its destination square. If you attack an enemy piece on B (A -> B) and that piece simultaneously moves to another square C (B -> C, not B -> A), your piece lands on empty B and does NOT capture it. Likewise, attacking an enemy piece that moves away to capture your King does NOT stop it!',
  '4. Same-Square Collision: If both players move a piece onto the exact same destination square (and neither is a [defend] move), BOTH moving pieces are destroyed (along with any stationary piece on that square). Sliding pieces (Rooks, Bishops, Queens) do NOT collide mid-flight when rays cross.',
  '5. Head-On Swap (Pass-Through): If White moves A -> B and Black moves B -> A on the same turn (neither defending), both pieces pass through each other safely and swap squares.',
  '6. Friendly Defend (Counter-Ambush): Moves marked [defend] target a square occupied by your OWN piece (pawns can also [defend] 1 square straight forward or diagonally into a friendly piece).',
  '   - If the opponent attacks that defended square on the same turn, your defender counter-ambushes and destroys the enemy attacker!',
  '   - If defending your King, the bodyguard sacrifices itself and your King survives; if defending a non-King piece, the stationary friendly piece is traded and the defender holds the square.',
  '   - If the opponent does NOT attack the defended square, your defending piece holds its original square (unless the opponent simultaneously captures your defender on its origin square).',
  '7. Variants & Standard Movement: Standard chess piece rules apply (2-step pawn advance, en passant, promotion, and castling).',
  '   - 8x8 Standard: files a-h, ranks 1-8, castling enabled, White promotes on rank 8 / Black on rank 1.',
  '   - 6x6 Skirmish: files a-f, ranks 1-6, starting back rank R B N K B R (no starting Queens, no castling), White promotes on rank 6 / Black on rank 1.',
  '',
  'Output Format:',
  'Respond with ONLY a single valid JSON object containing your short tactical reasoning and chosen UCI move:',
  '{"reasoning": "brief 1-2 sentence plan", "move": "e2e4"}',
  'For pawn promotions, ALWAYS append the promotion piece letter (q, r, b, or n), e.g., "c5d6q".',
].join('\n');

export function buildTurnPrompt(ctx) {
  const {
    color,
    variant = 'standard',
    turnCount = 1,
    maxTurns = 150,
    board = {},
    castlingRights = null,
    enPassantTarget = null,
    history = [],
    legalMoves = [],
    includeLegalMoves = true,
  } = ctx;

  const sideName = color === 'w' ? 'White (UPPERCASE)' : 'Black (lowercase)';
  const { w, b, material } = formatPieceList(board);
  const ascii = renderAsciiBoard(board, variant);

  const lines = [
    `Variant: ${variant === 'skirmish' ? '6x6 Skirmish' : '8x8 Standard'}`,
    maxTurns > 0 ? `Turn: ${turnCount} / ${maxTurns}` : `Turn: ${turnCount}`,
    `You are playing: ${sideName}`,
    `Material (non-King): White=${material.w} | Black=${material.b}`,
    '',
    'Board:',
    ascii,
    '',
    `White pieces: ${w.join(', ') || 'None'}`,
    `Black pieces: ${b.join(', ') || 'None'}`,
  ];

  if (castlingRights && variant !== 'skirmish') {
    const wRights = `${castlingRights.w?.k ? 'K' : ''}${castlingRights.w?.q ? 'Q' : ''}` || '-';
    const bRights = `${castlingRights.b?.k ? 'k' : ''}${castlingRights.b?.q ? 'q' : ''}` || '-';
    lines.push(`Castling rights: White=${wRights} Black=${bRights}`);
  }
  const epSq = getEnPassantSquareForColor(enPassantTarget, color, board);
  if (epSq) {
    lines.push(`En passant target square: ${epSq}`);
  }

  if (history && history.length > 0) {
    const recent = history.slice(-10);
    lines.push('', `Recent Turns (last ${recent.length}):`);
    for (const entry of recent) {
      const eventStr = entry.events && entry.events.length > 0
        ? ` | Events: ${entry.events.map((e) => e.message).join('; ')}`
        : '';
      lines.push(`  #${entry.turn}: W=${entry.whiteMove} | B=${entry.blackMove}${eventStr}`);
    }
  }

  if (includeLegalMoves) {
    const formattedMoves = legalMoves.map((m) => {
      const uci = moveToUci(m);
      return m.isDefend ? `${uci}[defend]` : uci;
    });
    lines.push(
      '',
      `Legal moves (${formattedMoves.length}):`,
      formattedMoves.join(', '),
      '',
      'Pick one move from the legal moves list above (use the plain UCI string like "e2e4" without "[defend]").',
    );
  }

  lines.push('Return ONLY JSON: {"reasoning": "...", "move": "<uci>"}');
  return lines.join('\n');
}

function extractBalancedJson(text) {
  const start = text.indexOf('{');
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function matchCandidateMove(rawToken, legalMoves) {
  if (!rawToken || typeof rawToken !== 'string') return { move: null, error: 'Missing move string' };

  const cleaned = rawToken
    .trim()
    .replace(/\[defend\]/gi, '')
    .replace(/\[d\]/gi, '')
    .replace(/\s+/g, '')
    .toLowerCase();

  const uciNormalized = cleaned.replace(/[-x:=]/g, '');

  const exactUci = legalMoves.find((m) => moveToUci(m) === uciNormalized);
  if (exactUci) return { move: exactUci, token: moveToUci(exactUci) };

  const strippedToken = rawToken.trim().replace(/\[defend\]/gi, '').trim();
  const sanMatch = legalMoves.find(
    (m) => m.san && m.san.toLowerCase() === strippedToken.toLowerCase(),
  );
  if (sanMatch) return { move: sanMatch, token: moveToUci(sanMatch) };

  if (/^[a-h][1-8][a-h][1-8]$/.test(uciNormalized)) {
    const promoMatches = legalMoves.filter((m) => `${m.from}${m.to}` === uciNormalized && m.promotion);
    if (promoMatches.length > 0) {
      return {
        move: null,
        error: `Move "${uciNormalized}" requires a promotion suffix (${promoMatches.map((m) => moveToUci(m)).join(', ')})`,
      };
    }
  }

  return { move: null, error: `Move "${rawToken}" is not a legal move in the current position` };
}

export function parseMoveResponse(rawText, legalMoves) {
  if (!rawText || typeof rawText !== 'string') {
    return { ok: false, error: 'Empty response from model', reasoning: '' };
  }

  const trimmed = rawText.trim();
  let parsedObj = null;

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = [];
  if (fencedMatch) candidates.push(fencedMatch[1].trim());
  candidates.push(trimmed);
  const balanced = extractBalancedJson(trimmed);
  if (balanced) candidates.push(balanced);

  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand);
      if (obj && typeof obj === 'object') {
        parsedObj = obj;
        break;
      }
    } catch {
      // continue trying next candidate
    }
  }

  if (parsedObj) {
    const reasoning = typeof parsedObj.reasoning === 'string' ? parsedObj.reasoning.trim() : '';
    const moveVal = parsedObj.move ?? parsedObj.uci ?? parsedObj.action;
    if (typeof moveVal === 'string') {
      const matched = matchCandidateMove(moveVal, legalMoves);
      if (matched.move) {
        return { ok: true, move: matched.move, reasoning, parsedToken: matched.token };
      }
      return { ok: false, error: matched.error, reasoning };
    }
    return { ok: false, error: 'JSON object did not contain a string "move" field', reasoning };
  }

  // Fallback: scan plain text for a single unambiguous legal UCI move
  const uciTokens = trimmed.toLowerCase().match(/\b[a-h][1-8][a-h][1-8][qrbn]?\b/g) || [];
  const uniqueTokens = [...new Set(uciTokens)];
  if (uniqueTokens.length === 1) {
    const matched = matchCandidateMove(uniqueTokens[0], legalMoves);
    if (matched.move) {
      return { ok: true, move: matched.move, reasoning: '', parsedToken: matched.token };
    }
  }

  return {
    ok: false,
    error: 'Could not parse JSON {"reasoning": "...", "move": "..."} from model output',
    reasoning: '',
  };
}
