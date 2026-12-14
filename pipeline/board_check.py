"""Does the board read real drafts? Written to docs/board-check.json.

For every team-game of every Fearless series on Leaguepedia since July 2025, in every league, the board is set up as the
app sets it up when the draft starts: each player's proven champions (two or more stage games in the role in the 365 days
before the series, the whole pool for a player with fewer than three), less every champion earlier games burned. Then:

1. Depth and play: each plan's bans to close, and whether the team's real draft ran the plan.
2. Closing: whether the plan still had a proven draft once the other team's bans and picks of that game were taken out,
   for plans one to five bans deep when the draft started, and whether the team ran it anyway.
3. Beyond habit: whether the depth still says who runs the plan once the team's own habit over the year before the series is
   known, in a model fitted before July 2026 and scored on the series from then on.

95% intervals by resampling series. Source: Leaguepedia scoreboards (CC BY-SA 3.0), read from ``.cache/bulk/leaguepedia``.
Usage:
    python -m pipeline.board_check
"""

from __future__ import annotations

import json
import math
import random
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

from pipeline.dry_pools import BULK, SINCE, Game, Stage, fearless_series, logistic, read_games, stage_history
from pipeline.library import read_rows
from pipeline.plans import ROLES, analyse, bans_to_close, load_plans, load_traits, plans_of
from pipeline.pools import PROVEN, STAGE_DAYS, proven

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "board-check.json"
OPEN = 6  # more than five bans: one game's bans cannot close the plan


@dataclass(frozen=True)
class Cell:
    """One plan of one team in one game."""

    match: str
    number: int
    plan: str
    depth: int
    still_open: bool
    ran: bool
    day: str = ""
    habit: float = 0.0
    """How often the team's drafts ran the plan over the year before the series, shrunk to every team's rate."""


def pool_before(stage: Stage, player: str, role: str, day: str) -> list[list[Any]]:
    """[champion, stage games, 0] in the role over the year before a day, most played first; every role for a player new to it."""
    low = (date.fromisoformat(day) - timedelta(days=STAGE_DAYS)).isoformat()
    rows = stage.get(player, ())
    counts = Counter(c for d, r, c in rows if low <= d < day and r == role) or Counter(c for d, _r, c in rows if low <= d < day)
    return [[c, n, 0] for c, n in sorted(counts.items(), key=lambda e: (-e[1], e[0]))]


HABIT_PRIOR = 5.0
"""Drafts' worth of every team's rate behind a team's own."""
SPLIT = "2026-07-01"


class Habits:
    """How often each team's drafts ran each plan, over the year before any day."""

    def __init__(self, games: Iterable[Game], plans: Sequence[Mapping[str, Any]], traits: Mapping[str, Any]) -> None:
        self.drafts: dict[str, list[tuple[str, set[str]]]] = defaultdict(list)
        self.every: list[tuple[str, set[str]]] = []
        for g in sorted(games, key=lambda x: x.when):
            for team, side in g.sides.items():
                if len(side.players) == len(ROLES):
                    ran = set(plans_of({r: c for r, (_, c) in side.players.items()}, plans, traits))
                    self.drafts[team].append((g.when[:10], ran))
                    self.every.append((g.when[:10], ran))
        self.known: dict[tuple[str, str], dict[str, float]] = {}

    def rates(self, day: str, plans: Sequence[Mapping[str, Any]]) -> dict[str, float]:
        """Every team's rate of each plan over the year before a month starts."""
        month = day[:8] + "01"
        if (month, "") not in self.known:
            low = (date.fromisoformat(month) - timedelta(days=STAGE_DAYS)).isoformat()
            rows = [ran for d, ran in self.every if low <= d < month]
            self.known[(month, "")] = {str(p["id"]): (sum(str(p["id"]) in r for r in rows) + 1) / (len(rows) + 4) for p in plans}
        return self.known[(month, "")]

    def of(self, team: str, day: str, plans: Sequence[Mapping[str, Any]]) -> dict[str, float]:
        low = (date.fromisoformat(day) - timedelta(days=STAGE_DAYS)).isoformat()
        rows = [ran for d, ran in self.drafts[team] if low <= d < day]
        every = self.rates(day, plans)
        return {p: (sum(p in r for r in rows) + HABIT_PRIOR * q) / (len(rows) + HABIT_PRIOR) for p, q in every.items()}


