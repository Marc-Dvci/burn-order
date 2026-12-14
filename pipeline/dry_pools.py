"""Whose pool runs dry in a Fearless series, and whether it costs games. Written to docs/dry-pools.json.

A champion is proven for a player with two or more stage games on it, in the role, in the 365 days before the series. Only
established players are read: 15 or more stage games in the role and five or more proven champions before the series. A
series counts as Fearless when it is complete, has the same two teams throughout and no champion is picked twice.

1. Prevalence: the share of team-games whose thinnest player has three or fewer proven champions left when the draft starts
   (three is one ban phase), by game number.
2. Use: how many of those champions the other team bans, how often it bans them all, and, where the order of the draft is
   on record, how often one of them was still open when that player's turn to pick came.
3. Outcome: for those team-games in Games 2 to 5, a logistic regression of the other team's win on the Elo difference, the
   side, and whether the thin player ended up on a champion that is not proven. 95% interval by resampling series. The test,
   its sample and its controls were written down before it was first run.

4. Format: how many complete multi-game series follow hard Fearless (no champion twice in the series), per-team
   Fearless (no team repeats its own champion) or neither.

``--openings`` writes every team-game of 1 whose thinnest player is that thin, with the champions left and what the other
team did about them, to tests/fixtures/openings.json: the browser finds the same ones (``src/core/openings.ts``).
``--sensitivity`` runs 1 to 3 again under seven definitions of proven and established and writes
docs/dry-pools-sensitivity.json.

Source: Leaguepedia scoreboards (CC BY-SA 3.0), every league, read from ``.cache/bulk/leaguepedia``. Usage:
    python -m pipeline.dry_pools [--sensitivity | --openings]
"""

from __future__ import annotations

import json
import math
import random
import sys
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from pipeline.drafts import DraftGame
from pipeline.drafts import load as load_drafts
from pipeline.library import read_rows
from pipeline.pools import LP_ROLE, PROVEN, STAGE_DAYS, player_key

ROOT = Path(__file__).resolve().parents[1]
BULK = ROOT / ".cache" / "bulk" / "leaguepedia"
OUT = ROOT / "docs" / "dry-pools.json"
SENSITIVITY = ROOT / "docs" / "dry-pools-sensitivity.json"
OPENINGS = ROOT / "tests" / "fixtures" / "openings.json"
SINCE = "2025-07-01"
BAN_PHASE = 3
ESTABLISHED_GAMES = 15
ESTABLISHED_PROVEN = 5
ELO_K = 24.0
MAJOR = ("LCK/", "LPL/", "LEC/", "LCS/", "LTA", "World Championship", "Mid-Season", "First Stand")

Stage = Mapping[str, Sequence[tuple[str, str, str]]]


@dataclass
class Side:
    blue: bool
    won: bool
    players: dict[str, tuple[str, str]] = field(default_factory=dict)  # role -> (player, champion)
    bans: list[str] = field(default_factory=list)


@dataclass
class Game:
    id: str
    match: str
    number: int
    when: str
    page: str
    sides: dict[str, Side] = field(default_factory=dict)


def game_number(game_id: str) -> int:
    tail = game_id.rsplit("_", 1)[-1]
    return int(tail) if tail.isdigit() else 0


def read_games(players: Iterable[dict[str, Any]], scoreboards: Iterable[dict[str, Any]]) -> dict[str, Game]:
    """Games with both line-ups and both teams' bans, from the two Leaguepedia tables."""
    games: dict[str, Game] = {}
    for r in players:
        role = LP_ROLE.get(r.get("Role") or "")
        if not (role and r.get("Champion") and r.get("Link")):
            continue
        g = games.setdefault(
            r["GameId"],
            Game(r["GameId"], r["MatchId"], game_number(r["GameId"]), r["DateTime UTC"], r.get("OverviewPage") or ""),
        )
        side = g.sides.setdefault(r["Team"], Side(blue=r.get("Side") == "1", won=r.get("PlayerWin") == "Yes"))
        side.players[role] = (player_key(r["Link"]), r["Champion"])
    for r in scoreboards:
        found = games.get(r["GameId"])
        if not found:
            continue
        for n, blue in (("1", True), ("2", False)):
            # a team renamed during the season can carry another name on the scoreboard: the first one is the blue side
            team = found.sides.get(r.get(f"Team{n}") or "") or next((s for s in found.sides.values() if s.blue == blue), None)
            if team:
                team.bans = [b.strip() for b in (r.get(f"Team{n}Bans") or "").split(",") if b.strip() not in ("", "None")]
    return games


