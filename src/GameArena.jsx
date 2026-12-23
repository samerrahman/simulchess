import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { 
  Swords, 
  Copy, 
  Check, 
  RotateCcw, 
  ArrowLeft, 
  Lock, 
  Share2, 
  Trophy, 
  Skull, 
  AlertTriangle,
  Undo2,
  HelpCircle,
  TrendingUp,
  TrendingDown,
  Minus,
  Loader2,
  Clock,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  ChevronRight,
  Film,
  X,
  User,
  UserPlus,
  Eye
} from 'lucide-react';
import HowToPlayModal from './HowToPlayModal';
import { ref, update, runTransaction } from 'firebase/database';
import { db, getServerNow } from './firebase';
import NativeChessboard from './NativeChessboard';
import { ChessPiece } from './ChessPiece';
import { 
  getLegalMoves, 
  resolveTurn, 
  createInitialGameState, 
  createInitialBoard,
  pieceName 
} from './gameLogic';
import { recordMatchOutcome, calculateEloDelta } from './eloService';
import { sounds } from './soundEffects';
import { requestBotMove } from './botClient';

const EMOJIS = ['👏', '😮', '💀', '🔥', '🤔', '🤝'];

export default function GameArena(props) {
  const { 
    gameState, 
    roomId
  } = props;

  const color = props.color || props.playerColor || 'spectator';
  const userProfile = props.userProfile || props.currentUserProfile;
  const onLeaveRoom = props.onLeaveRoom || props.onLeave;

  const [stagedInfo, setStagedInfo] = useState({ turn: gameState?.turnCount || 1, move: null });
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [isFlipped, setIsFlipped] = useState(false);
  const [reactionCooldown, setReactionCooldown] = useState(0);
  const [activeReaction, setActiveReaction] = useState(null);
  const [showHowToPlay, setShowHowToPlay] = useState(false);
  const [now, setNow] = useState(() => getServerNow());
  const lastWarnedSecRef = useRef(null);
  const timeoutClaimInFlightRef = useRef(false);

  // Elo post-game calculation record
  const [eloResult, setEloResult] = useState(null);

  // Turn-by-turn post-game review & auto-play state
  const [reviewTurnIndex, setReviewTurnIndex] = useState(null);
  const [isPlayingReplay, setIsPlayingReplay] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1200);
  const [isModalDismissed, setIsModalDismissed] = useState(false);

  const isSpectator = color === 'spectator';
  const myColor = color;
  const enemyColor = color === 'w' ? 'b' : 'w';

  const isUnrated = Boolean(gameState?.isRated === false);

  // Games against the computer: the human's browser computes and submits the bot's move
  const isBotGame = Boolean(gameState?.isBot);
  const botColor = gameState?.botColor || 'b';
  const botName = gameState?.playerMeta?.[botColor]?.username || 'the computer';
  const botRequestRef = useRef(null);

  const myStatus = !isSpectator && gameState?.submitted ? !!gameState.submitted[myColor] : false;
  const enemyStatus = !isSpectator && gameState?.submitted ? !!gameState.submitted[enemyColor] : false;

  // Staged move is valid for the current turn count
  const intendedMove = (myStatus && gameState?.pendingMoves?.[myColor]) 
    ? gameState.pendingMoves[myColor] 
    : (stagedInfo.turn === (gameState?.turnCount || 1) ? stagedInfo.move : null);

  // Bot move: computed from the board alone (never the human's pending move), once per turn
  useEffect(() => {
    if (!isBotGame || !roomId || isSpectator || myColor === botColor) return;
    if (!gameState || gameState.status !== 'playing') {
      botRequestRef.current = null; // a rematch starts again at turn 1
      return;
    }
    if (gameState.submitted?.[botColor]) return;
    const turn = gameState.turnCount || 1;
    const key = `${roomId}:${turn}:${gameState.history?.length || 0}`;
    if (botRequestRef.current === key) return;
    botRequestRef.current = key;

    const startedAt = Date.now();
    requestBotMove({
      board: gameState.board,
      castlingRights: gameState.castlingRights || null,
      enPassantTarget: gameState.enPassantTarget || null,
      variant: gameState.variant || 'standard',
      color: botColor,
      level: gameState.botLevel || 'easy',
    }).then((move) => {
      if (!move) return;
      const clean = JSON.parse(JSON.stringify(move));
      // Short minimum delay so instant easy-bot moves still feel like a turn
      const wait = Math.max(0, 600 - (Date.now() - startedAt));
      setTimeout(() => {
        runTransaction(ref(db, `games/${roomId}`), (current) => {
          if (!current || current.status !== 'playing' || (current.turnCount || 1) !== turn || current.submitted?.[botColor]) {
            return undefined;
          }
          current.pendingMoves = { ...(current.pendingMoves || {}), [botColor]: clean };
          current.submitted = { ...(current.submitted || {}), [botColor]: true };
          if (current.timer?.enabled) {
            current.timer.submittedAt = { ...(current.timer.submittedAt || {}), [botColor]: getServerNow() };
          }
          return current;
        });
      }, wait);
    }).catch((err) => {
      console.error('Bot move failed', err);
      botRequestRef.current = null;
    });
  }, [gameState, isBotGame, botColor, roomId, isSpectator, myColor]);

  // Anti-spam reaction cooldown timer
  useEffect(() => {
    if (reactionCooldown <= 0) return;
    const timer = setInterval(() => {
      setReactionCooldown(prev => Math.max(0, prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [reactionCooldown]);

  // Listen to emoji reactions from Firebase
  useEffect(() => {
    if (gameState?.reaction && gameState.reaction.timestamp) {
      const now = Date.now();
      if (now - gameState.reaction.timestamp < 3500) {
        const reactionTimer = setTimeout(() => {
          setActiveReaction(gameState.reaction);
        }, 0);
        const clearTimer = setTimeout(() => {
          setActiveReaction(null);
        }, 3000);
        return () => {
          clearTimeout(reactionTimer);
          clearTimeout(clearTimer);
        };
      }
    }
  }, [gameState?.reaction]);

  // Board orientation
  const orientation = useMemo(() => {
    if (isFlipped) return myColor === 'b' ? 'white' : 'black';
    return myColor === 'b' ? 'black' : 'white';
  }, [isFlipped, myColor]);

  // Compute legal moves
  const legalMoves = useMemo(() => {
    if (!gameState || isSpectator || myStatus || gameState.status !== 'playing') return [];
    return getLegalMoves(
      gameState.board || {},
      myColor,
      gameState.castlingRights,
      gameState.enPassantTarget,
      gameState.variant || 'standard'
    );
  }, [
    gameState,
    isSpectator, 
    myStatus, 
    myColor
  ]);

  // Pokémon Showdown Timer Real-Time Ticking
  const timerData = gameState?.timer;
  const isTimerActive = Boolean(timerData?.enabled && gameState?.status === 'playing');
  const historyLen = gameState?.history ? gameState.history.length : 0;

  // Reset local post-game and turn states on both clients when a match/rematch starts at Turn 1
  useEffect(() => {
    if (
      gameState?.status === 'playing' &&
      (gameState?.turnCount || 1) === 1 &&
      historyLen === 0
    ) {
      lastWarnedSecRef.current = null;
      timeoutClaimInFlightRef.current = false;
      const resetTimer = setTimeout(() => {
        setStagedInfo({ turn: 1, move: null });
        setEloResult(null);
        setReviewTurnIndex(null);
        setIsPlayingReplay(false);
        setIsModalDismissed(false);
        setNow(getServerNow());
      }, 0);
      return () => clearTimeout(resetTimer);
    }
  }, [gameState?.status, gameState?.turnCount, historyLen]);

  // Ensure timer has a valid turnStartedAt timestamp once status is 'playing'
  useEffect(() => {
    if (!isTimerActive || !roomId || isSpectator || timerData?.turnStartedAt) return;
    runTransaction(ref(db, `games/${roomId}/timer/turnStartedAt`), (current) => current || getServerNow());
  }, [isTimerActive, roomId, isSpectator, timerData?.turnStartedAt]);

  useEffect(() => {
    if (!isTimerActive) return;
    lastWarnedSecRef.current = null;
    const syncTimer = setTimeout(() => {
      setNow(getServerNow());
    }, 0);
    const interval = setInterval(() => {
      setNow(getServerNow());
    }, 250);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNow(getServerNow());
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      clearTimeout(syncTimer);
      clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isTimerActive, timerData?.turnStartedAt]);

  const effectiveNow = timerData?.turnStartedAt ? Math.max(now, timerData.turnStartedAt) : now;
  const turnElapsed = isTimerActive && timerData?.turnStartedAt
    ? Math.max(0, Math.floor((effectiveNow - timerData.turnStartedAt) / 1000))
    : 0;

  const wSubmittedElapsed =
    gameState?.submitted?.w && timerData?.submittedAt?.w && timerData?.turnStartedAt
      ? Math.max(0, Math.floor((timerData.submittedAt.w - timerData.turnStartedAt) / 1000))
      : 0;
  const bSubmittedElapsed =
    gameState?.submitted?.b && timerData?.submittedAt?.b && timerData?.turnStartedAt
      ? Math.max(0, Math.floor((timerData.submittedAt.b - timerData.turnStartedAt) / 1000))
      : 0;

  const wTurnSpent = gameState?.submitted?.w ? wSubmittedElapsed : turnElapsed;
  const bTurnSpent = gameState?.submitted?.b ? bSubmittedElapsed : turnElapsed;

  const wBank = Math.max(0, (timerData?.banks?.w ?? 150) - wTurnSpent);
  const bBank = Math.max(0, (timerData?.banks?.b ?? 150) - bTurnSpent);
  const turnLimit = timerData?.turnLimit ?? 60;
  const wTurnRemaining = Math.max(0, turnLimit - wTurnSpent);
  const bTurnRemaining = Math.max(0, turnLimit - bTurnSpent);

  const wEffective = Math.min(wBank, wTurnRemaining);
  const bEffective = Math.min(bBank, bTurnRemaining);

  const myEffective = myColor === 'w' ? wEffective : bEffective;
  const enemyEffective = myColor === 'w' ? bEffective : wEffective;
  const myBank = myColor === 'w' ? wBank : bBank;
  const enemyBank = myColor === 'w' ? bBank : wBank;

  // 10-Second Pokémon Showdown Warning Alert & Chime
  useEffect(() => {
    if (!isTimerActive || myStatus || isSpectator) return;
    if (myEffective <= 10 && myEffective > 0) {
      if (lastWarnedSecRef.current !== myEffective) {
        lastWarnedSecRef.current = myEffective;
        if (myEffective === 10) {
          sounds.playWarningChime();
        } else {
          sounds.playTick();
        }
      }
    }
  }, [isTimerActive, myStatus, isSpectator, myEffective]);

  // Timeout Forfeit Evaluation
  useEffect(() => {
    if (!isTimerActive || !roomId || isSpectator || !timerData?.turnStartedAt) return;
    if (gameState?.submitted?.w && gameState?.submitted?.b) return;
    const whiteExpired = wEffective <= 0 && !gameState?.submitted?.w;
    const blackExpired = bEffective <= 0 && !gameState?.submitted?.b;
    if (!whiteExpired && !blackExpired) return;
    if (timeoutClaimInFlightRef.current) return;

    timeoutClaimInFlightRef.current = true;
    runTransaction(ref(db, `games/${roomId}`), (current) => {
      if (!current || current.status !== 'playing' || !current.timer?.enabled || !current.timer?.turnStartedAt) {
        return undefined;
      }
      if (current.submitted?.w && current.submitted?.b) {
        return undefined;
      }

      const elapsed = Math.max(0, Math.floor((getServerNow() - current.timer.turnStartedAt) / 1000));
      const tLimit = current.timer.turnLimit ?? 60;
      const wBankLeft = (current.timer.banks?.w ?? 150) - elapsed;
      const bBankLeft = (current.timer.banks?.b ?? 150) - elapsed;
      const turnLeft = tLimit - elapsed;

      const wTimedOut = !current.submitted?.w && Math.min(wBankLeft, turnLeft) <= 0;
      const bTimedOut = !current.submitted?.b && Math.min(bBankLeft, turnLeft) <= 0;
      if (!wTimedOut && !bTimedOut) {
        return undefined;
      }

      if (wTimedOut && bTimedOut) {
        current.status = 'draw';
        current.finishReason = 'timeout';
        current.forfeitedColor = 'both';
      } else if (wTimedOut) {
        current.status = 'b_won';
        current.finishReason = 'timeout';
        current.forfeitedColor = 'w';
      } else {
        current.status = 'w_won';
        current.finishReason = 'timeout';
        current.forfeitedColor = 'b';
      }
      current.timer.turnStartedAt = null;
      current.timer.submittedAt = null;
      return current;
    })
      .then(({ committed }) => {
        if (committed) {
          sounds.playTimeoutBuzzer();
        }
      })
      .catch((err) => {
        console.error('Timeout claim transaction failed:', err);
      })
      .finally(() => {
        timeoutClaimInFlightRef.current = false;
      });
  }, [isTimerActive, roomId, isSpectator, timerData?.turnStartedAt, wEffective, bEffective, gameState?.submitted]);

  // Toggle Timer On/Off
  async function handleToggleTimer() {
    if (!roomId || isSpectator) return;
    const currentEnabled = Boolean(gameState?.timer?.enabled);
    if (currentEnabled) {
      await update(ref(db, `games/${roomId}/timer`), {
        enabled: false,
        turnStartedAt: null,
        submittedAt: null
      });
    } else {
      const nowTs = getServerNow();
      setNow(nowTs);
      await update(ref(db, `games/${roomId}/timer`), {
        enabled: true,
        turnLimit: 60,
        banks: { w: 150, b: 150 },
        turnStartedAt: gameState?.status === 'playing' ? nowTs : null,
        submittedAt: null
      });
    }
  }

  // Master turn resolution when both moves are submitted
  useEffect(() => {
    if (!gameState || gameState.status !== 'playing') return;
    if (!gameState.submitted?.w || !gameState.submitted?.b) return;

    // White resolves turn (or Black fallback if White is not connected)
    const isPrimaryResolver = myColor === 'w' || (myColor === 'b' && !gameState.players?.w);

    if (isPrimaryResolver) {
      const turnResult = resolveTurn(
        gameState.board,
        gameState.pendingMoves?.w,
        gameState.pendingMoves?.b,
        gameState.castlingRights,
        gameState.enPassantTarget
      );

      const mergedCaptured = {
        w: [...(gameState.capturedPieces?.w || []), ...(turnResult.capturedPieces?.w || [])],
        b: [...(gameState.capturedPieces?.b || []), ...(turnResult.capturedPieces?.b || [])]
      };

      let newStatus = 'playing';
      if (turnResult.winner === 'draw') newStatus = 'draw';
      else if (turnResult.winner === 'w') newStatus = 'w_won';
      else if (turnResult.winner === 'b') newStatus = 'b_won';

      const whiteSan = gameState.pendingMoves?.w?.san || 
        (gameState.pendingMoves?.w ? `${gameState.pendingMoves.w.from}➔${gameState.pendingMoves.w.to}` : 'None');
      const blackSan = gameState.pendingMoves?.b?.san || 
        (gameState.pendingMoves?.b ? `${gameState.pendingMoves.b.from}➔${gameState.pendingMoves.b.to}` : 'None');

      const whitePending = gameState.pendingMoves?.w;
      const blackPending = gameState.pendingMoves?.b;

      const lastMovesRecord = {
        turn: gameState.turnCount || 1,
        moves: [
          ...(whitePending ? [{ ...whitePending, color: 'w' }] : []),
          ...(blackPending ? [{ ...blackPending, color: 'b' }] : [])
        ]
      };

      const newHistoryEntry = {
        turn: gameState.turnCount || 1,
        whiteMove: whiteSan,
        blackMove: blackSan,
        events: turnResult.events || [],
        boardAfter: turnResult.newBoard,
        boardBefore: gameState.board,
        lastMoves: lastMovesRecord,
        capturedPieces: mergedCaptured
      };

      const currentTimer = gameState?.timer;
      const resolveSubmittedAtW = currentTimer?.submittedAt?.w || getServerNow();
      const resolveSubmittedAtB = currentTimer?.submittedAt?.b || getServerNow();

      const timer = setTimeout(() => {
        const nowTs = getServerNow();
        let nextTimer = null;
        if (currentTimer?.enabled) {
          const wDur = currentTimer.turnStartedAt
            ? Math.max(0, Math.floor((resolveSubmittedAtW - currentTimer.turnStartedAt) / 1000))
            : 0;
          const bDur = currentTimer.turnStartedAt
            ? Math.max(0, Math.floor((resolveSubmittedAtB - currentTimer.turnStartedAt) / 1000))
            : 0;
          nextTimer = {
            enabled: true,
            turnLimit: currentTimer.turnLimit || 60,
            banks: {
              w: Math.max(1, (currentTimer.banks?.w ?? 150) - wDur),
              b: Math.max(1, (currentTimer.banks?.b ?? 150) - bDur)
            },
            turnStartedAt: newStatus === 'playing' ? nowTs : null,
            submittedAt: null
          };
        }

        update(ref(db, `games/${roomId}`), {
          board: turnResult.newBoard,
          castlingRights: turnResult.newCastlingRights,
          enPassantTarget: turnResult.newEnPassantTarget,
          turnCount: (gameState.turnCount || 1) + 1,
          status: newStatus,
          submitted: { w: false, b: false },
          pendingMoves: { w: null, b: null },
          capturedPieces: mergedCaptured,
          lastEvents: turnResult.events || [],
          lastMoves: lastMovesRecord,
          history: [...(gameState.history || []), newHistoryEntry],
          ...(nextTimer ? { timer: nextTimer } : {})
        });
      }, 350);

      return () => clearTimeout(timer);
    }
  }, [
    gameState,
    myColor, 
    roomId
  ]);

  // Handle Game Over Elo Updates (Calculated once and synchronized across both clients)
  useEffect(() => {
    if (!gameState) return;
    const isFinished = ['w_won', 'b_won', 'draw'].includes(gameState.status);
    if (!isFinished) return;

    const whiteId = gameState.players?.w;
    const blackId = gameState.players?.b;

    // Bot matches and unrated games never calculate or adjust Elo
    if (isUnrated) return;

    // If room already stored the calculated elo results, show them
    if (gameState.eloSummary) {
      const summaryTimer = setTimeout(() => {
        setEloResult(gameState.eloSummary);
      }, 0);
      return () => clearTimeout(summaryTimer);
    }

    // Process once by the primary resolver
    const isPrimaryResolver = myColor === 'w' || (myColor === 'b' && !gameState.players?.w);

    if (isPrimaryResolver && whiteId && blackId && !gameState.eloProcessed) {
      // Mark as processed in room to prevent double-invocations
      update(ref(db, `games/${roomId}`), { eloProcessed: true });

      recordMatchOutcome(whiteId, blackId, gameState.status).then((summary) => {
        if (summary) {
          const wMeta = gameState.playerMeta?.w;
          const bMeta = gameState.playerMeta?.b;
          const fullSummary = {
            ...summary,
            prevWhiteElo: wMeta?.elo || 1200,
            prevBlackElo: bMeta?.elo || 1200
          };
          runTransaction(ref(db, `games/${roomId}`), (current) => {
            if (!current || !['w_won', 'b_won', 'draw'].includes(current.status) || current.eloSummary) {
              return undefined;
            }
            current.eloSummary = fullSummary;
            return current;
          }).then(({ committed }) => {
            if (committed) {
              setEloResult(fullSummary);
            }
          });
        }
      });
    } else if (whiteId && blackId && !eloResult) {
      // Spectator or secondary client preview while database syncs
      const outcomeVal = gameState.status === 'w_won' ? 1 : gameState.status === 'b_won' ? 0 : 0.5;
      const wRating = gameState.playerMeta?.w?.elo || 1200;
      const bRating = gameState.playerMeta?.b?.elo || 1200;
      const preview = calculateEloDelta(wRating, bRating, outcomeVal);
      const previewTimer = setTimeout(() => {
        setEloResult({
          ...preview,
          prevWhiteElo: wRating,
          prevBlackElo: bRating
        });
      }, 0);
      return () => clearTimeout(previewTimer);
    }
  }, [gameState, myColor, roomId, eloResult, isUnrated]);



  // Immediately lock in move on piece placement
  async function handleMovePiece(move) {
    if (!gameState || myStatus || gameState.status !== 'playing' || !roomId || isSpectator) return;
    sounds.playLockIn();
    setStagedInfo({ turn: gameState.turnCount || 1, move });
    const updates = {
      [`pendingMoves/${myColor}`]: move,
      [`submitted/${myColor}`]: true
    };
    if (gameState?.timer?.enabled) {
      updates[`timer/submittedAt/${myColor}`] = getServerNow();
    }
    await update(ref(db, `games/${roomId}`), updates);
  }

  // Cancel / Undo Move before opponent submits
  const handleUndoMove = useCallback(async () => {
    if (!gameState || !myStatus || !roomId || isSpectator || enemyStatus) return;
    setStagedInfo({ turn: gameState.turnCount || 1, move: null });
    const updates = {
      [`pendingMoves/${myColor}`]: null,
      [`submitted/${myColor}`]: false
    };
    if (gameState?.timer?.enabled) {
      updates[`timer/submittedAt/${myColor}`] = null;
    }
    await update(ref(db, `games/${roomId}`), updates);
  }, [gameState, myStatus, roomId, isSpectator, enemyStatus, myColor]);

  // Pressing Escape key undoes lock-in if opponent hasn't submitted yet
  useEffect(() => {
    function handleKeyDown(e) {
      if (e.key === 'Escape') {
        handleUndoMove();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndoMove]);

  // Send an emoji reaction
  const handleSendReaction = useCallback(async (emoji) => {
    if (reactionCooldown > 0 || !roomId || isSpectator) return;
    setReactionCooldown(3); // 3 second cooldown
    const ts = Date.now();
    await update(ref(db, `games/${roomId}`), {
      reaction: {
        emoji,
        sender: myColor,
        timestamp: ts
      }
    });
  }, [reactionCooldown, roomId, isSpectator, myColor]);

  const isGameOver = Boolean(gameState && ['w_won', 'b_won', 'draw'].includes(gameState.status));

  // Turn-by-turn replay positions array (Turn 0 through Final Turn)
  const replayPositions = useMemo(() => {
    if (!gameState) return [];
    const variant = gameState.variant || 'standard';
    const initBoard = createInitialBoard(variant);
    const list = [
      {
        turn: 0,
        board: initBoard,
        whiteMove: null,
        blackMove: null,
        events: [],
        lastMoves: null,
        label: 'Starting Position'
      }
    ];

    if (Array.isArray(gameState.history)) {
      gameState.history.forEach((entry, idx) => {
        const b = entry.boardAfter || (idx === gameState.history.length - 1 ? gameState.board : null);
        list.push({
          turn: entry.turn || idx + 1,
          board: b || list[list.length - 1]?.board || initBoard,
          whiteMove: entry.whiteMove,
          blackMove: entry.blackMove,
          events: entry.events || [],
          lastMoves: entry.lastMoves || null,
          label: `Turn ${entry.turn || idx + 1}`
        });
      });
    }

    return list;
  }, [gameState]);



  // Auto-play interval for smooth turn-by-turn re-watch
  useEffect(() => {
    if (!isPlayingReplay) return;
    const interval = setInterval(() => {
      setReviewTurnIndex((prev) => {
        const current = prev ?? 0;
        if (current >= replayPositions.length - 1) {
          setIsPlayingReplay(false);
          return current;
        }
        return current + 1;
      });
    }, replaySpeed);
    return () => clearInterval(interval);
  }, [isPlayingReplay, replayPositions.length, replaySpeed]);

  const isReviewing = isGameOver && reviewTurnIndex !== null;
  const currentReviewPos = isReviewing && replayPositions[reviewTurnIndex] 
    ? replayPositions[reviewTurnIndex] 
    : (isGameOver && replayPositions.length > 0 ? replayPositions[replayPositions.length - 1] : null);

  const displayBoard = isReviewing && currentReviewPos ? currentReviewPos.board : (gameState?.board || {});
  const displayLastMoves = isReviewing && currentReviewPos ? currentReviewPos.lastMoves : (gameState?.lastMoves || null);
  const displayEvents = isReviewing && currentReviewPos ? currentReviewPos.events : (gameState?.lastEvents || []);

  const handleStepFirst = useCallback(() => {
    setIsModalDismissed(true);
    setIsPlayingReplay(false);
    setReviewTurnIndex(0);
  }, []);

  const handleStepPrev = useCallback(() => {
    setIsModalDismissed(true);
    setIsPlayingReplay(false);
    setReviewTurnIndex((prev) => Math.max(0, (prev ?? replayPositions.length - 1) - 1));
  }, [replayPositions.length]);

  const handleStepNext = useCallback(() => {
    setIsModalDismissed(true);
    setIsPlayingReplay(false);
    setReviewTurnIndex((prev) => Math.min(replayPositions.length - 1, (prev ?? 0) + 1));
  }, [replayPositions.length]);

  const handleStepLast = useCallback(() => {
    setIsModalDismissed(true);
    setIsPlayingReplay(false);
    setReviewTurnIndex(replayPositions.length - 1);
  }, [replayPositions.length]);

  const handleTogglePlayReplay = useCallback(() => {
    setIsModalDismissed(true);
    if (isPlayingReplay) {
      setIsPlayingReplay(false);
    } else {
      if (reviewTurnIndex === null || reviewTurnIndex >= replayPositions.length - 1) {
        setReviewTurnIndex(0);
      }
      setIsPlayingReplay(true);
    }
  }, [isPlayingReplay, reviewTurnIndex, replayPositions.length]);

  // Keyboard navigation when match ends
  useEffect(() => {
    if (!isGameOver) return;
    const handleKeyDown = (e) => {
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName)) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleStepPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleStepNext();
      } else if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        handleTogglePlayReplay();
      } else if (e.key === 'Home') {
        e.preventDefault();
        handleStepFirst();
      } else if (e.key === 'End') {
        e.preventDefault();
        handleStepLast();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isGameOver, handleStepPrev, handleStepNext, handleTogglePlayReplay, handleStepFirst, handleStepLast]);

  // Early return loading screen if gameState hasn't arrived yet from Firebase
  if (!gameState) {
    return (
      <div className="game-arena-layout">
        <header className="arena-header">
          <div className="header-left">
            <button className="btn-icon" onClick={onLeaveRoom} title="Return to Lobby">
              <ArrowLeft size={18} />
              <span className="hide-mobile">Lobby</span>
            </button>
            <div className="arena-brand">
              <Swords size={20} className="brand-icon" />
              <span className="brand-title">SimulChess</span>
              <span className="turn-pill">Connecting...</span>
            </div>
          </div>
        </header>

        <div className="page-loading-state" style={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem' }}>
          <Loader2 size={36} className="animate-spin text-accent" />
          <h2 style={{ fontSize: '1.25rem', fontWeight: 800 }}>Loading Match Arena...</h2>
          <p style={{ color: 'var(--text-secondary)' }}>Setting up the simultaneous chessboard...</p>
        </div>
      </div>
    );
  }

  // Copy room link
  function handleCopyLink() {
    const url = `${window.location.origin}${window.location.pathname}?room=${roomId}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  }

  // Copy room code
  function handleCopyCode() {
    navigator.clipboard.writeText(roomId);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 2000);
  }

  // Rematch mutual agreement logic
  const myRematchOffer = gameState.rematchOffers ? !!gameState.rematchOffers[myColor] : false;
  const enemyRematchOffer = gameState.rematchOffers ? !!gameState.rematchOffers[enemyColor] : false;

  async function handleOfferRematch() {
    if (isSpectator || !roomId || (myColor !== 'w' && myColor !== 'b')) return;

    const latestLocalElo = eloResult;
    const { committed, snapshot } = await runTransaction(ref(db, `games/${roomId}`), (current) => {
      if (!current || !['w_won', 'b_won', 'draw'].includes(current.status)) {
        return undefined;
      }

      const offers = {
        w: Boolean(current.rematchOffers?.w),
        b: Boolean(current.rematchOffers?.b),
        [myColor]: true
      };
      if (current.isBot) offers[current.botColor || 'b'] = true;

      // When both players agree, atomically reset board, history, Elo flags, and timers
      if (offers.w && offers.b) {
        const initial = createInitialGameState(current.variant || 'standard');
        const updatedMeta = {
          w: current.playerMeta?.w ? { ...current.playerMeta.w } : null,
          b: current.playerMeta?.b ? { ...current.playerMeta.b } : null
        };
        const latestElo = latestLocalElo || current.eloSummary;
        if (latestElo && current.isRated !== false) {
          if (updatedMeta.w && latestElo.newWhiteElo) updatedMeta.w.elo = latestElo.newWhiteElo;
          if (updatedMeta.b && latestElo.newBlackElo) updatedMeta.b.elo = latestElo.newBlackElo;
        }

        const nowTs = getServerNow();
        const timerEnabled = Boolean(current.timer?.enabled);

        current.board = initial.board;
        current.castlingRights = initial.castlingRights;
        current.enPassantTarget = null;
        current.turnCount = 1;
        current.status = 'playing';
        current.finishReason = null;
        current.forfeitedColor = null;
        current.submitted = { w: false, b: false };
        current.pendingMoves = { w: null, b: null };
        current.capturedPieces = { w: [], b: [] };
        current.lastEvents = [];
        current.lastMoves = null;
        current.history = [];
        current.eloProcessed = false;
        current.eloSummary = null;
        current.rematchOffers = { w: false, b: false };
        current.playerMeta = updatedMeta;
        current.timer = {
          enabled: timerEnabled,
          turnLimit: current.timer?.turnLimit || 60,
          banks: { w: 150, b: 150 },
          turnStartedAt: timerEnabled ? nowTs : null,
          submittedAt: null,
          lastTickAt: null
        };
        return current;
      }

      current.rematchOffers = offers;
      return current;
    });

    const nextState = snapshot?.val();
    if (committed && nextState?.status === 'playing') {
      setNow(nextState.timer?.turnStartedAt || getServerNow());
      lastWarnedSecRef.current = null;
      timeoutClaimInFlightRef.current = false;
      setStagedInfo({ turn: 1, move: null });
      setEloResult(null);
      setReviewTurnIndex(null);
      setIsPlayingReplay(false);
      setIsModalDismissed(false);
    }
  }

  const isWaiting = gameState.status === 'waiting' || !gameState.players?.[enemyColor];

  const myCaptured = (gameState.capturedPieces && gameState.capturedPieces[enemyColor]) || [];
  const enemyCaptured = (gameState.capturedPieces && gameState.capturedPieces[myColor]) || [];

  // Player metadata (display names & Elo)
  const whiteMeta = gameState.playerMeta?.w;
  const blackMeta = gameState.playerMeta?.b;

  const opponentMeta = enemyColor === 'w' ? whiteMeta : blackMeta;
  const selfMeta = myColor === 'w' ? whiteMeta : blackMeta;

  const hasOpponent = !isWaiting && !!gameState.players?.[enemyColor];
  const opponentDisplayName = hasOpponent 
    ? (opponentMeta?.username || (enemyColor === 'w' ? 'White' : 'Black'))
    : 'Waiting for opponent...';
  const opponentElo = hasOpponent ? (opponentMeta?.elo || null) : null;

  const myDisplayName = selfMeta?.username || (userProfile?.username || (myColor === 'w' ? 'White' : 'Black'));
  const myElo = selfMeta?.elo || (userProfile?.elo || 1200);

  // Calculate my Elo change for modal
  const myDelta = eloResult ? (myColor === 'w' ? eloResult.whiteDelta : eloResult.blackDelta) : 0;
  const myNewElo = eloResult ? (myColor === 'w' ? eloResult.newWhiteElo : eloResult.newBlackElo) : myElo;

  return (
    <div className="game-arena-layout">
      {/* Top Header Bar */}
      <header className="arena-header">
        <div className="header-left">
          <button className="btn-icon" onClick={onLeaveRoom} title="Return to Lobby">
            <ArrowLeft size={18} />
            <span className="hide-mobile">Lobby</span>
          </button>
          <div className="arena-brand">
            <Swords size={20} className="brand-icon" />
            <span className="brand-title">SimulChess</span>
            <span className="turn-pill">Turn #{gameState.turnCount || 1}</span>
          </div>
        </div>

        <div className="header-right">
          {/* Pokémon Showdown Timer Button */}
          <button 
            className={`btn-timer-showdown ${isTimerActive ? 'timer-active' : ''}`}
            onClick={handleToggleTimer}
            title={isTimerActive ? 'Click to stop timer' : 'Start Pokémon Showdown timer'}
          >
            <Clock size={15} />
            <span>{isTimerActive ? `Timer ON (${myEffective}s)` : 'Timer'}</span>
          </button>

          <button className="room-code-badge" onClick={handleCopyCode} title="Click to copy room code">
            <span className="code-label">Room:</span>
            <span className="code-text">{roomId}</span>
            {copiedCode ? <Check size={14} className="copied-check" /> : <Copy size={14} />}
          </button>

          <button className="btn btn-secondary btn-sm" onClick={handleCopyLink} title="Copy shareable link">
            {copiedLink ? <Check size={16} className="copied-check" /> : <Share2 size={16} />}
            <span>{copiedLink ? 'Copied' : 'Invite'}</span>
          </button>

          <button 
            className="btn-icon" 
            onClick={() => setShowHowToPlay(true)} 
            title="How to Play"
          >
            <HelpCircle size={18} />
          </button>

          <button 
            className="btn-icon" 
            onClick={() => setIsFlipped(!isFlipped)} 
            title="Flip Chessboard"
          >
            <RotateCcw size={18} />
          </button>
        </div>
      </header>

      {/* Main Arena Grid */}
      <main className="arena-main-content">
        {/* Left Column: Board & Player Strips */}
        <section className="board-section">
          {/* Opponent Strip (Top) */}
          <div className={`player-strip opponent-strip ${enemyStatus ? 'player-locked' : ''}`}>
            <div className="player-meta">
              <div className="avatar-wrapper">
                {isWaiting ? (
                  <div className="player-avatar avatar-waiting" title="Waiting for opponent to connect">
                    <UserPlus size={18} className="waiting-pulse-icon" />
                    <span 
                      className={`player-color-corner-badge badge-${enemyColor}`} 
                      title={`Opponent plays ${enemyColor === 'w' ? 'White' : 'Black'}`}
                    />
                  </div>
                ) : (
                  <div className="player-avatar avatar-opponent" title={opponentDisplayName}>
                    {opponentMeta?.username ? (
                      <span className="avatar-initial">{opponentMeta.username.trim()[0].toUpperCase()}</span>
                    ) : (
                      <User size={18} />
                    )}
                    <span 
                      className={`player-color-corner-badge badge-${enemyColor}`} 
                      title={`Playing ${enemyColor === 'w' ? 'White' : 'Black'}`}
                    />
                  </div>
                )}
                {/* Floating Reaction from Opponent */}
                {activeReaction && activeReaction.sender === enemyColor && (
                  <div className="floating-reaction-badge">
                    {activeReaction.emoji}
                  </div>
                )}
              </div>
              <div className="player-details">
                <div className="player-name-line">
                  <span className="player-name">
                    {opponentDisplayName}
                  </span>
                  <span className={`player-side-pill side-${enemyColor}`}>
                    <span className={`side-indicator-dot dot-${enemyColor}`} />
                    {enemyColor === 'w' ? 'White' : 'Black'}
                  </span>
                  {opponentElo && (
                    <span className="player-elo-badge">
                      {opponentElo}
                    </span>
                  )}
                  {isTimerActive && (
                    <div className={`player-timer-box ${enemyEffective <= 10 && !enemyStatus ? 'timer-danger' : ''}`}>
                      <Clock size={12} />
                      <span className="timer-val-main">{enemyEffective}s</span>
                      <span className="timer-val-sub">({enemyBank}s bank)</span>
                    </div>
                  )}
                </div>
                <span className="player-status-text">
                  {isWaiting ? (
                    'Waiting to connect...'
                  ) : enemyStatus ? (
                    <span className="status-locked-tag">
                      <Lock size={12} /> Locked In
                    </span>
                  ) : (
                    <span className="status-thinking-tag">
                      <span className="pulse-dot"></span> Thinking...
                    </span>
                  )}
                </span>
              </div>
            </div>

            {/* Captured by opponent */}
            <div className="captured-tray">
              {enemyCaptured.map((p, idx) => (
                <span key={idx} className="captured-mini-piece">
                  <ChessPiece type={p.type} color={p.color} />
                </span>
              ))}
            </div>
          </div>

          {/* 10-Second Pokémon Showdown Warning Alert Banner */}
          {myEffective <= 10 && isTimerActive && !myStatus && !isSpectator && (
            <div className="showdown-timer-warning-banner">
              <AlertTriangle size={15} />
              <span>You have {myEffective} second{myEffective === 1 ? '' : 's'} to make your decision!</span>
            </div>
          )}

          {/* Interactive Chessboard */}
          <div className="chessboard-center-stage">
            {/* Post-Game Sleek Top Summary Bar (when modal is dismissed) */}
            {isGameOver && isModalDismissed && (
              <div className="game-over-summary-bar">
                <div className="summary-bar-text">
                  <Trophy size={16} className="summary-trophy-icon" />
                  <span className="summary-title">
                    {gameState.status === 'draw'
                      ? 'Game Drawn'
                      : gameState.status === 'w_won'
                      ? `${whiteMeta?.username || 'White'} Won`
                      : `${blackMeta?.username || 'Black'} Won`}
                  </span>
                  {isUnrated && (
                    <span className="summary-unrated-tag">
                      {isBotGame ? `Practice vs ${botName}` : 'Casual Match'}
                    </span>
                  )}
                </div>
                <div className="summary-bar-actions">
                  <button 
                    type="button" 
                    className="btn btn-sm btn-secondary" 
                    onClick={() => setIsModalDismissed(false)}
                  >
                    View Summary
                  </button>
                  <button 
                    type="button" 
                    className={`btn btn-sm ${myRematchOffer ? 'btn-secondary' : 'btn-primary'}`} 
                    onClick={handleOfferRematch}
                    disabled={myRematchOffer}
                  >
                    <RotateCcw size={14} />
                    {myRematchOffer ? "Offered" : enemyRematchOffer ? "Accept Rematch" : "Rematch"}
                  </button>
                  <button type="button" className="btn btn-sm btn-secondary" onClick={onLeaveRoom}>
                    Lobby
                  </button>
                </div>
              </div>
            )}

            <NativeChessboard
              board={displayBoard}
              playerColor={myColor}
              orientation={orientation}
              legalMoves={isReviewing ? [] : legalMoves}
              intendedMove={isReviewing ? null : intendedMove}
              onStageMove={handleMovePiece}
              isLocked={isReviewing ? true : myStatus}
              disabled={isReviewing ? true : gameState.status !== 'playing'}
              lastEvents={displayEvents}
              lastMoves={displayLastMoves}
              variant={gameState.variant || 'standard'}
            />

            {/* Turn-by-Turn Replay & Re-watch Bar */}
            {isGameOver && (
              <div className="replay-controls-card">
                <div className="replay-info-bar">
                  <div className="replay-turn-indicator">
                    <span className="replay-turn-pill">
                      {reviewTurnIndex === 0 
                        ? 'Starting Position' 
                        : `Turn ${reviewTurnIndex ?? (replayPositions.length - 1)} / ${Math.max(1, replayPositions.length - 1)}`}
                    </span>
                    {currentReviewPos && currentReviewPos.turn > 0 && (
                      <div className="replay-turn-moves">
                        <span className="replay-move-tag white-tag">
                          <span className="side-indicator-dot dot-w" /> {currentReviewPos.whiteMove || '—'}
                        </span>
                        <span className="replay-move-tag black-tag">
                          <span className="side-indicator-dot dot-b" /> {currentReviewPos.blackMove || '—'}
                        </span>
                      </div>
                    )}
                  </div>

                  {currentReviewPos?.events && currentReviewPos.events.length > 0 && (
                    <div className="replay-turn-events">
                      {currentReviewPos.events.map((evt, idx) => (
                        <span key={idx} className={`event-note event-note-${evt.type}`}>
                          {evt.message}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Scrubber slider */}
                <div className="replay-scrubber-row">
                  <input 
                    type="range"
                    min={0}
                    max={Math.max(0, replayPositions.length - 1)}
                    value={reviewTurnIndex ?? (replayPositions.length - 1)}
                    onChange={(e) => {
                      setIsModalDismissed(true);
                      setIsPlayingReplay(false);
                      setReviewTurnIndex(Number(e.target.value));
                    }}
                    className="replay-slider"
                    aria-label="Turn scrubber slider"
                  />
                </div>

                {/* Playback Buttons */}
                <div className="replay-btn-row">
                  <button 
                    type="button" 
                    className="btn btn-sm btn-icon replay-btn" 
                    onClick={handleStepFirst} 
                    title="Rewind to start (Home)"
                    disabled={reviewTurnIndex === 0}
                  >
                    <SkipBack size={16} />
                  </button>
                  <button 
                    type="button" 
                    className="btn btn-sm btn-icon replay-btn" 
                    onClick={handleStepPrev} 
                    title="Previous turn (Left Arrow)"
                    disabled={reviewTurnIndex === 0}
                  >
                    <ChevronLeft size={18} />
                  </button>
                  <button 
                    type="button" 
                    className={`btn btn-sm replay-btn replay-play-btn ${isPlayingReplay ? 'btn-active-play' : ''}`} 
                    onClick={handleTogglePlayReplay} 
                    title={isPlayingReplay ? "Pause (Space)" : "Play turn-by-turn re-watch (Space)"}
                  >
                    {isPlayingReplay ? <Pause size={17} /> : <Play size={17} />}
                    <span>{isPlayingReplay ? 'Pause' : 'Re-watch'}</span>
                  </button>
                  <button 
                    type="button" 
                    className="btn btn-sm btn-icon replay-btn" 
                    onClick={handleStepNext} 
                    title="Next turn (Right Arrow)"
                    disabled={reviewTurnIndex !== null && reviewTurnIndex >= replayPositions.length - 1}
                  >
                    <ChevronRight size={18} />
                  </button>
                  <button 
                    type="button" 
                    className="btn btn-sm btn-icon replay-btn" 
                    onClick={handleStepLast} 
                    title="Latest turn (End)"
                    disabled={reviewTurnIndex !== null && reviewTurnIndex >= replayPositions.length - 1}
                  >
                    <SkipForward size={16} />
                  </button>

                  {/* Speed Selector */}
                  <select 
                    className="replay-speed-select"
                    value={replaySpeed}
                    onChange={(e) => setReplaySpeed(Number(e.target.value))}
                    title="Replay playback speed"
                  >
                    <option value={1800}>0.75x</option>
                    <option value={1200}>1x</option>
                    <option value={800}>1.5x</option>
                    <option value={500}>2x</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          {/* You Strip (Bottom) */}
          <div className={`player-strip self-strip ${myStatus ? 'player-locked' : ''}`}>
            <div className="player-meta">
              <div className="avatar-wrapper">
                <div className={`player-avatar ${isSpectator ? 'avatar-spectator' : 'avatar-self'}`} title={myDisplayName}>
                  {isSpectator ? (
                    <Eye size={18} />
                  ) : (
                    <>
                      {myDisplayName && myDisplayName !== 'White' && myDisplayName !== 'Black' ? (
                        <span className="avatar-initial">{myDisplayName.trim()[0].toUpperCase()}</span>
                      ) : (
                        <User size={18} />
                      )}
                      <span 
                        className={`player-color-corner-badge badge-${myColor}`} 
                        title={`Playing ${myColor === 'w' ? 'White' : 'Black'}`}
                      />
                    </>
                  )}
                </div>
                {/* Floating Reaction from Self */}
                {activeReaction && activeReaction.sender === myColor && (
                  <div className="floating-reaction-badge">
                    {activeReaction.emoji}
                  </div>
                )}
              </div>
              <div className="player-details">
                <div className="player-name-line">
                  <span className="player-name">
                    {isSpectator ? 'You (Spectator)' : myDisplayName}
                  </span>
                  {!isSpectator && (
                    <span className={`player-side-pill side-${myColor}`}>
                      <span className={`side-indicator-dot dot-${myColor}`} />
                      {myColor === 'w' ? 'White' : 'Black'}
                    </span>
                  )}
                  {!isSpectator && (
                    <span className="player-elo-badge">
                      {myElo}
                    </span>
                  )}
                  {!isSpectator && isTimerActive && (
                    <div className={`player-timer-box ${myEffective <= 10 && !myStatus ? 'timer-danger' : ''}`}>
                      <Clock size={12} />
                      <span className="timer-val-main">{myEffective}s</span>
                      <span className="timer-val-sub">({myBank}s bank)</span>
                    </div>
                  )}
                </div>
                <span className="player-status-text">
                  {isSpectator ? (
                    'Spectating match'
                  ) : myStatus ? (
                    <span className="status-locked-tag">
                      <Lock size={12} /> Move Locked In
                    </span>
                  ) : (
                    'Your turn — drag or click a piece'
                  )}
                </span>
              </div>
            </div>

            {/* Captured by you */}
            <div className="captured-tray">
              {myCaptured.map((p, idx) => (
                <span key={idx} className="captured-mini-piece">
                  <ChessPiece type={p.type} color={p.color} />
                </span>
              ))}
            </div>
          </div>

          {/* Reaction Bar & Quick Controls */}
          {!isSpectator && gameState.status === 'playing' && (
            <div className="reactions-bar">
              <span className="reactions-label">React:</span>
              <div className="emoji-list">
                {EMOJIS.map(emoji => (
                  <button
                    key={emoji}
                    className="btn-emoji"
                    disabled={reactionCooldown > 0}
                    onClick={() => handleSendReaction(emoji)}
                    title={reactionCooldown > 0 ? 'Wait a moment...' : `Send ${emoji}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Actions, Events & Turn History */}
        <section className="side-panel-section">
          {/* Waiting Banner */}
          {isWaiting && (
            <div className="waiting-card">
              <div className="waiting-pulse-icon">
                <Share2 size={28} />
              </div>
              <h3>Waiting for Opponent</h3>
              <p>Share this link or code with a friend to play simultaneously in real time.</p>
              <div className="waiting-copy-box">
                <input 
                  type="text" 
                  readOnly 
                  value={`${window.location.origin}${window.location.pathname}?room=${roomId}`}
                  className="input-field share-input"
                  onClick={(e) => e.target.select()}
                />
                <button className="btn btn-primary" onClick={handleCopyLink}>
                  {copiedLink ? <Check size={18} /> : <Copy size={18} />}
                  <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Stable Fixed-Height Action Control Card (No UI shifts) */}
          {gameState.status === 'playing' && !isSpectator && (
            <div className="action-control-card fixed-action-card">
              <div className="action-card-header">
                <span className="action-card-title">Turn #{gameState.turnCount || 1} Status</span>
                {myStatus && !enemyStatus && (
                  <button className="btn btn-secondary btn-xs undo-btn" onClick={handleUndoMove} title="Press Escape to undo move">
                    <Undo2 size={13} /> Undo Move <kbd className="kbd-hint">Esc</kbd>
                  </button>
                )}
              </div>

              <div className="action-status-content">
                {!myStatus ? (
                  <div className="prompt-status-row">
                    <span className="dot-indicator pulse-blue"></span>
                    <span className="status-label">Your turn: pick a move</span>
                  </div>
                ) : (
                  <div className="prompt-status-row">
                    <span className="dot-indicator pulse-green"></span>
                    <span className="status-label">
                      {enemyStatus
                        ? "Both locked in — resolving turn..."
                        : "Move locked in — waiting for opponent..."}
                    </span>
                  </div>
                )}
                {intendedMove && (
                  <div className="staged-mini-badge">
                    {intendedMove.isDefend ? (
                      <>🛡️ Defend {intendedMove.to.toUpperCase()} with {pieceName(intendedMove.piece)} ({intendedMove.from.toUpperCase()})</>
                    ) : (
                      <>{pieceName(intendedMove.piece)} {intendedMove.from.toUpperCase()} ➔ {intendedMove.to.toUpperCase()}</>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Turn Log */}
          <div className="history-card">
            <h4 className="history-card-title">Turn Log</h4>
            <div className="history-scroll">
              {isGameOver && (
                <button 
                  type="button"
                  className={`history-starting-pos-btn ${reviewTurnIndex === 0 ? 'active' : ''}`}
                  onClick={() => {
                    setIsModalDismissed(true);
                    setReviewTurnIndex(0);
                    setIsPlayingReplay(false);
                  }}
                >
                  ⏮ Starting Position
                </button>
              )}
              {(!gameState.history || gameState.history.length === 0) ? (
                <div className="empty-history">Moves will appear here after each turn.</div>
              ) : (
                <div className="history-list">
                  {gameState.history.map((entry, idx) => {
                    const isThisTurnSelected = isGameOver && (reviewTurnIndex === (idx + 1));
                    return (
                      <div 
                        key={idx} 
                        className={`history-row ${isThisTurnSelected ? 'history-row-active' : ''} ${isGameOver ? 'history-row-clickable' : ''}`}
                        onClick={() => {
                          if (isGameOver) {
                            setIsModalDismissed(true);
                            setReviewTurnIndex(idx + 1);
                            setIsPlayingReplay(false);
                          }
                        }}
                        title={isGameOver ? `Click to review Turn ${idx + 1}` : undefined}
                      >
                        <div className="history-row-main">
                          <span className="turn-number-tag">#{entry.turn}</span>
                          <div className="moves-pair">
                            <span className="history-move white-move">
                              <span className="side-indicator-dot dot-w" /> {entry.whiteMove}
                            </span>
                            <span className="history-move black-move">
                              <span className="side-indicator-dot dot-b" /> {entry.blackMove}
                            </span>
                          </div>
                        </div>
                        {entry.events && entry.events.length > 0 && (
                          <div className="events-sublist">
                            {entry.events.map((evt, eIdx) => (
                              <span key={eIdx} className={`event-note event-note-${evt.type}`}>
                                {evt.message}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Game Over Modal with Elo Adjustment Display */}
      {isGameOver && !isModalDismissed && (
        <div className="modal-backdrop">
          <div className="game-over-modal">
            <button 
              type="button"
              className="modal-close-icon-btn" 
              onClick={() => setIsModalDismissed(true)} 
              title="Close modal to review board"
            >
              <X size={20} />
            </button>

            <div className="modal-icon-header">
              {gameState.status === 'draw' ? (
                <AlertTriangle size={48} className="modal-icon-draw" />
              ) : (
                (gameState.status === 'w_won' && myColor === 'w') || (gameState.status === 'b_won' && myColor === 'b') ? (
                  <Trophy size={48} className="modal-icon-win" />
                ) : (
                  <Skull size={48} className="modal-icon-lose" />
                )
              )}
            </div>

            <h2 className="modal-title">
              {gameState.status === 'draw'
                ? 'Game Draw!'
                : gameState.status === 'w_won'
                ? `${whiteMeta?.username || 'White'} Wins!`
                : `${blackMeta?.username || 'Black'} Wins!`}
            </h2>

            <p className="modal-subtitle">
              {gameState.finishReason === 'timeout'
                ? gameState.forfeitedColor === 'both'
                  ? 'Both players forfeited due to timeout.'
                  : `${gameState.forfeitedColor === 'w' ? (whiteMeta?.username || 'White') : (blackMeta?.username || 'Black')} forfeited due to timeout.`
                : gameState.status === 'draw'
                ? 'Both Kings fell simultaneously in battle or mutual annihilation occurred!'
                : gameState.status === 'w_won'
                ? 'White captured Black\'s King!'
                : 'Black captured White\'s King!'}
            </p>

            {/* Elo Rating Delta Card */}
            {!isSpectator && (
              isUnrated ? (
                <div className="modal-elo-box modal-unrated-box">
                  <div className="unrated-badge-row">
                    <span className="unrated-pill">{isBotGame ? `Practice vs ${botName}` : 'Casual Match'}</span>
                  </div>
                  <div className="unrated-note">
                    Rating unaffected • {isBotGame ? 'Games against the computer are never rated.' : 'This was an unrated game.'}
                  </div>
                </div>
              ) : eloResult ? (
                <div className="modal-elo-box">
                  <span className="elo-change-title">Rating Adjustment</span>
                  <div className="elo-change-row">
                    <div className={`elo-delta-pill ${myDelta > 0 ? 'elo-plus' : myDelta < 0 ? 'elo-minus' : 'elo-even'}`}>
                      {myDelta > 0 ? (
                        <>
                          <TrendingUp size={16} /> +{myDelta}
                        </>
                      ) : myDelta < 0 ? (
                        <>
                          <TrendingDown size={16} /> {myDelta}
                        </>
                      ) : (
                        <>
                          <Minus size={16} /> 0
                        </>
                      )}
                    </div>
                    <div className="elo-calc-text">
                      New Rating: <strong>{myNewElo}</strong>
                    </div>
                  </div>
                </div>
              ) : null
            )}

            <div className="modal-actions">
              <button 
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => {
                  setIsModalDismissed(true);
                  setReviewTurnIndex(0);
                  setIsPlayingReplay(true);
                }}
              >
                <Play size={18} />
                <span>Re-watch Game (Auto-Play)</span>
              </button>
              <button 
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={() => {
                  setIsModalDismissed(true);
                  setReviewTurnIndex(replayPositions.length - 1);
                }}
              >
                <Film size={18} />
                <span>Rewind & Review Board</span>
              </button>
              <button 
                className={`btn btn-lg ${myRematchOffer ? 'btn-secondary' : 'btn-outline'}`} 
                onClick={handleOfferRematch}
                disabled={myRematchOffer}
              >
                <RotateCcw size={18} />
                <span>
                  {myRematchOffer
                    ? "Rematch Offered (Waiting for Opponent...)"
                    : enemyRematchOffer
                    ? "Accept Rematch!"
                    : "Offer Rematch"}
                </span>
              </button>
              <button className="btn btn-secondary btn-lg" onClick={onLeaveRoom}>
                <ArrowLeft size={18} /> Back to Lobby
              </button>
            </div>
          </div>
        </div>
      )}

      <HowToPlayModal 
        isOpen={showHowToPlay} 
        onClose={() => setShowHowToPlay(false)} 
      />
    </div>
  );
}