def cells_of(
    series: Iterable[Sequence[Game]],
    stage: Stage,
    plans: Sequence[Mapping[str, Any]],
    traits: Mapping[str, Any],
    habits: Habits | None = None,
) -> list[Cell]:
    """Every plan of every team-game where all five players have a pool."""
    out: list[Cell] = []
    for games in series:
        day = games[0].when[:10]
        burned: set[str] = set()
        pools: dict[tuple[str, str], list[str]] = {}
        usual = {t: habits.of(t, day, plans) if habits else {} for t in games[0].sides}
        for g in games:
            for team, side in g.sides.items():
                other = g.sides[next(t for t in g.sides if t != team)]
                candidates: dict[str, list[str]] = {}
                for role, (player, _) in side.players.items():
                    if (player, role) not in pools:
                        pools[(player, role)] = [str(c) for c, _n, _q in proven(pool_before(stage, player, role, day), PROVEN)]
                    candidates[role] = [c for c in pools[(player, role)] if c not in burned]
                if not all(candidates.get(r) for r in ROLES):
                    continue
                ran = set(plans_of({r: c for r, (_, c) in side.players.items()}, plans, traits))
                gone = set(other.bans) | {c for _, c in other.players.values()}
                after = {r: [c for c in candidates[r] if c not in gone] for r in ROLES}
                for plan in plans:
                    k = bans_to_close(plan, candidates, traits)[0] if analyse(plan, candidates, traits).open else 0
                    depth = OPEN if k is None else k
                    still = depth > 0 and all(after[r] for r in ROLES) and analyse(plan, after, traits).open
                    name = str(plan["id"])
                    out.append(Cell(g.match, g.number, name, depth, still, name in ran, day, usual[team].get(name, 0.0)))
            burned |= {c for s in g.sides.values() for _, c in s.players.values()}
    return out


def rate(cells: Sequence[Cell]) -> float | None:
    return round(sum(c.ran for c in cells) / len(cells), 3) if cells else None


def by_series(cells: Sequence[Cell]) -> dict[str, list[Cell]]:
    out: dict[str, list[Cell]] = defaultdict(list)
    for c in cells:
        out[c.match].append(c)
    return out


def interval(cells: Sequence[Cell], stat: Any, draws: int = 1000, seed: int = 3) -> list[float]:
    """95% interval of a statistic of the cells, resampling whole series."""
    groups = by_series(cells)
    keys = sorted(groups)
    rng = random.Random(seed)
    values = []
    for _ in range(draws):
        sample = [c for k in rng.choices(keys, k=len(keys)) for c in groups[k]]
        v = stat(sample)
        if v is not None:
            values.append(float(v))
    values.sort()
    return [round(values[int(0.025 * len(values))], 3), round(values[int(0.975 * len(values)) - 1], 3)]


def ratio(cells: Sequence[Cell]) -> float | None:
    """How many times as often teams ran a plan more than five bans deep as one with no proven draft left."""
    deep, closed = rate([c for c in cells if c.depth == OPEN]), rate([c for c in cells if c.depth == 0])
    return round(deep / closed, 2) if deep is not None and closed else None


def closing_gap(cells: Sequence[Cell]) -> float | None:
    """Run rate of plans the other team's bans and picks left open, less that of plans they closed (one to five bans deep)."""
    reach = [c for c in cells if 1 <= c.depth <= 5]
    kept, shut = rate([c for c in reach if c.still_open]), rate([c for c in reach if not c.still_open])
    return round(kept - shut, 3) if kept is not None and shut is not None else None