def stage_history(games: Iterable[Game]) -> dict[str, list[tuple[str, str, str]]]:
    """Each player's stage games: (day, role, champion)."""
    out: dict[str, list[tuple[str, str, str]]] = defaultdict(list)
    for g in games:
        for side in g.sides.values():
            for role, (player, champion) in side.players.items():
                out[player].append((g.when[:10], role, champion))
    return out


def elo_before(games: Iterable[Game]) -> dict[str, dict[str, float]]:
    """Both teams' Elo before each game, from every result so far."""
    rating: dict[str, float] = defaultdict(lambda: 1500.0)
    out: dict[str, dict[str, float]] = {}
    for g in sorted(games, key=lambda x: (x.when, x.number)):
        if len(g.sides) != 2:
            continue
        (a, sa), (b, sb) = g.sides.items()
        out[g.id] = {a: rating[a], b: rating[b]}
        if sa.won == sb.won:
            continue
        expected = 1 / (1 + 10 ** ((rating[b] - rating[a]) / 400))
        change = ELO_K * ((1.0 if sa.won else 0.0) - expected)
        rating[a] += change
        rating[b] -= change
    return out


def fearless_series(games: Iterable[Game], since: str = SINCE) -> list[list[Game]]:
    """Complete multi-game series since a date in which no champion is picked twice."""
    by_match: dict[str, list[Game]] = defaultdict(list)
    for g in games:
        if len(g.sides) == 2 and all(len(s.players) == 5 for s in g.sides.values()):
            by_match[g.match].append(g)
    out = []
    for series in by_match.values():
        series.sort(key=lambda game: game.number)
        picks = [c for game in series for s in game.sides.values() for _, c in s.players.values()]
        if (
            series[0].when[:10] >= since
            and len(series) >= 2
            and [game.number for game in series] == list(range(1, len(series) + 1))
            and len({frozenset(game.sides) for game in series}) == 1
            and len(picks) == len(set(picks))
        ):
            out.append(series)
    return sorted(out, key=lambda s: (s[0].when, s[0].id))


@dataclass(frozen=True)
class Rule:
    """What makes a champion proven and a player established."""

    proven: int = PROVEN
    games: int = ESTABLISHED_GAMES
    champions: int = ESTABLISHED_PROVEN


STUDY_RULE = Rule()


def proven_before(stage: Stage, player: str, role: str, day: str, rule: Rule = STUDY_RULE) -> set[str] | None:
    """The player's proven champions before a day, or None when the player is not established in the role."""
    low = (date.fromisoformat(day) - timedelta(days=STAGE_DAYS)).isoformat()
    counts = Counter(c for d, r, c in stage.get(player, ()) if low <= d < day and r == role)
    proven = {c for c, n in counts.items() if n >= rule.proven}
    return proven if sum(counts.values()) >= rule.games and len(proven) >= rule.champions else None


@dataclass(frozen=True)
class Thin:
    """One team-game: its thinnest established player when the draft starts."""

    match: str
    number: int
    major: bool
    role: str
    left: int
    banned: int
    off: bool
    other_won: bool
    elo: float
    other_blue: bool
    team: str = ""
    player: str = ""
    champions: tuple[str, ...] = ()
    """The proven champions the player has left."""
    taken: tuple[str, ...] = ()
    """The ones of those the other team banned."""
    open: tuple[str, ...] | None = None
    """The ones still open when the player's own pick was made; None when the order of the draft is not on record."""
    picked: str = ""


Order = Mapping[tuple[str, int], Sequence[tuple[str, str, str | None]]]
"""(match, game) -> the draft in the order it was made: (kind, team, champion)."""


def draft_orders(games: Iterable[DraftGame]) -> dict[tuple[str, int], list[tuple[str, str, str | None]]]:
    return {(g.match, g.number): [(kind, side.team, c) for kind, side, c in g.actions()] for g in games if g.ordered}


def open_at_pick(left: set[str], team: str, picked: str, draft: Iterable[tuple[str, str, str | None]]) -> tuple[str, ...]:
    """The champions left to a player that nobody had banned or picked when the player's own pick was made."""
    gone: set[str | None] = set()
    for kind, side, champion in draft:
        if kind == "pick" and side == team and champion == picked:
            break
        gone.add(champion)
    return tuple(sorted(left - gone))


