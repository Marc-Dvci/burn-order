"""Does the board read real drafts? Written to docs/board-check.json.

For every team-game of every Fearless series on Leaguepedia since July 2025, in every league, the board is set up as the
app sets it up when the draft starts: each player's proven champions (two or more stage games in the role in the 365 days
before the series, the whole pool for a player with fewer than three), less every champion earlier games burned. Then:

1. Depth and play: each plan's bans to close, and whether the team's real draft ran the plan.
2. Closing: whether the plan still had a proven draft once the other team's bans and picks of that game were taken out,
   for plans one to five bans deep when the draft started, and whether the team ran it anyway.

95% intervals by resampling series. Source: Leaguepedia scoreboards (CC BY-SA 3.0), read from ``.cache/bulk/leaguepedia``.
Usage:
    python -m pipeline.board_check
"""

from __future__ import annotations

import json
import random
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from pipeline.dry_pools import BULK, SINCE, Game, Stage, fearless_series, read_games, stage_history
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


def pool_before(stage: Stage, player: str, role: str, day: str) -> list[list[Any]]:
    """[champion, stage games, 0] in the role over the year before a day, most played first; every role for a player new to it."""
    low = (date.fromisoformat(day) - timedelta(days=STAGE_DAYS)).isoformat()
    rows = stage.get(player, ())
    counts = Counter(c for d, r, c in rows if low <= d < day and r == role) or Counter(c for d, _r, c in rows if low <= d < day)
    return [[c, n, 0] for c, n in sorted(counts.items(), key=lambda e: (-e[1], e[0]))]


def cells_of(
    series: Iterable[Sequence[Game]], stage: Stage, plans: Sequence[Mapping[str, Any]], traits: Mapping[str, Any]
) -> list[Cell]:
    """Every plan of every team-game where all five players have a pool."""
    out: list[Cell] = []
    for games in series:
        day = games[0].when[:10]
        burned: set[str] = set()
        pools: dict[tuple[str, str], list[str]] = {}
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
                    out.append(Cell(g.match, g.number, str(plan["id"]), depth, still, str(plan["id"]) in ran))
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
    cells = cells_of(series, stage_history(games.values()), load_plans(), load_traits())
    result = {"source": "Leaguepedia scoreboards (CC BY-SA 3.0), every league", **report(cells, len(series))}
    OUT.write_text(json.dumps(result, indent=1) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=1))


if __name__ == "__main__":
    main()
