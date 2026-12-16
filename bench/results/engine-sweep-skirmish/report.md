# SimulChess Round-Robin Tournament Report

- **Models**: `E2 tau=0.25` (`engine:depth=2:tau=0.25`), `E2 tau=0.5` (`engine:depth=2:tau=0.5`), `E2 best` (`engine:depth=2:tau=1:pick=best`), `E2 tau=2` (`engine:depth=2:tau=2`), `E2 tau=1` (`engine:depth=2:tau=1`), `E1 best` (`engine:depth=1:tau=1:pick=best`), `E1 tau=0.25` (`engine:depth=1:tau=0.25`), `E1 tau=0.5` (`engine:depth=1:tau=0.5`), `Tactical` (`tactical:temp=0.45`), `E1 tau=2` (`engine:depth=1:tau=2`), `E1 tau=1` (`engine:depth=1:tau=1`)
- **Variant**: `skirmish`
- **Games**: 220 (4 per pair, maxTurns: 300, seed: 7)

## Standings & Glicko-2 Ratings

| Rank | Agent | W-L-D | Points | Score % (95% CI) | As White | As Black | Glicko-2 |
| ---: | --- | --- | ---: | --- | --- | --- | --- |
| 1 | E2 tau=0.25 | 26-5-9 | 30.5/40 | 76.3% (65.2%–87.3%) | 14-2-4 | 12-3-5 | 1692 (RD 82) |
| 2 | E2 tau=0.5 | 18-3-19 | 27.5/40 | 68.8% (59%–78.5%) | 9-2-9 | 9-1-10 | 1635 (RD 76) |
| 3 | E2 best | 13-4-23 | 24.5/40 | 61.3% (51.6%–70.9%) | 6-2-12 | 7-2-11 | 1599 (RD 71) |
| 4 | E2 tau=2 | 13-6-21 | 23.5/40 | 58.8% (48.3%–69.2%) | 6-2-12 | 7-4-9 | 1585 (RD 71) |
| 5 | E2 tau=1 | 11-5-24 | 23/40 | 57.5% (47.9%–67.1%) | 6-3-11 | 5-2-13 | 1561 (RD 71) |
| 6 | E1 best | 7-7-26 | 20/40 | 50% (40.7%–59.3%) | 3-3-14 | 4-4-12 | 1494 (RD 71) |
| 7 | E1 tau=0.25 | 8-12-20 | 18/40 | 45% (34%–56%) | 4-5-11 | 4-7-9 | 1465 (RD 71) |
| 8 | E1 tau=0.5 | 6-13-21 | 16.5/40 | 41.3% (30.8%–51.7%) | 2-7-11 | 4-6-10 | 1433 (RD 72) |
| 9 | Tactical | 3-16-21 | 13.5/40 | 33.8% (24.2%–43.3%) | 2-9-9 | 1-7-12 | 1372 (RD 74) |
| 10 | E1 tau=2 | 2-17-21 | 12.5/40 | 31.3% (22.2%–40.3%) | 1-9-10 | 1-8-11 | 1373 (RD 77) |
| 11 | E1 tau=1 | 3-22-15 | 10.5/40 | 26.3% (16.3%–36.2%) | 2-11-7 | 1-11-8 | 1316 (RD 79) |

## Head-to-Head Matrix (W-L-D)

| Agent | E2 tau=0.25 | E2 tau=0.5 | E2 best | E2 tau=2 | E2 tau=1 | E1 best | E1 tau=0.25 | E1 tau=0.5 | Tactical | E1 tau=2 | E1 tau=1 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| E2 tau=0.25 | — | 2-1-1 | 2-0-2 | 2-1-1 | 1-1-2 | 4-0-0 | 2-1-1 | 4-0-0 | 3-1-0 | 3-0-1 | 3-0-1 |
| E2 tau=0.5 | 1-2-1 | — | 1-0-3 | 1-0-3 | 1-0-3 | 1-0-3 | 2-0-2 | 2-0-2 | 2-1-1 | 4-0-0 | 3-0-1 |
| E2 best | 0-2-2 | 0-1-3 | — | 1-0-3 | 0-1-3 | 0-0-4 | 3-0-1 | 3-0-1 | 2-0-2 | 1-0-3 | 3-0-1 |
| E2 tau=2 | 1-2-1 | 0-1-3 | 0-1-3 | — | 0-0-4 | 1-1-2 | 2-1-1 | 3-0-1 | 2-0-2 | 1-0-3 | 3-0-1 |
| E2 tau=1 | 1-1-2 | 0-1-3 | 1-0-3 | 0-0-4 | — | 1-1-2 | 2-0-2 | 0-1-3 | 1-0-3 | 2-1-1 | 3-0-1 |
| E1 best | 0-4-0 | 0-1-3 | 0-0-4 | 1-1-2 | 1-1-2 | — | 0-0-4 | 0-0-4 | 0-0-4 | 2-0-2 | 3-0-1 |
| E1 tau=0.25 | 1-2-1 | 0-2-2 | 0-3-1 | 1-2-1 | 0-2-2 | 0-0-4 | — | 1-0-3 | 3-0-1 | 2-0-2 | 0-1-3 |
| E1 tau=0.5 | 0-4-0 | 0-2-2 | 0-3-1 | 0-3-1 | 1-0-3 | 0-0-4 | 0-1-3 | — | 2-0-2 | 0-0-4 | 3-0-1 |
| Tactical | 1-3-0 | 1-2-1 | 0-2-2 | 0-2-2 | 0-1-3 | 0-0-4 | 0-3-1 | 0-2-2 | — | 0-1-3 | 1-0-3 |
| E1 tau=2 | 0-3-1 | 0-4-0 | 0-1-3 | 0-1-3 | 1-2-1 | 0-2-2 | 0-2-2 | 0-0-4 | 1-0-3 | — | 0-2-2 |
| E1 tau=1 | 0-3-1 | 0-3-1 | 0-3-1 | 0-3-1 | 0-3-1 | 0-3-1 | 1-0-3 | 0-3-1 | 0-1-3 | 2-0-2 | — |