def thinnest(
    series: Iterable[list[Game]],
    stage: Stage,
    elo: Mapping[str, Mapping[str, float]],
    rule: Rule = STUDY_RULE,
    orders: Order | None = None,
) -> list[Thin]:
    """The thinnest player of every team-game with at least four established players."""
    drafts = orders or {}
    out = []
    for games in series:
        day = games[0].when[:10]
        known: dict[tuple[str, str], set[str] | None] = {}
        burned: set[str] = set()
        for g in games:
            for team, side in g.sides.items():
                other = next(t for t in g.sides if t != team)
                left: dict[str, set[str]] = {}
                for role, (player, _) in side.players.items():
                    if (player, role) not in known:
                        known[(player, role)] = proven_before(stage, player, role, day, rule)
                    proven = known[(player, role)]
                    if proven is not None:
                        left[role] = proven - burned
                if len(left) < 4:
                    continue
                role = min(left, key=lambda r: (len(left[r]), r))
                draft = drafts.get((g.match, g.number))
                out.append(
                    Thin(
                        match=g.match,
                        number=g.number,
                        major=any(page in g.page for page in MAJOR),
                        role=role,
                        left=len(left[role]),
                        banned=len(left[role] & set(g.sides[other].bans)),
                        off=side.players[role][1] not in left[role],
                        other_won=g.sides[other].won,
                        elo=(elo[g.id][other] - elo[g.id][team]) / 100,
                        other_blue=g.sides[other].blue,
                        team=team,
                        player=side.players[role][0],
                        champions=tuple(sorted(left[role])),
                        taken=tuple(sorted(left[role] & set(g.sides[other].bans))),
                        picked=side.players[role][1],
                        open=None if draft is None else open_at_pick(left[role], team, side.players[role][1], draft),
                    )
                )
            burned |= {c for s in g.sides.values() for _, c in s.players.values()}
    return out


def logistic(x: NDArray[np.float64], y: NDArray[np.float64]) -> NDArray[np.float64]:
    """Maximum-likelihood weights by Newton's method."""
    w = np.zeros(x.shape[1])
    for _ in range(40):
        p = 1 / (1 + np.exp(-x @ w))
        step = np.linalg.solve((x * (p * (1 - p))[:, None]).T @ x + 1e-6 * np.eye(len(w)), x.T @ (y - p))
        w += step
        if float(np.abs(step).max()) < 1e-9:
            break
    return w


def points(log_odds: float) -> float:
    """A log-odds effect as percentage points of win rate in an even game."""
    return round(100 / (1 + math.exp(-log_odds)) - 50, 1)


def outcome(rows: Sequence[Thin], draws: int = 1000, seed: int = 3) -> dict[str, Any]:
    """What it is worth to the other team when the thin player ends up off his proven champions."""
    x = np.array([[1.0, r.elo, 1.0 if r.other_blue else -1.0, float(r.off)] for r in rows])
    y = np.array([float(r.other_won) for r in rows])
    effect = float(logistic(x, y)[3])
    index: dict[str, list[int]] = defaultdict(list)
    for i, r in enumerate(rows):
        index[r.match].append(i)
    keys = sorted(index)
    rng = random.Random(seed)
    boot = []
    for _ in range(draws):
        pick = [i for k in rng.choices(keys, k=len(keys)) for i in index[k]]
        boot.append(float(logistic(x[pick], y[pick])[3]))
    boot.sort()
    low, high = boot[int(0.025 * draws)], boot[int(0.975 * draws) - 1]
    return {
        "teamGames": len(rows),
        "series": len(keys),
        "offProven": round(float(np.mean(x[:, 3])), 3),
        "logOdds": round(effect, 3),
        "interval": [round(low, 3), round(high, 3)],
        "points": points(effect),
        "pointsInterval": [points(low), points(high)],
    }


def late_use(rows: Sequence[Thin]) -> dict[str, Any]:
    """For thin players in Games 3 to 5: what is left to them, and how much of it the other team bans."""
    late = [r for r in rows if r.left <= BAN_PHASE and r.number >= 3]
    n = len(late)
    known = [r for r in late if r.open is not None]
    return {
        "teamGames": n,
        "provenLeft": round(sum(r.left for r in late) / n, 2) if n else None,
        "banned": round(sum(r.banned for r in late) / n, 2) if n else None,
        "allBanned": round(sum(r.banned >= r.left for r in late) / n, 3) if n else None,
        "orderKnown": len(known),
        "openAtPick": round(sum(bool(r.open) for r in known) / len(known), 3) if known else None,
    }


def report(rows: Sequence[Thin], fearless: int | None = None) -> dict[str, Any]:
    def share(chosen: Sequence[Thin]) -> dict[str, Any]:
        few = [r for r in chosen if r.left <= BAN_PHASE]
        return {"teamGames": len(chosen), "thin": len(few), "share": round(len(few) / len(chosen), 3) if chosen else None}

    numbers = sorted({r.number for r in rows})
    thin = [r for r in rows if r.left <= BAN_PHASE]
    return {
        "since": SINCE,
        "proven": f"{PROVEN} or more stage games in the role in the {STAGE_DAYS} days before the series",
        "established": f"{ESTABLISHED_GAMES} or more stage games and {ESTABLISHED_PROVEN} or more proven champions",
        "fearlessSeries": fearless,
        "series": len({r.match for r in rows}),
        "byGame": {str(n): share([r for r in rows if r.number == n]) for n in numbers},
        "byGameMajorLeagues": {str(n): share([r for r in rows if r.number == n and r.major]) for n in numbers},
        "thinnestRole": dict(Counter(r.role for r in thin).most_common()),
        "games3to5": late_use(rows),
        "games3to5MajorLeagues": late_use([r for r in rows if r.major]),
        "offProvenPicks": outcome([r for r in thin if r.number >= 2]),
    }