def beyond_habit(cells: Sequence[Cell], draws: int = 200, seed: int = 3) -> dict[str, Any]:
    """Whether the board says more than the team's own habit: a logistic model of "ran the plan" on the plan, the log-odds
    of the team's habit and the phase of the series, without and with the depth, fitted before SPLIT and scored after it."""
    plans = sorted({c.plan for c in cells})
    at = {p: i for i, p in enumerate(plans)}

    def table(rows: Sequence[Cell], depth: bool) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
        x = np.zeros((len(rows), len(plans) + 2 + 2 * depth))
        for i, c in enumerate(rows):
            x[i, at[c.plan]] = 1.0
            x[i, len(plans)] = math.log(c.habit / (1 - c.habit))
            x[i, len(plans) + 1] = float(c.number >= 3)
            if depth:
                x[i, len(plans) + 2] = c.depth
                x[i, len(plans) + 3] = float(c.depth == 0)
        return x, np.array([float(c.ran) for c in rows])

    def loss(x: NDArray[np.float64], y: NDArray[np.float64], w: NDArray[np.float64]) -> NDArray[np.float64]:
        p = 1 / (1 + np.exp(-x @ w))
        return np.asarray(-(y * np.log(p) + (1 - y) * np.log(1 - p)))

    early, late = [c for c in cells if c.day < SPLIT], [c for c in cells if c.day >= SPLIT]
    fitted = {k: logistic(*table(early, k)) for k in (False, True)}
    scored = {k: loss(*table(late, k), fitted[k]) for k in (False, True)}
    gain = scored[False] - scored[True]
    groups: dict[str, list[int]] = defaultdict(list)
    for i, c in enumerate(late):
        groups[c.match].append(i)
    sums = np.array([[gain[rows].sum(), len(rows)] for rows in groups.values()])
    rng = np.random.default_rng(seed)
    means = [float(np.divide(*sums[rng.integers(0, len(sums), len(sums))].sum(axis=0))) for _ in range(5 * draws)]
    # the odds of running a plan six bans deep against one ban deep, at the same habit
    per_ban = float(fitted[True][len(plans) + 2])
    keyed = by_series(early)
    names = sorted(keyed)
    slopes = []
    for _ in range(draws):
        sample = [c for i in rng.integers(0, len(names), len(names)) for c in keyed[names[i]]]
        slopes.append(float(logistic(*table(sample, True))[len(plans) + 2]))
    return {
        "fitBefore": SPLIT,
        "fitTeamGames": len(early) // len(plans),
        "testTeamGames": len(late) // len(plans),
        "logLossHabit": round(float(scored[False].mean()), 4),
        "logLossHabitAndDepth": round(float(scored[True].mean()), 4),
        "gain": round(float(gain.mean()), 4),
        "gainInterval": [round(float(np.quantile(means, q)), 4) for q in (0.025, 0.975)],
        "oddsPerBan": round(math.exp(per_ban), 3),
        "oddsPerBanInterval": [round(math.exp(float(np.quantile(slopes, q))), 3) for q in (0.025, 0.975)],
        "oddsSixAgainstOne": round(math.exp(5 * per_ban), 2),
    }


def report(cells: Sequence[Cell], series: int, draws: int = 1000) -> dict[str, Any]:
    depths = sorted({c.depth for c in cells})
    reach = [c for c in cells if 1 <= c.depth <= 5]
    shut = [c for c in reach if not c.still_open]
    kept = [c for c in reach if c.still_open]
    plans = sorted({c.plan for c in cells})
    bands = {"closed": (0, 0), "1-2": (1, 2), "3-4": (3, 4), "5+": (5, OPEN)}
    return {
        "since": SINCE,
        "fearlessSeries": series,
        "series": len(by_series(cells)),
        "teamGames": len(cells) // len(plans) if plans else 0,
        "cells": len(cells),
        "ranByDepth": {
            ("5+" if d == OPEN else str(d)): {
                "n": len([c for c in cells if c.depth == d]),
                "ran": rate([c for c in cells if c.depth == d]),
            }
            for d in depths
        },
        "deepOverClosed": {"ratio": ratio(cells), "interval": interval(cells, ratio, draws)},
        "closedByTheOtherTeam": {
            "n": len(shut),
            "ran": rate(shut),
            "keptOpen": len(kept),
            "ranWhenKeptOpen": rate(kept),
            "gap": closing_gap(cells),
            "gapInterval": interval(cells, closing_gap, draws),
        },
        "byPlan": {
            p: {band: rate([c for c in cells if c.plan == p and lo <= c.depth <= hi]) for band, (lo, hi) in bands.items()}
            for p in plans
        },
    }


def main() -> None:
    games = read_games(read_rows(BULK / "ScoreboardPlayers.jsonl"), read_rows(BULK / "ScoreboardGames.jsonl"))
    series = fearless_series(games.values())
    plans, traits = load_plans(), load_traits()
    cells = cells_of(series, stage_history(games.values()), plans, traits, Habits(games.values(), plans, traits))
    result = {
        "source": "Leaguepedia scoreboards (CC BY-SA 3.0), every league",
        **report(cells, len(series)),
        "beyondHabit": beyond_habit(cells),
    }
    OUT.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
