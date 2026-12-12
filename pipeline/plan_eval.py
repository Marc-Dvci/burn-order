"""Evidence for the plan board, written to docs/plan-evaluation.json.

1. Traits carry to pro play: for each role and trait, Pearson r between a champion's solo-queue
   percentile and what it did in 2026 GRID pro games (positions every 5 s, box scores). Solo
   queue never sees a pro game, so every pro game is held out. Series-resampled 95% intervals.
2. Fearless burns plans: for every team-game of GRID series from July 2025 on, each plan's bans
   to close with the team's proven pools (two or more stage games in the year) as of the series date, after
   the champions burned by earlier games of the series. The same with every stage pick counted. Mean by game number, and plans out of reach of one ban phase (3+ bans).
3. What teams run: share of drafts executing each plan in Games 1-2 and in Games 3-5.
4. Who burns a team's plans: for every team-game from Game 2 on, each plan's depth with no burns,
   with only the team's own earlier picks burned, with only the opponent's, and with both; the
   loss is split between the two (Shapley: the average of each side's effect added first and
   added second). The burn order exists because the own share is large.

Needs the GRID clone and the bulk downloads in .cache (see docs/DATA.md). Usage:
    python -m pipeline.plan_eval
"""

from __future__ import annotations

import gzip
import json
import math
import random
from collections import defaultdict
from pathlib import Path
from typing import Any

from pipeline.games import load
from pipeline.plans import ROLES, analyse, bans_to_close, load_plans, load_traits, plans_of
from pipeline.pools import PROVEN, pool, proven, soloq_games, stage_games
from pipeline.rift import half, territory, zone
from pipeline.traits import legendary_items

ROOT = Path(__file__).resolve().parents[1]
RICH = ROOT / ".cache" / "rich" / "games_rich.jsonl.gz"
ITEMS = ROOT / ".cache" / "review-2026-12-10" / "item.json"
OUT = ROOT / "docs" / "plan-evaluation.json"
LANE = {"top": "top-lane", "mid": "mid-lane", "bot": "bot-lane", "support": "bot-lane"}
FROM = "2025-07-01"


def _in_base(p: list[float]) -> bool:
    return p[0] + p[1] < 4600 or p[0] + p[1] > 25400


def _pearson(xs: list[float], ys: list[float]) -> float:
    n = len(xs)
    mx, my = sum(xs) / n, sum(ys) / n
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys, strict=True))
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    return sxy / math.sqrt(sxx * syy) if sxx and syy else 0.0