def formats(games: Iterable[Game], since: str = SINCE) -> dict[str, Any]:
    """Complete multi-game series since a date by Fearless format, in every league and in the major leagues."""
    by_match: dict[str, list[Game]] = defaultdict(list)
    for g in games:
        if len(g.sides) == 2 and all(len(s.players) == 5 for s in g.sides.values()):
            by_match[g.match].append(g)
    tally: dict[str, Counter[str]] = {"all": Counter(), "major": Counter()}
    for series in by_match.values():
        series.sort(key=lambda game: game.number)
        if series[0].when[:10] < since or len(series) < 2:
            continue
        own: dict[str, list[str]] = defaultdict(list)
        for g in series:
            for team, s in g.sides.items():
                own[team] += [c for _, c in s.players.values()]
        picks = [c for cs in own.values() for c in cs]
        kind = (
            "hard"
            if len(picks) == len(set(picks))
            else "perTeam"
            if all(len(cs) == len(set(cs)) for cs in own.values())
            else "none"
        )
        tally["all"][kind] += 1
        if any(page in series[0].page for page in MAJOR):
            tally["major"][kind] += 1
    return {
        scope: {
            "series": sum(c.values()),
            **{k: c[k] for k in ("hard", "perTeam", "none")},
            "hardShare": round(c["hard"] / sum(c.values()), 3),
        }
        for scope, c in tally.items()
        if c
    }


RULES = [STUDY_RULE, Rule(proven=1), Rule(proven=3), Rule(games=10), Rule(games=25), Rule(champions=4), Rule(champions=6)]


def sensitivity(
    series: Sequence[list[Game]], stage: Stage, elo: Mapping[str, Mapping[str, float]], orders: Order | None = None
) -> list[dict[str, Any]]:
    """The study's three answers under each definition in RULES."""
    out = []
    for rule in RULES:
        r = report(thinnest(series, stage, elo, rule, orders))
        out.append(
            {
                "proven": rule.proven,
                "establishedGames": rule.games,
                "establishedChampions": rule.champions,
                "series": r["series"],
                "thinShare": {n: r["byGame"][n]["share"] for n in ("3", "4", "5") if n in r["byGame"]},
                "thinShareGame5MajorLeagues": r["byGameMajorLeagues"].get("5", {}).get("share"),
                "games3to5": r["games3to5"],
                "offProvenPicks": r["offProvenPicks"],
            }
        )
    return out


def opening(r: Thin) -> list[Any]:
    """[match, game, team, role, player, champions left, the ones the other team banned, the ones still open at the player's
    pick (null without the order of the draft), what the player picked, whether the other team won]"""
    still = None if r.open is None else list(r.open)
    return [r.match, r.number, r.team, r.role, r.player, list(r.champions), list(r.taken), still, r.picked, r.other_won]


def main(argv: Sequence[str] = ()) -> None:
    games = read_games(read_rows(BULK / "ScoreboardPlayers.jsonl"), read_rows(BULK / "ScoreboardGames.jsonl"))
    series = fearless_series(games.values())
    stage, elo = stage_history(games.values()), elo_before(games.values())
    orders = draft_orders(load_drafts(BULK))
    if "--sensitivity" in argv:
        table = {
            "source": "Leaguepedia scoreboards (CC BY-SA 3.0), every league",
            "since": SINCE,
            "rules": sensitivity(series, stage, elo, orders),
        }
        SENSITIVITY.write_text(json.dumps(table, indent=1) + "\n", encoding="utf-8")
        print(json.dumps(table, indent=1))
        return
    rows = thinnest(series, stage, elo, orders=orders)
    if "--openings" in argv:
        found = [opening(r) for r in rows if r.left <= BAN_PHASE]
        OPENINGS.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in found) + "\n]\n", encoding="utf-8")
        print(f"{len(found)} openings in {len({r.match for r in rows if r.left <= BAN_PHASE})} series")
        return
    result = {
        "source": "Leaguepedia scoreboards (CC BY-SA 3.0), every league",
        **report(rows, len(series)),
        "formats": formats(games.values()),
    }
    OUT.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main(sys.argv[1:])
