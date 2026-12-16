# SimulChess Round-Robin Tournament Report

- **Models**: `E2 tau=0.25` (`engine:depth=2:tau=0.25:draws=lead`), `E2 best` (`engine:depth=2:tau=1:pick=best:draws=lead`), `E2 tau=0.5` (`engine:depth=2:tau=0.5:draws=lead`), `E2 tau=1` (`engine:depth=2:tau=1:draws=lead`), `E2 tau=2` (`engine:depth=2:tau=2:draws=lead`)
- **Variant**: `skirmish`
- **Games**: 1200 (120 per pair, maxTurns: 300, seed: 11)

## Standings & Glicko-2 Ratings

| Rank | Agent | W-L-D | Points | Score % (95% CI) | As White | As Black | Glicko-2 |
| ---: | --- | --- | ---: | --- | --- | --- | --- |
| 1 | E2 tau=0.25 | 195-90-195 | 292.5/480 | 60.9% (57.6%–64.2%) | 99-40-101 | 96-50-94 | 1553 (RD 68) |
| 2 | E2 best | 187-124-169 | 271.5/480 | 56.6% (53%–60.1%) | 99-52-89 | 88-72-80 | 1503 (RD 68) |
| 3 | E2 tau=0.5 | 167-118-195 | 264.5/480 | 55.1% (51.7%–58.5%) | 86-59-95 | 81-59-100 | 1555 (RD 68) |
| 4 | E2 tau=1 | 142-167-171 | 227.5/480 | 47.4% (43.8%–51%) | 74-76-90 | 68-91-81 | 1452 (RD 68) |
| 5 | E2 tau=2 | 60-252-168 | 144/480 | 30% (26.9%–33.1%) | 37-129-74 | 23-123-94 | 1372 (RD 68) |

## Head-to-Head Matrix (W-L-D)

| Agent | E2 tau=0.25 | E2 best | E2 tau=0.5 | E2 tau=1 | E2 tau=2 |
| --- | --- | --- | --- | --- | --- |
| E2 tau=0.25 | — | 50-26-44 | 38-27-55 | 51-19-50 | 56-18-46 |
| E2 best | 26-50-44 | — | 46-33-41 | 41-34-45 | 74-7-39 |
| E2 tau=0.5 | 27-38-55 | 33-46-41 | — | 50-24-46 | 57-10-53 |
| E2 tau=1 | 19-51-50 | 34-41-45 | 24-50-46 | — | 65-25-30 |
| E2 tau=2 | 18-56-46 | 7-74-39 | 10-57-53 | 25-65-30 | — |

## Unforced Draws

Draws by repetition, the 50-move rule, the turn cap, or mutual king capture while ahead by at least 5 pawns of material. Reprieves are draws the agent got while behind.

| Agent | Draws | Unforced draws | % of draws | % of games | Avg lead (pawns) | Reprieves | Unforced by reason |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| E2 tau=0.25 | 195 | 74 | 37.9% | 15.4% | 9.95 | 42 | fifty_move_rule=50, mutual_king_loss=20, threefold_repetition=4 |
| E2 best | 169 | 42 | 24.9% | 8.8% | 8.36 | 44 | threefold_repetition=4, fifty_move_rule=22, mutual_king_loss=16 |
| E2 tau=0.5 | 195 | 67 | 34.4% | 14% | 10.25 | 51 | fifty_move_rule=42, threefold_repetition=2, mutual_king_loss=23 |
| E2 tau=1 | 171 | 39 | 22.8% | 8.1% | 8.23 | 51 | fifty_move_rule=19, mutual_king_loss=16, threefold_repetition=4 |
| E2 tau=2 | 168 | 32 | 19% | 6.7% | 9.66 | 66 | mutual_king_loss=23, fifty_move_rule=8, threefold_repetition=1 |

## Agent Telemetry & Token Usage

| Agent | Moves | Avg Latency | p95 Latency | Invalid | Forfeits | Fallbacks | Input Tokens | Output Tokens | Reasoning Tokens | Total Tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| E2 tau=0.25 | 25531 | 1493.37 ms | 3910.34 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 best | 23789 | 677.25 ms | 1689.29 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=0.5 | 26499 | 953.36 ms | 2467.05 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=1 | 25013 | 667.93 ms | 1669.52 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| E2 tau=2 | 24500 | 478.77 ms | 1243.64 ms | 0 | 0 | 0 | 0 | 0 | 0 | 0 |

## Game & Combat Summary

- **Turns per game**: avg 52.2 (min 3, max 184)
- **Finish reasons**: `fifty_move_rule`: 157, `king_capture`: 751, `mutual_king_loss`: 207, `threefold_repetition`: 85
- **Combat events**: captures=15088, collisions=935, counter-ambushes=1664, swaps=1673, defend-holds=11968
