#!/usr/bin/env python3
import argparse
import json
import os
import re
import sys
from pathlib import Path

import wandb


def load_env_fallback():
    for filename in (".env", ".env.local"):
        path = Path.cwd() / filename
        if not path.is_file():
            continue
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip()
            if (val.startswith('"') and val.endswith('"')) or (
                val.startswith("'") and val.endswith("'")
            ):
                val = val[1:-1]
            if key and not os.environ.get(key):
                os.environ[key] = val


def avg_ms(latencies):
    if not latencies:
        return 0.0
    return round(sum(latencies) / len(latencies), 2)


def slugify(name):
    slug = re.sub(r"[^a-z0-9]+", "_", str(name).lower()).strip("_")
    return slug or "agent"


def main():
    parser = argparse.ArgumentParser(description="Upload SimulChess benchmark results to Weights & Biases")
    parser.add_argument("--dir", required=True, help="Directory containing summary.json and games.jsonl")
    parser.add_argument("--project", default=None, help="W&B project name")
    parser.add_argument("--entity", default=None, help="W&B entity / username / team")
    parser.add_argument("--run-name", default=None, help="W&B run display name")
    parser.add_argument("--tags", default="", help="Comma-separated W&B tags")
    parser.add_argument("--group", default=None, help="W&B run group")
    args = parser.parse_args()

    load_env_fallback()

    api_key = os.environ.get("WANDB_API_KEY", "").strip()
    if not api_key:
        print(
            "Error: Missing WANDB_API_KEY. Set WANDB_API_KEY in environment or .env.local.",
            file=sys.stderr,
        )
        sys.exit(1)

    out_dir = Path(args.dir).resolve()
    summary_path = out_dir / "summary.json"
    games_path = out_dir / "games.jsonl"
    report_path = out_dir / "report.md"

    if not summary_path.is_file():
        print(f"Error: summary.json not found at {summary_path}", file=sys.stderr)
        sys.exit(1)

    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    games = []
    if games_path.is_file():
        for line in games_path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                games.append(json.loads(line))
    games.sort(key=lambda g: g.get("gameIndex", 0))

    config = summary.get("config", {})
    is_tournament = summary.get("mode") == "tournament"
    project = args.project or os.environ.get("WANDB_PROJECT") or "simulchess-bench"
    entity = args.entity or os.environ.get("WANDB_ENTITY") or None
    if is_tournament:
        model_count = len(summary.get("standings", [])) or len(config.get("agents", []))
        default_name = f"{model_count}-Model Tournament ({config.get('variant', 'skirmish')})"
    else:
        default_name = f"{config.get('nameA', 'AgentA')} vs {config.get('nameB', 'AgentB')} ({config.get('variant', 'standard')})"
    run_name = args.run_name or default_name
    tags = [t.strip() for t in (args.tags or "").split(",") if t.strip()]

    wandb_dir = out_dir / ".wandb"
    wandb_dir.mkdir(parents=True, exist_ok=True)
    os.environ["WANDB_API_KEY"] = api_key
    os.environ.setdefault("WANDB_SILENT", "true")

    run = wandb.init(
        project=project,
        entity=entity,
        name=run_name,
        group=args.group or None,
        tags=tags or None,
        config=config,
        dir=str(wandb_dir),
    )

    try:
        run.define_metric("game_step")
        metric_prefixes = (
            ("glicko2/*", "score/*", "tokens/*", "cumulative/*", "game/*")
            if is_tournament
            else ("glicko2/*", "score/*", "cumulative/*", "game/*", "telemetry/*")
        )
        for prefix in metric_prefixes:
            run.define_metric(prefix, step_metric="game_step")

        columns = [
            "game",
            "white",
            "black",
            "winner",
            "finish_reason",
            "turns",
            "duration_ms",
            "captures",
            "collisions",
            "counter_ambushes",
            "swaps",
            "w_avg_ms",
            "b_avg_ms",
            "w_invalid",
            "b_invalid",
            "opening_moves",
        ]
        table = wandb.Table(columns=columns)
        for g in games:
            ev = g.get("eventCounts", {})
            tel_w = g.get("telemetry", {}).get("w", {})
            tel_b = g.get("telemetry", {}).get("b", {})
            opening = ", ".join(
                f"#{h['turn']}:{h.get('whiteUci', '')}/{h.get('blackUci', '')}"
                for h in g.get("history", [])[:3]
            )
            table.add_data(
                g.get("gameIndex"),
                g.get("white", {}).get("name"),
                g.get("black", {}).get("name"),
                g.get("winner"),
                g.get("finishReason"),
                g.get("turnsPlayed"),
                g.get("durationMs"),
                ev.get("captures", 0),
                ev.get("collisions", 0),
                ev.get("counterAmbushes", 0),
                ev.get("swaps", 0),
                avg_ms(tel_w.get("latenciesMs", [])),
                avg_ms(tel_b.get("latenciesMs", [])),
                tel_w.get("invalidAttempts", 0),
                tel_b.get("invalidAttempts", 0),
                opening,
            )

        turn_columns = [
            "game",
            "turn",
            "white",
            "black",
            "white_move",
            "black_move",
            "events",
            "white_reasoning",
            "black_reasoning",
            "white_thought",
            "black_thought",
            "white_ms",
            "black_ms",
        ]
        turns_table = wandb.Table(columns=turn_columns)
        for g in games:
            w_name = g.get("white", {}).get("name")
            b_name = g.get("black", {}).get("name")
            for h in g.get("history", []):
                ev_str = "; ".join(e.get("message", "") for e in h.get("events", []))
                turns_table.add_data(
                    g.get("gameIndex"),
                    h.get("turn"),
                    w_name,
                    b_name,
                    h.get("whiteUci") or h.get("whiteMove"),
                    h.get("blackUci") or h.get("blackMove"),
                    ev_str,
                    (h.get("whiteReasoning") or "")[:400],
                    (h.get("blackReasoning") or "")[:400],
                    (h.get("whiteThought") or "")[:600],
                    (h.get("blackThought") or "")[:600],
                    h.get("whiteLatencyMs"),
                    h.get("blackLatencyMs"),
                )

        finish_reasons = summary.get("finishReasons", {})
        finish_table = wandb.Table(
            columns=["reason", "count"],
            data=[[reason, count] for reason, count in finish_reasons.items()] or [["none", 0]],
        )
        finish_reasons_bar = wandb.plot.bar(finish_table, "reason", "count", title="Finish Reasons")
        progression = summary.get("progression", [])

        if is_tournament:
            standings = summary.get("standings", [])
            head_to_head = summary.get("headToHead", {})
            agent_names = [s["name"] for s in standings]
            slugs = {name: slugify(name) for name in agent_names}

            standings_table = wandb.Table(
                columns=[
                    "rank",
                    "agent",
                    "wins",
                    "losses",
                    "draws",
                    "points",
                    "score_pct",
                    "glicko2",
                    "rd",
                    "avg_ms",
                    "p95_ms",
                    "invalid_moves",
                    "forfeits",
                    "input_tokens",
                    "output_tokens",
                    "reasoning_tokens",
                    "total_tokens",
                ],
                data=[
                    [
                        s.get("rank", idx + 1),
                        s["name"],
                        s.get("wins", 0),
                        s.get("losses", 0),
                        s.get("draws", 0),
                        s.get("points", 0),
                        s.get("scorePct", 0),
                        s.get("glicko2", {}).get("rating", 1500),
                        s.get("glicko2", {}).get("rd", 350),
                        s.get("telemetry", {}).get("latency", {}).get("avgMs", 0),
                        s.get("telemetry", {}).get("latency", {}).get("p95Ms", 0),
                        s.get("telemetry", {}).get("invalidAttempts", 0),
                        s.get("telemetry", {}).get("forfeits", 0),
                        s.get("telemetry", {}).get("inputTokens", 0),
                        s.get("telemetry", {}).get("outputTokens", 0),
                        s.get("telemetry", {}).get("reasoningTokens", 0),
                        s.get("telemetry", {}).get("totalTokens", 0),
                    ]
                    for idx, s in enumerate(standings)
                ],
            )

            matrix_rows = []
            for r_name in agent_names:
                row_vals = [r_name]
                for c_name in agent_names:
                    if r_name == c_name:
                        row_vals.append("—")
                    else:
                        rec = head_to_head.get(r_name, {}).get(c_name, {})
                        row_vals.append(f"{rec.get('wins', 0)}-{rec.get('losses', 0)}-{rec.get('draws', 0)}")
                matrix_rows.append(row_vals)
            matrix_table = wandb.Table(columns=["agent", *agent_names], data=matrix_rows)

            standings_bar = wandb.plot.bar(standings_table, "agent", "score_pct", title="Tournament Score % by Model")
            glicko_bar = wandb.plot.bar(standings_table, "agent", "glicko2", title="Final Glicko-2 Rating by Model")

            for idx, row in enumerate(progression):
                payload = {
                    "game_step": int(row["gameIndex"]),
                    "cumulative/games_played": idx + 1,
                    "cumulative/captures": row.get("cumCaptures", 0),
                    "cumulative/collisions": row.get("cumCollisions", 0),
                    "cumulative/counter_ambushes": row.get("cumCounterAmbushes", 0),
                    "cumulative/swaps": row.get("cumSwaps", 0),
                    "game/turns": row["turns"],
                    "game/avg_turns": row.get("runningAvgTurns", row["turns"]),
                    "game/duration_ms": row["durationMs"],
                    "game/captures": row["captures"],
                    "game/collisions": row["collisions"],
                    "game/counter_ambushes": row["counterAmbushes"],
                    "game/swaps": row["swaps"],
                    "game/defend_holds": row["defendHolds"],
                }
                for name, snap in (row.get("ratings") or {}).items():
                    sl = slugs.get(name) or slugify(name)
                    payload[f"glicko2/{sl}_rating"] = snap.get("rating", 1500)
                    payload[f"score/{sl}_pct"] = snap.get("scorePct", 0)
                    payload[f"tokens/{sl}_cum"] = snap.get("cumTokens", 0)

                if idx == len(progression) - 1:
                    payload.update(
                        {
                            "tables/games": table,
                            "tables/turns": turns_table,
                            "tables/standings": standings_table,
                            "tables/matrix": matrix_table,
                            "charts/finish_reasons": finish_reasons_bar,
                            "charts/score_pct": standings_bar,
                            "charts/glicko2": glicko_bar,
                        }
                    )
                run.log(payload, step=int(row["gameIndex"]))

            if not progression:
                run.log(
                    {
                        "game_step": 0,
                        "tables/games": table,
                        "tables/turns": turns_table,
                        "tables/standings": standings_table,
                        "tables/matrix": matrix_table,
                        "charts/finish_reasons": finish_reasons_bar,
                        "charts/score_pct": standings_bar,
                        "charts/glicko2": glicko_bar,
                    },
                    step=0,
                )

            champion = standings[0]["name"] if standings else ""
            run.summary.update(
                {
                    "champion": str(champion),
                    "leaderboard_text": " | ".join(
                        f"#{s['rank']} {s['name']}: {s['wins']}-{s['losses']}-{s['draws']} (G2 {s['glicko2']['rating']})"
                        for s in standings
                    ),
                    "finish_reasons_text": ", ".join(f"{k}={v}" for k, v in finish_reasons.items()),
                    "models_text": ", ".join(agent_names),
                }
            )
        else:
            agents = summary.get("agents", {})
            a = agents.get("a", {})
            b = agents.get("b", {})
            a_tel = a.get("telemetry", {})
            b_tel = b.get("telemetry", {})
            score_a = summary.get("scoreA", {})
            score_b_pct = round(100.0 - float(score_a.get("pct") or 0.0), 1)

            standings_table = wandb.Table(
                columns=["agent", "wins", "losses", "draws", "score_pct", "glicko2", "avg_ms", "p95_ms", "invalid_moves", "total_tokens"],
                data=[
                    [
                        config.get("nameA"),
                        a.get("wins", 0),
                        a.get("losses", 0),
                        a.get("draws", 0),
                        score_a.get("pct", 0),
                        a.get("glicko2", {}).get("rating", 1500),
                        a_tel.get("latency", {}).get("avgMs", 0),
                        a_tel.get("latency", {}).get("p95Ms", 0),
                        a_tel.get("invalidAttempts", 0),
                        (a_tel.get("inputTokens", 0) or 0)
                        + (a_tel.get("outputTokens", 0) or 0)
                        + (a_tel.get("reasoningTokens", 0) or 0),
                    ],
                    [
                        config.get("nameB"),
                        b.get("wins", 0),
                        b.get("losses", 0),
                        b.get("draws", 0),
                        score_b_pct,
                        b.get("glicko2", {}).get("rating", 1500),
                        b_tel.get("latency", {}).get("avgMs", 0),
                        b_tel.get("latency", {}).get("p95Ms", 0),
                        b_tel.get("invalidAttempts", 0),
                        (b_tel.get("inputTokens", 0) or 0)
                        + (b_tel.get("outputTokens", 0) or 0)
                        + (b_tel.get("reasoningTokens", 0) or 0),
                    ],
                ],
            )

            standings_bar = wandb.plot.bar(standings_table, "agent", "score_pct", title="Score % by Agent")

            for idx, row in enumerate(progression):
                payload = {
                    "game_step": int(row["gameIndex"]),
                    "glicko2/agent_a_rating": row["glickoA"]["rating"],
                    "glicko2/agent_b_rating": row["glickoB"]["rating"],
                    "glicko2/agent_a_rd": row["glickoA"]["rd"],
                    "glicko2/agent_b_rd": row["glickoB"]["rd"],
                    "score/agent_a_game": row["scoreA"],
                    "score/agent_a_cum_pct": row["cumScoreAPct"],
                    "score/agent_a_elo_diff": row.get("runningEloDiff", 0),
                    "cumulative/games_played": idx + 1,
                    "cumulative/agent_a_wins": row.get("cumWinsA", 0),
                    "cumulative/agent_a_losses": row.get("cumLossesA", 0),
                    "cumulative/agent_a_draws": row.get("cumDrawsA", 0),
                    "cumulative/captures": row.get("cumCaptures", 0),
                    "cumulative/collisions": row.get("cumCollisions", 0),
                    "cumulative/counter_ambushes": row.get("cumCounterAmbushes", 0),
                    "cumulative/swaps": row.get("cumSwaps", 0),
                    "cumulative/agent_a_tokens": row.get("cumTokensA", 0),
                    "cumulative/agent_b_tokens": row.get("cumTokensB", 0),
                    "game/turns": row["turns"],
                    "game/avg_turns": row.get("runningAvgTurns", row["turns"]),
                    "game/duration_ms": row["durationMs"],
                    "game/captures": row["captures"],
                    "game/collisions": row["collisions"],
                    "game/counter_ambushes": row["counterAmbushes"],
                    "game/swaps": row["swaps"],
                    "game/defend_holds": row["defendHolds"],
                    "telemetry/agent_a_avg_latency_ms": row["aAvgLatencyMs"],
                    "telemetry/agent_b_avg_latency_ms": row["bAvgLatencyMs"],
                    "telemetry/agent_a_invalid": row["aInvalidAttempts"],
                    "telemetry/agent_b_invalid": row["bInvalidAttempts"],
                    "telemetry/agent_a_tokens": row["aTokens"],
                    "telemetry/agent_b_tokens": row["bTokens"],
                }
                if idx == len(progression) - 1:
                    payload.update(
                        {
                            "tables/games": table,
                            "tables/turns": turns_table,
                            "tables/standings": standings_table,
                            "charts/finish_reasons": finish_reasons_bar,
                            "charts/score_pct": standings_bar,
                        }
                    )
                run.log(payload, step=int(row["gameIndex"]))

            if not progression:
                run.log(
                    {
                        "game_step": 0,
                        "tables/games": table,
                        "tables/turns": turns_table,
                        "tables/standings": standings_table,
                        "charts/finish_reasons": finish_reasons_bar,
                        "charts/score_pct": standings_bar,
                    },
                    step=0,
                )

            # Keep summary strictly text-only so W&B does not create empty _step line charts for static summary numbers
            run.summary.update(
                {
                    "agent_a_name": str(config.get("nameA", "")),
                    "agent_b_name": str(config.get("nameB", "")),
                    "agent_a_record": f"{a.get('wins', 0)}-{a.get('losses', 0)}-{a.get('draws', 0)}",
                    "agent_b_record": f"{b.get('wins', 0)}-{b.get('losses', 0)}-{b.get('draws', 0)}",
                    "score_summary": f"{score_a.get('pct')}% (95% CI {score_a.get('ci95LowPct')}%-{score_a.get('ci95HighPct')}%)",
                    "finish_reasons_text": ", ".join(f"{k}={v}" for k, v in finish_reasons.items()),
                }
            )

        artifact = wandb.Artifact(name=f"simulchess-bench-{run.id}", type="benchmark-results")
        for fpath in (summary_path, report_path, games_path):
            if fpath.is_file():
                artifact.add_file(str(fpath))
        run.log_artifact(artifact)

        run_url = run.url or ""
        project_path = f"{run.entity}/{run.project}/{run.id}"
        run.finish()
        print(f"WANDB_RUN_URL={run_url}")
        print(f"WANDB_PROJECT_PATH={project_path}")
    except Exception:
        run.finish(exit_code=1)
        raise


if __name__ == "__main__":
    main()