def pro_rows(games: dict[str, dict[str, Any]], traits: dict[str, Any]) -> list[tuple[str, str, str, str, float, float]]:
    """(series, role, trait, champion, solo-queue percentile, pro value) for 2026 pro player-games."""
    items = json.loads(ITEMS.read_text(encoding="utf-8"))["data"]
    big = {v["name"] for k, v in items.items() if int(k) in legendary_items(ITEMS)}
    out = []

    def add(series: str, player_role: str, trait: str, champion: str, value: float) -> None:
        p = ((traits.get(champion) or {}).get("roles", {}).get(player_role) or {}).get("p", {}).get(trait)
        if p is not None:
            out.append((series, player_role, trait, champion, float(p), value))

    with gzip.open(RICH, "rt", encoding="utf-8") as handle:
        for line in handle:
            r = json.loads(line)
            g = games.get(r["game"])
            if not g or g["date"] < "2026-01-01" or not g.get("standard") or len(g["teams"]) != 2:
                continue
            snaps = {int(k): v for k, v in r["pos"].items()}
            if not snaps or max(snaps) < 1200:
                continue
            roles, team_of, champ, side = g["roles"], g["team_of"], g["champion_of"], g["sides"]
            first: dict[str, int] = {}
            for t, pid, name in r["items"]:
                if name in big and pid not in first:
                    first[pid] = t
            for team in g["teams"]:
                mine = [p for p in roles if team_of.get(p) == team]
                taken = sum((r["box"].get(p) or {}).get("damageTaken") or 0 for p in mine)
                for pl in mine:
                    role = roles[pl]
                    seen = away = top = 0
                    for t in range(180, 601, 5):
                        pos = snaps.get(t, {}).get(pl)
                        if not pos or _in_base(pos):
                            continue
                        seen += 1
                        if role == "jungle":
                            top += half(pos[0], pos[1]) == "top"
                        else:
                            away += zone(pos[0], pos[1]) != LANE[role]
                    if seen >= 40:
                        if role == "jungle":
                            add(g["series_id"], role, "topside", champ[pl], top / seen)
                        else:
                            add(g["series_id"], role, "roam", champ[pl], away / seen)
                    if role != "support":
                        allies = [q for q in mine if q != pl]
                        n = alone = 0
                        for t in range(840, 1501, 5):
                            frame = snaps.get(t, {})
                            pos = frame.get(pl)
                            if not pos or _in_base(pos):
                                continue
                            n += 1
                            if zone(pos[0], pos[1]) in ("top-lane", "bot-lane") and territory(pos[0], pos[1]) != side[team]:
                                far = sum(
                                    1
                                    for a in allies
                                    if frame.get(a) and math.hypot(pos[0] - frame[a][0], pos[1] - frame[a][1]) > 5000
                                )
                                alone += far >= 3
                        if n >= 60:
                            add(g["series_id"], role, "split", champ[pl], alone / n)
                        if pl in first:
                            add(g["series_id"], role, "spike", champ[pl], -first[pl] / 60)
                    b = r["box"].get(pl) or {}
                    if taken and b.get("damageTaken") is not None:
                        add(g["series_id"], role, "frontline", champ[pl], b["damageTaken"] / taken)
    return out


def carry(rows: list[tuple[str, str, str, str, float, float]], draws: int = 400, seed: int = 3) -> list[dict[str, Any]]:
    """Pearson r per role and trait with a 95% interval from resampling whole series."""
    rng = random.Random(seed)
    groups: dict[tuple[str, str], dict[str, list[tuple[float, float]]]] = defaultdict(lambda: defaultdict(list))
    for series, role, trait, _c, p, v in rows:
        groups[(role, trait)][series].append((p, v))
    out = []
    for (role, trait), by_series in sorted(groups.items()):
        pts = [x for xs in by_series.values() for x in xs]
        if len(pts) < 100:
            continue
        keys = list(by_series)
        boot = []
        for _ in range(draws):
            sample = [x for k in rng.choices(keys, k=len(keys)) for x in by_series[k]]
            boot.append(_pearson([a for a, _ in sample], [b for _, b in sample]))
        boot.sort()
        out.append(
            {
                "role": role,
                "trait": trait,
                "n": len(pts),
                "series": len(keys),
                "r": round(_pearson([a for a, _ in pts], [b for _, b in pts]), 3),
                "low": round(boot[int(0.025 * draws)], 3),
                "high": round(boot[int(0.975 * draws)], 3),
            }
        )
    return out


