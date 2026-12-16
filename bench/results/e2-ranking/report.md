# SimulChess Round-Robin Tournament Report

- **Models**: `E2 tau=0.25` (`engine:depth=2:tau=0.25`), `E2 tau=0.5` (`engine:depth=2:tau=0.5`), `E2 best` (`engine:depth=2:tau=1:pick=best`), `E2 tau=1` (`engine:depth=2:tau=1`), `E2 tau=2` (`engine:depth=2:tau=2`)
- **Variant**: `skirmish`
- **Games**: 1200 (120 per pair, maxTurns: 300, seed: 11)

## Standings & Glicko-2 Ratings

| Rank | Agent | W-L-D | Points | Score % (95% CI) | As White | As Black | Glicko-2 |
| ---: | --- | --- | ---: | --- | --- | --- | --- |
| 1 | E2 tau=0.25 | 135-63-282 | 276/480 | 57.5% (54.7%–60.3%) | 66-32-142 | 69-31-140 | 1550 (RD 68) |
| 2 | E2 tau=0.5 | 118-77-285 | 260.5/480 | 54.3% (51.4%–57.1%) | 61-43-136 | 57-34-149 | 1582 (RD 68) |
| 3 | E2 best | 113-89-278 | 252/480 | 52.5% (49.6%–55.4%) | 59-40-141 | 54-49-137 | 1495 (RD 68) |
| 4 | E2 tau=1 | 96-112-272 | 232/480 | 48.3% (45.4%–51.3%) | 47-56-137 | 49-56-135 | 1453 (RD 68) |
| 5 | E2 tau=2 | 51-172-257 | 179.5/480 | 37.4% (34.6%–40.2%) | 24-85-131 | 27-87-126 | 1413 (RD 68) |

## Head-to-Head Matrix (W-L-D)

| Agent | E2 tau=0.25 | E2 tau=0.5 | E2 best | E2 tau=1 | E2 tau=2 |
| --- | --- | --- | --- | --- | --- |
| E2 tau=0.25 | — | 28-19-73 | 32-17-71 | 33-15-72 | 42-12-66 |
| E2 tau=0.5 | 19-28-73 | — | 25-23-72 | 28-18-74 | 46-8-66 |
| E2 best | 17-32-71 | 23-25-72 | — | 26-26-68 | 47-6-67 |
| E2 tau=1 | 15-33-72 | 18-28-74 | 26-26-68 | — | 37-25-58 |
| E2 tau=2 | 12-42-66 | 8-46-66 | 6-47-67 | 25-37-58 | — |

## Unforced Draws

Draws by repetition, the 50-move rule, the turn cap, or mutual king capture while ahead by at least 5 pawns of material. Reprieves are draws the agent got while behind.

| Agent | Draws | Unforced draws | % of draws | % of games | Avg lead (pawns) | Reprieves | Unforced by reason |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| E2 tau=0.25 | 282 | 116 | 41.1% | 24.2% | 14.31 | 72 | mutual_king_loss=61, fifty_move_rule=25, threefold_repetition=30 |
| E2 tau=0.5 | 285 | 108 | 37.9% | 22.5% | 14.31 | 87 | mutual_king_loss=61, threefold_repetition=28, fifty_move_rule=19 |
| E2 best | 278 | 92 | 33.1% | 19.2% | 14.15 | 97 | mutual_king_loss=40, threefold_repetition=49, fifty_move_rule=3 |
| E2 tau=1 | 272 | 97 | 35.7% | 20.2% | 14.66 | 83 | threefold_repetition=29, mutual_king_loss=55, fifty_move_rule=13 |
| E2 tau=2 | 257 | 51 | 19.8% | 10.6% | 11.37 | 125 | fifty_move_rule=6, mutual_king_loss=28, threefold_repetition=17 |

## Agent Telemetry & Token Usage

| Agent | Moves | Avg Latency | p95 Latency | Invalid | Forfeits | Fallbacks | Input Tokens | Output Tokens | Reasoning Tokens | Total Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| E2 tau=0.25 | 20058 | 1630.97 ms | 4071 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=0.5 | 19892 | 1067.64 ms | 2605.75 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 best | 17547 | 776.73 ms | 1815.44 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=1 | 19997 | 731.75 ms | 1733.53 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=2 | 19172 | 535.67 ms | 1288.76 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Game & Combat Summary

- **Turns per game**: avg 40.3 (min 3, max 172)
- **Finish reasons**: `king_capture`: 513, `threefold_repetition`: 227, `mutual_king_loss`: 385, `fifty_move_rule`: 75
- **Combat events**: captures=13471, collisions=879, counter-ambushes=1489, swaps=1461, defend-holds=9460
