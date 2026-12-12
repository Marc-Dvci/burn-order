"""Player pools and plan habits for the plan board, as of a date (no look-ahead).

Pool of a player in a role: stage games in the 365 days before the date (Leaguepedia, every
league, CC BY-SA 3.0; GRID games where Leaguepedia has no row for the player) and ranked solo
queue in the 60 days before (Riot API, pros' listed accounts, three games or more in the role).

Plan habits of a team: the share of its season games whose draft can execute each plan, for
Games 1 and 2 and for Games 3 to 5, with the league's shares for comparison.
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from collections.abc import Iterable
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from pipeline.plans import load_plans, load_traits, plans_of
from pipeline.traits import display_names, read_jsonl

ROOT = Path(__file__).resolve().parents[1]
BULK = ROOT / ".cache" / "bulk"
LP_ROLE = {"Top": "top", "Jungle": "jungle", "Mid": "mid", "Bot": "bot", "Support": "support"}
POS = {"TOP": "top", "JUNGLE": "jungle", "MIDDLE": "mid", "BOTTOM": "bot", "UTILITY": "support"}
STAGE_DAYS = 365
SOLOQ_DAYS = 60
SOLOQ_MIN = 3
PROVEN = 2  # stage games that make a champion proven, as in src/core/library.ts
PROVEN_FLOOR = 3


def player_key(name: str) -> str:
    return name.split(" (")[0].strip().lower()


def stage_games(path: Path = BULK / "leaguepedia" / "ScoreboardPlayers.jsonl") -> dict[str, list[tuple[str, str, str, bool]]]:
    """Leaguepedia scoreboard rows by player: (date, role, champion, won)."""
    out: dict[str, list[tuple[str, str, str, bool]]] = defaultdict(list)
    if not path.exists():
        return out
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            r = json.loads(line)
            role = LP_ROLE.get(r.get("Role") or "")
            if role and r.get("Champion") and r.get("Link"):
                out[player_key(r["Link"])].append((r["DateTime UTC"][:10], role, r["Champion"], r.get("PlayerWin") == "Yes"))
    return out


def soloq_games(riot: Path = BULK / "riot") -> dict[str, list[tuple[str, str, str]]]:
    """Pros' ranked solo-queue games by player: (date, role, champion)."""
    names = display_names()
    owner: dict[str, str] = {}
    for f in riot.glob("accounts_*.json"):
        for acc in json.loads(f.read_text(encoding="utf-8")).values():
            if acc.get("puuid"):
                owner[acc["puuid"]] = player_key(acc["player"])
    out: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    seen: set[str] = set()
    for f in sorted(riot.glob("matches_*.jsonl.gz")):
        for m in read_jsonl(f):
            mid = m.get("id")
            if not mid or mid in seen:
                continue
            seen.add(mid)
            day = datetime.fromtimestamp((m.get("created") or 0) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
            for p in m.get("participants", []):
                who = owner.get(p.get("puuid"))
                role = POS.get(p.get("pos") or "")
                if who and role:
                    out[who].append((day, role, names.get((p.get("champion") or "").lower(), p.get("champion"))))
    return out


def pool(
    name: str,
    role: str,
    as_of: str,
    stage: dict[str, Any],
    soloq: dict[str, Any],
    grid_games: Iterable[tuple[str, str, str]] = (),
) -> list[list[Any]]:
    """[champion, stage games, solo-queue games] for one player in one role, most played first."""
    d = datetime.strptime(as_of, "%Y-%m-%d")
    lo = (d - timedelta(days=STAGE_DAYS)).strftime("%Y-%m-%d")
    lo_sq = (d - timedelta(days=SOLOQ_DAYS)).strftime("%Y-%m-%d")
    key = player_key(name)
    rows = stage.get(key, [])
    st = Counter(c for day, r, c, _w in rows if lo <= day < as_of and r == role)
    if not rows:  # no Leaguepedia history under this name: fall back on GRID games
        st = Counter(c for day, r, c in grid_games if lo <= day < as_of and r == role)
    if not st:  # new to the role: what the player has played anywhere
        st = Counter(c for day, _r, c, _w in rows if lo <= day < as_of)
    sq = Counter(c for day, r, c in soloq.get(key, []) if lo_sq <= day < as_of and r == role)
    champs = set(st) | {c for c, n in sq.items() if n >= SOLOQ_MIN}
    return sorted(([c, st.get(c, 0), sq.get(c, 0)] for c in champs), key=lambda e: (-e[1], -e[2], e[0]))


def proven(rows: list[list[Any]], stage: int = PROVEN) -> list[list[Any]]:
    """The champions a coach would count on: ``stage`` or more stage games in the year.

    A player with fewer than PROVEN_FLOOR such champions (a rookie, a role swap) keeps the whole pool.
    """
    kept = [row for row in rows if row[1] >= stage]
    return kept if len(kept) >= PROVEN_FLOOR else rows


def habits(games: list[dict[str, Any]], teams: Iterable[str]) -> dict[str, Any]:
    """Share of each team's games whose draft can execute each plan, Games 1-2 against Games 3-5."""
    plans, traits = load_plans(), load_traits()
    tally: dict[str, dict[str, Counter[str]]] = defaultdict(lambda: defaultdict(Counter))
    totals: dict[str, Counter[str]] = defaultdict(Counter)
    wanted = set(teams)
    for g in games:
        late = "late" if g["number"] >= 3 else "early"
        for team in g["teams"]:
            draft = {g["roles"][p]: g["champion_of"][p] for p in g["roles"] if g["team_of"].get(p) == team}
            if len(draft) != 5:
                continue
            ran = plans_of(draft, plans, traits)
            for who in ([team] if team in wanted else []) + ["league"]:
                totals[who][late] += 1
                for p in ran:
                    tally[who][late][p] += 1
    out: dict[str, Any] = {}
    for who, by in totals.items():
        out[who] = {
            phase: {"n": n, "share": {p["id"]: round(tally[who][phase][p["id"]] / n, 4) for p in plans}}
            for phase, n in by.items()
            if n
        }
    return out


def pools_block(
    before: list[dict[str, Any]],
    season: list[dict[str, Any]],
    rosters: dict[str, dict[str, str]],
    player_names: dict[str, str],
    as_of: str,
    teams: Iterable[str],
) -> dict[str, Any]:
    """The pack's ``plans`` block: pools for every scouted team's roster and plan habits."""
    stage, soloq = stage_games(), soloq_games()
    grid: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for g in before:
        for p, role in g["roles"].items():
            grid[player_key(player_names.get(p, p))].append((g["date"][:10], role, g["champion_of"][p]))
    pools: dict[str, Any] = {}
    for team in teams:
        roster = rosters.get(team) or {}
        out = {}
        for role, player in roster.items():
            name = player_names.get(player, player)
            out[role] = {
                "player": player,
                "name": name,
                "pool": pool(name, role, as_of, stage, soloq, grid.get(player_key(name), [])),
            }
        pools[team] = out
    return {
        "source": {
            "stage": f"Leaguepedia scoreboards (CC BY-SA 3.0), all leagues, {STAGE_DAYS} days before {as_of}",
            "soloq": f"Riot Games API ranked solo queue, pros' listed accounts, {SOLOQ_DAYS} days before {as_of}, {SOLOQ_MIN}+ games in the role",
        },
        "pools": pools,
        "habits": habits(season, teams),
    }