def burn(all_games: list[dict[str, Any]], stage_min: int = PROVEN) -> dict[str, Any]:
    """Each plan's bans to close, game by game, for every team of every series since FROM."""
    plans, traits = load_plans(), load_traits()
    stage, soloq = stage_games(), soloq_games()
    by_series: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in all_games:
        if g.get("standard") and len(g["teams"]) == 2 and g["date"] >= FROM:
            by_series[g["series_id"]].append(g)
    cells: list[dict[str, Any]] = []
    ran: list[dict[str, Any]] = []
    for sid, gs in by_series.items():
        gs.sort(key=lambda game: game["number"])
        if gs[0]["number"] != 1:
            continue
        day = gs[0]["date"][:10]
        burned: set[str] = set()
        for g in gs:
            names = {r["player"]: r["name"] for r in g["roster"]}
            for team in g["teams"]:
                lineup = {g["roles"][p]: p for p in g["roles"] if g["team_of"].get(p) == team}
                if len(lineup) != 5:
                    continue
                cands = {
                    role: [
                        c for c, _s, _q in proven(pool(names.get(pid, ""), role, day, stage, soloq), stage_min) if c not in burned
                    ]
                    for role, pid in lineup.items()
                }
                if all(cands[r] for r in ROLES):
                    for plan in plans:
                        a = analyse(plan, cands, traits)
                        k = bans_to_close(plan, cands, traits)[0] if a.open else 0
                        cells.append(
                            {"series": sid, "game": g["number"], "team": team, "plan": plan["id"], "depth": 6 if k is None else k}
                        )
                draft = {g["roles"][p]: g["champion_of"][p] for p in lineup.values()}
                ran.append({"game": g["number"], "plans": plans_of(draft, plans, traits)})
            burned |= {g["champion_of"][p] for p in g["roles"]}
    games_seen = sorted({c["game"] for c in cells})
    per_plan: dict[str, dict[str, Any]] = {}
    for plan in plans:
        per_plan[plan["id"]] = {}
        for n in games_seen:
            vals = [c["depth"] for c in cells if c["plan"] == plan["id"] and c["game"] == n]
            per_plan[plan["id"]][str(n)] = {"mean": round(sum(vals) / len(vals), 2), "n": len(vals)} if vals else None
    reach = {}
    for n in games_seen:
        teams: dict[tuple[str, str], int] = defaultdict(int)
        for c in cells:
            if c["game"] == n:
                teams[(c["series"], c["team"])] += c["depth"] >= 3
        here = [c for c in cells if c["game"] == n]
        reach[str(n)] = {
            "mean": round(sum(teams.values()) / len(teams), 2),
            "teamGames": len(teams),
            "closedShare": round(sum(c["depth"] == 0 for c in here) / len(here), 3),
        }
    habits: dict[str, Any] = {}
    for phase, numbers in (("games1to2", {1, 2}), ("games3to5", {3, 4, 5})):
        rs = [r for r in ran if r["game"] in numbers]
        habits[phase] = {
            "n": len(rs),
            "share": {p["id"]: round(sum(p["id"] in r["plans"] for r in rs) / len(rs), 3) for p in plans},
        }
    return {
        "from": FROM,
        "stageGamesToCount": stage_min,
        "series": len({c["series"] for c in cells}),
        "meanBansToClose": per_plan,
        "plansNeedingThreeBans": reach,
        "habits": habits,
    }


def _depth(plan: dict[str, Any], base: dict[str, list[str]], gone: set[str], traits: dict[str, Any]) -> int:
    cands = {r: [c for c in base[r] if c not in gone] for r in base}
    if not all(cands.get(r) for r in ROLES):
        return 0
    if not analyse(plan, cands, traits).open:
        return 0
    k = bans_to_close(plan, cands, traits)[0]
    return 6 if k is None else k


