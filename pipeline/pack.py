"""Build the app's data pack: aggregates and model weights as of a cutoff date.

The pack holds counts, rates and fitted weights. It holds no event records, positions or
per-game rows, except the one showcase series the demo replays, which is a small excerpt.

    python pipeline/pack.py --as-of 2026-05-23 --showcase 2953533 --out src/data/pack.json
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, cast

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np
from scipy.optimize import minimize

from pipeline.features import first_blood, first_objective, first_scuttle, gold_lead, jungle_opening, snapshot_at
from pipeline.forecast import BAN_FEATURES, PICK_FEATURES, Memory, attach_series_bans, day, decisions, fit, region_of
from pipeline.games import ORDER, load, role_priors, slot_label
from pipeline.pools import pools_block
from pipeline.rift import lane_of, zone

ROOT = Path(__file__).resolve().parents[1]
SEASON_START = "2026-01-01"
GRID = 12


def r4(value: float) -> float:
    return round(float(value), 4)


def decayed(decay: Any, today: int, minimum: float = 0.02) -> dict[Any, float]:
    out = {}
    for key in decay.values:
        value = decay.get(key, today)
        if value >= minimum:
            out[key] = r4(value)
    return out


def memory_block(memory: Memory, today: int, names: dict[str, str], player_names: dict[str, str]) -> dict[str, Any]:
    league = decayed(memory.league, today)
    region = decayed(memory.region, today)
    team = decayed(memory.team, today)
    player = decayed(memory.player, today)
    pairs = decayed(memory.pairs, today, 0.25)
    block: dict[str, Any] = {
        "leagueGames": league.get(("games",), 0.0),
        "league": defaultdict(dict),
        "region": defaultdict(lambda: {"games": 0.0, "pick": {}, "ban": {}}),
        "teams": defaultdict(lambda: {"games": 0.0, "pick": {}, "ban": {}}),
        "players": defaultdict(lambda: {"games": 0.0, "pool": {}}),
        "pairs": {"one": {}, "with": {}, "into": {}},
        "rosters": {t: dict(r) for t, r in memory.roster.items()},
        "regionOf": dict(memory.region_of),
    }
    for key, value in league.items():
        if len(key) == 2:
            block["league"][key[0]][key[1]] = value
    for key, value in region.items():
        if key[1] == "games":
            block["region"][key[0]]["games"] = value
        else:
            block["region"][key[0]][key[1]][key[2]] = value
    for key, value in team.items():
        if key[1] == "games":
            block["teams"][key[0]]["games"] = value
        else:
            block["teams"][key[0]][key[1]][key[2]] = value
    for key, value in player.items():
        if key[1] == "games":
            block["players"][key[0]]["games"] = value
        else:
            block["players"][key[0]]["pool"][key[1]] = value
    for key, value in pairs.items():
        if key[0] == "one":
            block["pairs"]["one"][key[1]] = value
        else:
            block["pairs"][key[0]][f"{key[1]}|{key[2]}"] = value
    for team_id in block["teams"]:
        block["teams"][team_id]["name"] = names.get(team_id, team_id)
    for player_id in block["players"]:
        block["players"][player_id]["name"] = player_names.get(player_id, player_id)
    return json.loads(json.dumps(block))


def cell(x: float, y: float) -> int:
    col = min(GRID - 1, max(0, int(x / 15_000 * GRID)))
    row = min(GRID - 1, max(0, int(y / 15_000 * GRID)))
    return row * GRID + col


def scout_team(team: str, games: list[dict[str, Any]], comfort_pool: dict[str, Counter[str]]) -> dict[str, Any]:
    """Descriptive season scouting for one team: draft habits, pools and the first fifteen minutes."""
    record: dict[str, Any] = {"games": 0, "wins": 0, "blue": [0, 0], "red": [0, 0]}
    bans: dict[str, dict[str, int]] = defaultdict(lambda: {"n": 0, "phase1": 0, "first": 0, "g1": 0, "g3": 0})
    picks: dict[str, dict[str, Any]] = defaultdict(lambda: {"n": 0, "wins": 0, "g1": 0, "g3": 0, "first": 0, "role": Counter()})
    numbers: Counter[str] = Counter()
    first_pick_opps = 0
    first_ban_opps = 0
    players: dict[str, dict[str, Any]] = {}
    comfort: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    macro: dict[str, dict[str, Any]] = {
        side: {
            "games": 0,
            "startSide": Counter(),
            "startCamp": Counter(),
            "scuttle": Counter(),
            "firstObjective": Counter(),
            "firstObjectiveOurs": 0,
            "firstBlood": 0,
            "firstBloodLane": Counter(),
            "killsByLane": Counter(),
            "deathsByLane": Counter(),
            "gold10": [],
            "gold15": [],
            "killCells": Counter(),
            "jungle315": Counter(),
            "byJungler": defaultdict(lambda: {"n": 0, "top": 0, "wins": 0}),
        }
        for side in ("blue", "red")
    }
    for game in games:
        side = game["sides"].get(team)
        if side not in ("blue", "red"):
            continue
        won = game["winner"] == team
        number = game["number"]
        bucket = "g1" if number == 1 else ("g3" if number >= 3 else "g2")
        numbers[bucket] += 1
        record["games"] += 1
        record["wins"] += won
        record[side][0] += 1
        record[side][1] += won
        our_bans = [a for a in game["draft"] if a["team"] == team and a["type"] == "ban"]
        our_picks = [a for a in game["draft"] if a["team"] == team and a["type"] == "pick"]
        drafting_first = game["first"] == team
        if game["standard"]:
            first_ban_opps += 1
            if drafting_first:
                first_pick_opps += 1
        for index, action in enumerate(our_bans):
            entry = bans[action["champion"]]
            entry["n"] += 1
            entry["phase1"] += index < 3
            entry["first"] += index == 0 and game["standard"]
            if bucket != "g2":
                entry[bucket] += 1
        for index, action in enumerate(our_picks):
            pick_entry = picks[action["champion"]]
            pick_entry["n"] += 1
            pick_entry["wins"] += won
            pick_entry["first"] += index == 0 and drafting_first and game["standard"]
            if bucket != "g2":
                pick_entry[bucket] += 1
        for player, role in game["roles"].items():
            if game["team_of"].get(player) != team:
                continue
            champion = game["champion_of"][player]
            picks[champion]["role"][role] += 1
            slot = players.setdefault(player, {"role": Counter(), "pool": Counter(), "wins": Counter()})
            slot["role"][role] += 1
            slot["pool"][champion] += 1
            slot["wins"][champion] += won
            pool = comfort_pool.get(player, Counter())
            known = [c for c, _ in pool.most_common(5)]
            comfort[min(number, 5)][0] += champion in known
            comfort[min(number, 5)][1] += 1
        m = macro[side]
        m["games"] += 1
        jungler = next(
            (p for p, r in cast(dict[str, str], game["roles"]).items() if r == "jungle" and game["team_of"].get(p) == team), None
        )
        if jungler:
            opening = jungle_opening(game, jungler, side)
            if opening:
                m["startSide"][opening["start_side"]] += 1
                if opening["start_camp"]:
                    m["startCamp"][opening["start_camp"]] += 1
                champ = game["champion_of"][jungler]
                by = m["byJungler"][champ]
                by["n"] += 1
                by["top"] += opening["start_side"] == "top"
                by["wins"] += won
            at = snapshot_at(game, 195).get(jungler)
            if at and (at_x := at[0]) is not None:
                m["jungle315"][cell(at_x, cast(int, at[1]))] += 1
        scuttle = first_scuttle(game, team)
        if scuttle:
            m["scuttle"][scuttle] += 1
        objective = first_objective(game)
        if objective:
            m["firstObjective"][objective["type"]] += 1
            m["firstObjectiveOurs"] += objective["team"] == team
        blood = first_blood(game)
        if blood:
            m["firstBlood"] += blood["team"] == team
            if blood["team"] == team:
                m["firstBloodLane"][blood["lane"]] += 1
        for kill in game["kills"]:
            if kill["t"] > 600 or kill["x"] is None:
                continue
            lane = lane_of(zone(kill["x"], kill["y"]))
            if kill["kteam"] == team:
                m["killsByLane"][lane] += 1
                m["killCells"][cell(kill["x"], kill["y"])] += 1
            elif kill["vteam"] == team:
                m["deathsByLane"][lane] += 1
        for t, key in ((600, "gold10"), (900, "gold15")):
            lead = gold_lead(game, team, t)
            if lead is not None:
                m[key].append(lead)
    out_players = {}
    for player, slot in players.items():
        out_players[player] = {
            "role": slot["role"].most_common(1)[0][0],
            "games": sum(slot["pool"].values()),
            "pool": [[c, n, slot["wins"][c]] for c, n in slot["pool"].most_common()],
        }
    out_macro = {}
    for side, m in macro.items():
        out_macro[side] = {
            "games": m["games"],
            "startSide": dict(m["startSide"]),
            "startCamp": dict(m["startCamp"].most_common(4)),
            "scuttle": dict(m["scuttle"]),
            "firstObjective": dict(m["firstObjective"]),
            "firstObjectiveOurs": m["firstObjectiveOurs"],
            "firstBlood": m["firstBlood"],
            "firstBloodLane": dict(m["firstBloodLane"]),
            "killsByLane": dict(m["killsByLane"]),
            "deathsByLane": dict(m["deathsByLane"]),
            "gold10": summary(m["gold10"]),
            "gold15": summary(m["gold15"]),
            "killCells": dict(m["killCells"]),
            "jungle315": dict(m["jungle315"]),
            "byJungler": {c: v for c, v in sorted(m["byJungler"].items(), key=lambda kv: -kv[1]["n"])[:8]},
        }
    return {
        "record": record,
        "numbers": dict(numbers),
        "firstPickOpportunities": first_pick_opps,
        "banOpportunities": first_ban_opps,
        "bans": {c: v for c, v in sorted(bans.items(), key=lambda kv: -kv[1]["n"])[:24]},
        "picks": {
            c: {**{k: v for k, v in p.items() if k != "role"}, "role": p["role"].most_common(1)[0][0] if p["role"] else None}
            for c, p in sorted(picks.items(), key=lambda kv: -kv[1]["n"])[:40]
        },
        "players": out_players,
        "comfortByGame": {str(k): v for k, v in sorted(comfort.items())},
        "macro": out_macro,
    }


def summary(values: list[int]) -> dict[str, Any]:
    if not values:
        return {"n": 0}
    array = np.asarray(values, dtype=float)
    return {
        "n": len(values),
        "mean": int(array.mean()),
        "ahead": int((array > 0).sum()),
        "q25": int(np.percentile(array, 25)),
        "q75": int(np.percentile(array, 75)),
    }


def league_shift(games: list[dict[str, Any]]) -> dict[str, Any]:
    """Comfort picks by game number: in every series, and in the series that went to Game 5.

    A comfort pick is one of the player's five most-played champions before the series started.
    The second curve compares the same players in the same series, so it holds no selection effect
    from which series last longer.
    """
    history: dict[str, Counter[str]] = defaultdict(Counter)
    by_series: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for game in games:
        by_series[game["series_id"]].append(game)
    comfort: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    full: dict[int, list[int]] = defaultdict(lambda: [0, 0])
    for series_id in sorted(by_series, key=lambda s: by_series[s][0]["date"]):
        series = sorted(by_series[series_id], key=lambda g: g["number"])
        frozen = {p: c.copy() for p, c in history.items()}
        for game in series:
            for player in game["roles"]:
                pool = frozen.get(player, Counter())
                if sum(pool.values()) < 10:
                    continue
                top = [c for c, _ in pool.most_common(5)]
                hit = game["champion_of"][player] in top
                number = min(game["number"], 5)
                comfort[number][0] += hit
                comfort[number][1] += 1
                if len(series) >= 5:
                    full[number][0] += hit
                    full[number][1] += 1
        for game in series:
            for player in game["roles"]:
                history[player][game["champion_of"][player]] += 1
    return {
        "comfortByGame": {str(k): v for k, v in sorted(comfort.items())},
        "comfortByGameFive": {str(k): v for k, v in sorted(full.items())},
        "fiveGameSeries": sum(1 for s in by_series.values() if len(s) >= 5),
    }


def team_strength(games: list[dict[str, Any]], k: float = 24.0) -> dict[str, Any]:
    """Elo ratings in game order, and a logistic model of blue-side wins on the rating gap.

    The logistic is fitted on each game's pre-game ratings, so it measures how well strength
    and side predicted results the ratings had not yet seen.
    """
    rating: dict[str, float] = defaultdict(lambda: 1500.0)
    gaps, outcomes = [], []
    for game in games:
        sides = {side: team for team, side in cast(dict[str, str], game["sides"]).items()}
        blue, red = sides.get("blue"), sides.get("red")
        if not blue or not red or game["winner"] not in (blue, red):
            continue
        expected = 1 / (1 + 10 ** ((rating[red] - rating[blue]) / 400))
        gaps.append(math.log(expected / (1 - expected)))
        won = 1.0 if game["winner"] == blue else 0.0
        outcomes.append(won)
        rating[blue] += k * (won - expected)
        rating[red] -= k * (won - expected)
    x = np.asarray(gaps)
    y = np.asarray(outcomes)

    def loss(params: np.ndarray) -> tuple[float, np.ndarray]:
        z = params[0] + params[1] * x
        p = 1 / (1 + np.exp(-z))
        eps = 1e-9
        value = -cast(np.float64, np.mean(y * np.log(p + eps) + (1 - cast(Any, y)) * np.log(1 - p + eps)))
        grad = np.array([np.mean(p - y), np.mean((p - y) * x)])
        return float(value), grad

    fitted = minimize(loss, np.array([0.0, 1.0]), jac=True, method="L-BFGS-B").x
    return {
        "elo": {team: round(value, 1) for team, value in rating.items()},
        "blue": {"a": r4(fitted[0]), "b": r4(fitted[1])},
        "games": len(outcomes),
    }


def showcase_block(games: list[dict[str, Any]], series_id: str) -> dict[str, Any] | None:
    series = sorted((g for g in games if g["series_id"] == series_id), key=lambda g: g["number"])
    if not series:
        return None
    first = series[0]
    return {
        "seriesId": series_id,
        "event": first["event"],
        "stage": first["stage"],
        "date": first["date"],
        "patch": first["patch"],
        "bestOf": first["best_of"],
        "teams": first["teams"],
        "names": first["names"],
        "games": [
            {
                "number": g["number"],
                "sides": g["sides"],
                "first": g["first"],
                "winner": g["winner"],
                "draft": [[a["team"], a["type"], a["champion"]] for a in g["draft"]],
                "players": {p: [g["team_of"][p], r, g["champion_of"][p]] for p, r in g["roles"].items()},
            }
            for g in series
        ],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--as-of", required=True, help="Only series that started before this date are used")
    parser.add_argument("--showcase", default=None)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    games = load()
    attach_series_bans(games)
    starts: dict[str, str] = {}
    for g in games:
        starts.setdefault(g["series_id"], g["date"])
    before = [g for g in games if starts[g["series_id"]] < args.as_of]
    catalog = sorted({cast(str, a["champion"]) for g in games for a in g["draft"]})
    priors = role_priors(before)
    rows, memory = decisions(before, catalog, priors)
    weights = {}
    for kind, feature_names in (("pick", PICK_FEATURES), ("ban", BAN_FEATURES)):
        fitted = fit([r for r in rows if r.kind == kind], len(feature_names))
        weights[kind] = dict(zip(feature_names, [r4(w) for w in fitted], strict=True))
    today = day(args.as_of)
    names: dict[str, str] = {}
    player_names: dict[str, str] = {}
    for g in games:
        names.update(g["names"])
        for row in g["roster"]:
            player_names[row["player"]] = row["name"]
    season = [g for g in before if g["date"] >= SEASON_START]
    by_team: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for g in season:
        for team in g["teams"]:
            by_team[team].append(g)
    history: dict[str, Counter[str]] = defaultdict(Counter)
    for g in before:
        for player in g["roles"]:
            history[player][g["champion_of"][player]] += 1
    scout = {
        team: {"name": names.get(team, team), "region": region_of(tg[-1]), **scout_team(team, tg, history)}
        for team, tg in by_team.items()
        if len(tg) >= 6
    }
    pack = {
        "asOf": args.as_of,
        "source": {
            "provider": "GRID",
            "series": len({g["series_id"] for g in before}),
            "games": len(before),
            "seasonGames": len(season),
            "first": before[0]["date"],
            "last": before[-1]["date"],
        },
        "order": [[kind, who, slot_label(i)] for i, (kind, who) in enumerate(ORDER)],
        "champions": catalog,
        "priors": priors,
        "weights": weights,
        "memory": memory_block(memory, today, names, player_names),
        "scout": scout,
        "league": league_shift(before),
        "strength": team_strength(before),
        "grid": GRID,
        "showcase": showcase_block(games, args.showcase) if args.showcase else None,
    }
    pack["plans"] = pools_block(
        before, season, cast(dict[str, dict[str, str]], pack["memory"]["rosters"]), player_names, args.as_of, scout.keys()
    )
    args.out.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(pack, separators=(",", ":"), ensure_ascii=False)
    args.out.write_text(text, encoding="utf-8")
    print(f"{args.out}: {len(text) / 1024:.0f} KB, {len(scout)} teams, weights {weights}")


if __name__ == "__main__":
    main()