## Unforced Draws

Draws by repetition, the 50-move rule, the turn cap, or mutual king capture while ahead by at least 5 pawns of material. Reprieves are draws the agent got while behind.

| Agent | Draws | Unforced draws | % of draws | % of games | Avg lead (pawns) | Reprieves | Unforced by reason |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| E2 tau=0.25 | 9 | 6 | 66.7% | 15% | 19.67 | 2 | mutual_king_loss=4, fifty_move_rule=1, threefold_repetition=1 |
| E2 tau=0.5 | 19 | 10 | 52.6% | 25% | 16.8 | 4 | mutual_king_loss=5, fifty_move_rule=1, threefold_repetition=4 |
| E2 best | 23 | 14 | 60.9% | 35% | 13.79 | 5 | threefold_repetition=10, mutual_king_loss=4 |
| E2 tau=2 | 21 | 7 | 33.3% | 17.5% | 13.14 | 9 | fifty_move_rule=1, threefold_repetition=2, mutual_king_loss=4 |
| E2 tau=1 | 24 | 13 | 54.2% | 32.5% | 15.92 | 6 | fifty_move_rule=1, mutual_king_loss=6, threefold_repetition=6 |
| E1 best | 26 | 10 | 38.5% | 25% | 20.9 | 9 | threefold_repetition=8, mutual_king_loss=2 |
| E1 tau=0.25 | 20 | 4 | 20% | 10% | 10.5 | 10 | mutual_king_loss=1, fifty_move_rule=3 |
| E1 tau=0.5 | 21 | 8 | 38.1% | 20% | 11.13 | 8 | mutual_king_loss=5, threefold_repetition=1, fifty_move_rule=2 |
| Tactical | 21 | 10 | 47.6% | 25% | 13.5 | 7 | threefold_repetition=9, mutual_king_loss=1 |
| E1 tau=2 | 21 | 1 | 4.8% | 2.5% | 9 | 13 | fifty_move_rule=1 |
| E1 tau=1 | 15 | 0 | 0% | 0% | 0 | 10 | - |

## Agent Telemetry & Token Usage

| Agent | Moves | Avg Latency | p95 Latency | Invalid | Forfeits | Fallbacks | Input Tokens | Output Tokens | Reasoning Tokens | Total Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| E2 tau=0.25 | 1407 | 1005.65 ms | 2184.43 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=0.5 | 1528 | 648.55 ms | 1412.14 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 best | 1391 | 436.27 ms | 921.01 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=2 | 1700 | 300.84 ms | 676.44 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=1 | 1217 | 462.29 ms | 915.84 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E1 best | 1436 | 10.37 ms | 23.31 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E1 tau=0.25 | 1890 | 32.86 ms | 72.08 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E1 tau=0.5 | 1877 | 18.68 ms | 40.52 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| Tactical | 929 | 0.05 ms | 0.09 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E1 tau=2 | 1527 | 7.32 ms | 16.36 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E1 tau=1 | 1658 | 12.06 ms | 24.89 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Game & Combat Summary

- **Turns per game**: avg 37.6 (min 3, max 139)
- **Finish reasons**: `mutual_king_loss`: 42, `threefold_repetition`: 58, `fifty_move_rule`: 10, `king_capture`: 110
- **Combat events**: captures=2368, collisions=118, counter-ambushes=234, swaps=387, defend-holds=1805