def self_burn(all_games: list[dict[str, Any]], stage_min: int = PROVEN) -> dict[str, Any]:
    """How much of the depth a team's plans lose across a series its own earlier picks take."""
    plans, traits = load_plans(), load_traits()
    stage, soloq = stage_games(), soloq_games()
    by_series: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in all_games:
        if g.get("standard") and len(g["teams"]) == 2 and g["date"] >= FROM:
            by_series[g["series_id"]].append(g)
    rows: list[dict[str, Any]] = []
    for sid, gs in sorted(by_series.items()):
        gs.sort(key=lambda game: game["number"])
        if gs[0]["number"] != 1 or len(gs) < 2:
            continue
        day = gs[0]["date"][:10]
        picked: dict[str, set[str]] = defaultdict(set)
        for g in gs:
            if g["number"] >= 2:
                names = {r["player"]: r["name"] for r in g["roster"]}
                for team in g["teams"]:
                    lineup = {g["roles"][p]: p for p in g["roles"] if g["team_of"].get(p) == team}
                    if len(lineup) != 5:
                        continue
                    base = {
                        role: [c for c, _s, _q in proven(pool(names.get(pid, ""), role, day, stage, soloq), stage_min)]
                        for role, pid in lineup.items()
                    }
                    own = set(picked[team])
                    opp = set().union(*(picked[t] for t in g["teams"] if t != team))
                    for plan in plans:
                        none = _depth(plan, base, set(), traits)
                        if none == 0:
                            continue
                        d_own, d_opp, d_all = (_depth(plan, base, gone, traits) for gone in (own, opp, own | opp))
                        rows.append(
                            {
                                "series": sid,
                                "game": g["number"],
                                "plan": plan["id"],
                                "none": none,
                                "own": d_own,
                                "opp": d_opp,
                                "all": d_all,
                            }
                        )
            for team in g["teams"]:
                picked[team] |= {g["champion_of"][p] for p in g["roles"] if g["team_of"].get(p) == team}

    def split(sample_rows: list[dict[str, Any]]) -> dict[str, Any]:
        loss = sum(r["none"] - r["all"] for r in sample_rows)
        own_loss = sum(((r["none"] - r["own"]) + (r["opp"] - r["all"])) / 2 for r in sample_rows)
        broke = [r for r in sample_rows if r["none"] >= 3 > r["all"]]
        return {
            "cells": len(sample_rows),
            "depthLost": loss,
            "ownShare": round(own_loss / loss, 3) if loss else None,
            "intoOneBanPhase": len(broke),
            "ownPicksAloneDidIt": sum(r["own"] < 3 <= r["opp"] for r in broke),
            "opponentAloneDidIt": sum(r["opp"] < 3 <= r["own"] for r in broke),
        }

    out: dict[str, Any] = {
        "from": FROM,
        "stageGamesToCount": stage_min,
        "series": len({r["series"] for r in rows}),
        "all": split(rows),
        "byGame": {str(n): split([r for r in rows if r["game"] == n]) for n in sorted({r["game"] for r in rows})},
    }
    series = sorted({r["series"] for r in rows})
    rng = random.Random(5)
    shares: list[float] = []
    idx: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        idx[r["series"]].append(r)
    for _ in range(400):
        pick = [series[rng.randrange(len(series))] for _ in series]
        rs = [r for s in pick for r in idx[s]]
        v = split(rs)["ownShare"]
        if v is not None:
            shares.append(v)
    shares.sort()
    out["all"]["ownShareInterval"] = [shares[int(0.025 * len(shares))], shares[int(0.975 * len(shares)) - 1]]
    return out


def main() -> None:
    import sys

    if "--self-burn" in sys.argv:
        saved: dict[str, Any] = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
        saved["selfBurn"] = self_burn(load())
        OUT.write_text(json.dumps(saved, indent=1) + "\n", encoding="utf-8")
        print(json.dumps(saved["selfBurn"], indent=1))
        return
    all_games = load()
    traits = load_traits()
    result: dict[str, Any] = {
        "traitsCarryToPro": carry(pro_rows({g["game_id"]: g for g in all_games}, traits)),
        "fearlessBurn": burn(all_games),
        "selfBurn": self_burn(all_games),
        "everyStagePick": {"fearlessBurn": burn(all_games, 1), "selfBurn": self_burn(all_games, 1)},
    }
    OUT.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    for row in result["traitsCarryToPro"]:
        print(f"{row['role']:8s} {row['trait']:9s} r={row['r']:+.2f} [{row['low']:+.2f}, {row['high']:+.2f}] n={row['n']}")
    fb = result["fearlessBurn"]
    print("series", fb["series"], "plans needing 3+ bans by game", fb["plansNeedingThreeBans"])
    for pid, by in fb["meanBansToClose"].items():
        print(f"{pid:11s}", "  ".join(f"G{n} {v['mean']:.2f}" for n, v in by.items() if v))
    print("habits", fb["habits"])


if __name__ == "__main__":
    main()
