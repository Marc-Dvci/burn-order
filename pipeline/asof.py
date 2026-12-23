"""The draft forecast for any team in any league, as of any day.

The same conditional logit as ``pipeline/forecast.py`` (the features, their half-lives and their shrinkage are
unchanged), read from every draft on Leaguepedia instead of GRID's four leagues, and rebuilt for the day a series
starts: only games played before that day count. ``src/core/asof.ts`` builds the same memory in the browser from
``public/data/drafts.bin``; ``tests/fixtures/asof-parity.json`` holds the two to the same probabilities.

``python -m pipeline.asof`` fits the weights on series from July 2025 to June 2026 (a seeded sample of TRAIN_SERIES),
scores every decision of every series from July 2026 on, fits the strength model on the same split, and writes
``src/data/forecast.json`` (what the app uses), ``docs/forecast-check.json`` and the parity fixture.
"""

from __future__ import annotations

import json
import math
import random
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray
from scipy.optimize import minimize

from pipeline.drafts import DraftGame, load
from pipeline.dry_pools import MAJOR
from pipeline.forecast import BAN_FEATURES, HALF_LIFE, PICK_FEATURES, open_roles
from pipeline.library import ROLES
from pipeline.pools import player_key

ROOT = Path(__file__).resolve().parents[1]
WEIGHTS = ROOT / "src" / "data" / "forecast.json"
CHECK = ROOT / "docs" / "forecast-check.json"
PARITY = ROOT / "tests" / "fixtures" / "asof-parity.json"
TRAIN_FROM, TEST_FROM = "2025-07-01", "2026-07-01"
TRAIN_SERIES = 2600
KINDS = {"pick": 0, "ban": 1}
NAMES: Mapping[str, Sequence[str]] = {"pick": PICK_FEATURES, "ban": BAN_FEATURES}
ELO_K = 24.0
LEAGUE_K = 6.0
"""How far a game between teams of two leagues moves the leagues' own ratings."""

Vector = NDArray[np.float64]


def league_of(page: str) -> str:
    """The part of a tournament page before its season: 'LCS' for 'LCS/2026 Season/Spring Season'."""
    return page.split("/")[0]


def is_major(page: str) -> bool:
    return any(m in page for m in MAJOR)


@dataclass
class Strength:
    """Elo per team on top of a rating per home league, both moved by results only."""

    team: dict[str, float] = field(default_factory=lambda: defaultdict(float))
    league: dict[str, float] = field(default_factory=lambda: defaultdict(lambda: 1500.0))
    games: dict[str, Counter[str]] = field(default_factory=lambda: defaultdict(Counter))

    def home(self, team: str) -> str:
        """The league where the team has played most games so far, the name breaking ties."""
        played = dict(self.games[team]) if team in self.games else {}
        return min(played, key=lambda k: (-played[k], k), default="")

    def of(self, team: str) -> float:
        return self.league[self.home(team)] + self.team[team]

    def learn(self, g: DraftGame) -> None:
        blue, red, page = g.blue.team, g.red.team, league_of(g.page)
        homes = (self.home(blue) or page, self.home(red) or page)
        gap = (self.league[homes[1]] + self.team[red]) - (self.league[homes[0]] + self.team[blue])
        change = (1.0 if g.blue_won else 0.0) - 1 / (1 + 10 ** (gap / 400))
        self.team[blue] += ELO_K * change
        self.team[red] -= ELO_K * change
        if homes[0] != homes[1]:
            self.league[homes[0]] += LEAGUE_K * change
            self.league[homes[1]] -= LEAGUE_K * change
        for team in (blue, red):
            self.games[team][page] += 1


class Memory:
    """Recency-weighted counts over every game learned, read at any later day.

    Each count is kept as a sum of 2 ** (day / half-life), so reading it on a day takes one factor for all of them.
    """

    def __init__(self, champions: Sequence[str]) -> None:
        self.champions = list(champions)
        self.at = {c: i for i, c in enumerate(champions)}
        n = len(champions)
        self.games = 0.0
        self.league: Vector = np.zeros((6, n))  # pick, ban, pick1, pick2, ban1, ban2
        self.region: dict[str, tuple[list[float], Vector]] = {}
        self.team: dict[str, tuple[list[float], Vector]] = {}
        self.player: dict[str, Vector] = {}
        self.one: Vector = np.zeros(n)
        self.together: Vector = np.zeros((n, n))
        self.against: Vector = np.zeros((n, n))
        self.roles: Vector = np.zeros((n, 5))
        self.region_of: dict[str, str] = {}

    @staticmethod
    def weight(day: str, kind: str) -> float:
        return float(2.0 ** ((date.fromisoformat(day) - date(2025, 1, 1)).days / HALF_LIFE[kind]))

    def learn(self, g: DraftGame) -> None:
        """Add one game whose draft order is known."""
        wl, wt, wp = (self.weight(g.day, k) for k in ("league", "team", "player"))
        n = len(self.champions)
        region = league_of(g.page)
        self.games += wl
        held = self.region.setdefault(region, ([0.0], np.zeros((2, n))))
        held[0][0] += wl
        for side in g.sides:
            own = self.team.setdefault(side.team, ([0.0], np.zeros((2, n))))
            own[0][0] += wt
            self.region_of[side.team] = region
        for i, (kind, side, name) in enumerate(g.actions()):
            if name is None:
                continue
            c, q = self.at[name], KINDS[kind]
            held[1][q, c] += wl
            self.league[q, c] += wl
            self.league[2 + 2 * q + (0 if i < 12 else 1), c] += wl
            self.team[side.team][1][q, c] += wt
        for side, other in ((g.blue, g.red), (g.red, g.blue)):
            mine, theirs = [self.at[c] for c in side.champions], [self.at[c] for c in other.champions]
            for a in mine:
                self.one[a] += wt
                for b in mine:
                    if b != a:
                        self.together[a, b] += wt
                for b in theirs:
                    self.against[a, b] += wt
            for r, (link, c) in enumerate(zip(side.players, mine, strict=True)):
                self.player.setdefault(player_key(link), np.zeros(n))[c] += wp
                self.roles[c, r] += 1


def lift(pairs: Vector, one: Vector, games2: float, others: Sequence[int]) -> Vector:
    """Strongest log lift of each champion with any of `others`."""
    if not others:
        return np.zeros(len(one))
    expected = (one[:, None] + 0.5) * (one[list(others)][None, :] + 0.5) / games2
    best = np.log((pairs[:, list(others)] + 0.5) / (expected + 0.5)).max(axis=1)
    return np.asarray(np.maximum(0.0, best), dtype=np.float64)


@dataclass
class Row:
    """One draft decision: the features of every legal champion, and which one was chosen."""

    kind: str
    number: int
    major: bool
    match: str
    x: NDArray[Any]
    legal: NDArray[np.int64]
    chosen: int


class AsOf:
    """The memory read on one day, for the two teams of one series."""

    def __init__(self, memory: Memory, day: str, players_of: Mapping[str, Sequence[str]]) -> None:
        self.m = memory
        kl, kt, kp = (1 / Memory.weight(day, k) for k in ("league", "team", "player"))
        self.games = max(memory.games * kl, 1.0)
        self.one, self.together, self.against = memory.one * kt, memory.together * kt, memory.against * kt
        seen = memory.roles.sum(axis=1, keepdims=True)
        self.share: Vector = np.where(seen > 0, memory.roles / np.maximum(seen, 1), 0.0)
        self.priors: dict[str, dict[str, float]] = {}
        for i, name in enumerate(memory.champions):
            if seen[i, 0] > 0:
                played: dict[str, float] = {}
                for r, role in enumerate(ROLES):
                    if self.share[i, r] > 0:
                        played[role] = float(self.share[i, r])
                self.priors[name] = played
        self.flex = ((self.share >= 0.15).sum(axis=1) > 1).astype(float)
        self.base: dict[tuple[str, int, int], Vector] = {}
        self.pools: dict[str, Vector] = {}
        league = memory.league * kl
        for team, players in players_of.items():
            region = memory.region.get(memory.region_of.get(team, ""))
            own = memory.team.get(team)
            for q in (0, 1):
                for phase in (0, 1):
                    meta = (league[q] + 0.2) / self.games
                    phased = (league[2 + 2 * q + phase] + 0.1) / self.games
                    regional = ((region[1][q] * kl if region else 0) + 8 * meta) / ((region[0][0] * kl if region else 0) + 8)
                    habit = ((own[1][q] * kt if own else 0) + 4 * regional) / (max(own[0][0] * kt if own else 0, 1.0) + 4)
                    self.base[team, q, phase] = np.stack(
                        [np.log(meta), np.log(phased / meta), np.log(regional / meta), np.log(habit / regional)]
                    )
            pool = np.zeros((5, len(memory.champions)))
            for r, link in enumerate(players):
                counts = memory.player.get(player_key(link))
                if counts is not None:
                    pool[r] = counts * kp * self.share[:, r]
            self.pools[team] = pool

    def decisions(self, games: Sequence[DraftGame], precision: type[np.floating[Any]] = np.float32) -> Iterator[Row]:
        """Every decision of a series, each from what was known at its slot."""
        burned: set[int] = set()
        series_bans: dict[str, Counter[int]] = defaultdict(Counter)
        n = len(self.m.champions)
        for g in games:
            if not g.ordered:
                return
            gone, late = set(burned), 1.0 if g.number >= 3 else 0.0
            picks: dict[str, list[str]] = {s.team: [] for s in g.sides}
            for i, (kind, side, name) in enumerate(g.actions()):
                if name is None:
                    continue
                q, c = KINDS[kind], self.m.at[name]
                other = g.red if side is g.blue else g.blue
                if c not in gone:
                    legal = np.array([k for k in range(n) if k not in gone])
                    x = self.features(q, i, side.team, other.team, picks, series_bans[side.team], late)
                    yield Row(
                        kind,
                        g.number,
                        is_major(g.page),
                        g.match,
                        x[legal].astype(precision),
                        legal,
                        int(np.searchsorted(legal, c)),
                    )
                gone.add(c)
                if kind == "pick":
                    picks[side.team].append(name)
                else:
                    series_bans[side.team][c] += 1
            burned |= {self.m.at[played] for s in g.sides for played in s.champions}

    def features(
        self, q: int, index: int, team: str, enemy: str, picks: Mapping[str, Sequence[str]], bans: Mapping[int, int], late: float
    ) -> Vector:
        near, far = (team, enemy) if q == 0 else (enemy, team)
        open_now = np.array(open_roles(picks[near], self.priors))
        pool = np.log1p((self.pools[near] * open_now[:, None]).max(axis=0))
        role_fit = np.log(0.05 + self.share @ open_now)
        own = np.zeros(len(self.m.champions))
        for c, times in bans.items():
            own[c] = times
        mine, theirs = ([self.m.at[c] for c in picks[t]] for t in (near, far))
        games2 = max(self.games * 2, 1.0)
        return np.column_stack(
            [
                self.base[team, q, 0 if index < 12 else 1].T,
                pool,
                role_fit,
                self.flex if q == 0 else own,
                late * pool,
                lift(self.together, self.one, games2, mine),
                lift(self.against, self.one, games2, theirs),
            ]
        )


def by_series(games: Iterable[DraftGame]) -> list[list[DraftGame]]:
    """Games grouped by match, in order of their first game."""
    out: dict[str, list[DraftGame]] = defaultdict(list)
    for g in games:
        out[g.match].append(g)
    series = [sorted(s, key=lambda game: game.number) for s in out.values()]
    return sorted(series, key=lambda s: (s[0].when, s[0].match))


def is_fearless(series: Sequence[DraftGame]) -> bool:
    """A complete multi-game series between two teams in which no champion is picked twice."""
    picks = [c for g in series for s in g.sides for c in s.champions]
    return (
        len(series) >= 2
        and [g.number for g in series] == list(range(1, len(series) + 1))
        and len({frozenset(s.team for s in g.sides) for g in series}) == 1
        and len(picks) == len(set(picks))
    )


def lineups(g: DraftGame) -> dict[str, Sequence[str]]:
    out: dict[str, Sequence[str]] = {}
    for s in g.sides:
        out[s.team] = s.players
    return out


def walk(games: Sequence[DraftGame], champions: Sequence[str]) -> Iterator[tuple[list[DraftGame], Memory, Strength]]:
    """Each Fearless series with a memory and a strength table that hold every game before its first day, and no other."""
    memory, strength = Memory(champions), Strength()
    ordered = sorted(games, key=lambda g: (g.day, g.when, g.match, g.number))
    learned = 0
    for series in by_series(games):
        if not is_fearless(series):
            continue
        while learned < len(ordered) and ordered[learned].day < series[0].day:
            game = ordered[learned]
            if game.ordered:
                memory.learn(game)
            strength.learn(game)
            learned += 1
        yield series, memory, strength


def fit(rows: Sequence[Row], l2: float = 1e-3) -> Vector:
    """Maximum-likelihood weights with a small L2 penalty."""
    width, wide, n = rows[0].x.shape[1], max(len(r.legal) for r in rows), len(rows)
    x, mask = np.zeros((n, wide, width), np.float32), np.full((n, wide), -1e9, np.float32)
    for i, r in enumerate(rows):
        x[i, : len(r.legal)], mask[i, : len(r.legal)] = r.x, 0
    y, every = np.array([r.chosen for r in rows]), np.arange(n)
    taken = x[every, y].sum(axis=0)

    def loss(w: Vector) -> tuple[float, Vector]:
        s = x @ w.astype(np.float32) + mask
        s -= s.max(axis=1, keepdims=True)
        p = np.exp(s)
        z = p.sum(axis=1)
        p /= z[:, None]
        grad = (np.einsum("ij,ijk->k", p, x) - taken) / n
        return float(-(s[every, y] - np.log(z)).mean() + l2 * float(w @ w)), grad.astype(float) + 2 * l2 * w

    start = np.zeros(width)
    start[0] = 1.0
    return np.asarray(minimize(loss, start, jac=True, method="L-BFGS-B").x)


@dataclass
class Hit:
    """How one decision went under one model."""

    kind: str
    number: int
    major: bool
    match: str
    rank: int
    loss: float


def judge(row: Row, weights: Vector) -> Hit:
    s = row.x.astype(float) @ weights
    s -= s.max()
    return Hit(
        row.kind, row.number, row.major, row.match, int((s > s[row.chosen]).sum()), float(np.log(np.exp(s).sum()) - s[row.chosen])
    )


def summary(hits: Sequence[Hit]) -> dict[str, Any]:
    n = len(hits)
    return {
        "decisions": n,
        "top1": round(sum(h.rank < 1 for h in hits) / n, 4),
        "top5": round(sum(h.rank < 5 for h in hits) / n, 4),
        "logLoss": round(sum(h.loss for h in hits) / n, 4),
    }


def gap_interval(model: Sequence[Hit], base: Sequence[Hit], draws: int = 1000, seed: int = 5) -> dict[str, list[float]]:
    """95% intervals over series: the model's top-five rate, and how far it is above the baseline's."""
    per: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])
    for a, b in zip(model, base, strict=True):
        held = per[a.match]
        held[0] += 1
        held[1] += a.rank < 5
        held[2] += b.rank < 5
    table = np.array(list(per.values()), dtype=float)
    rng = np.random.default_rng(seed)
    rates, gaps = [], []
    for _ in range(draws):
        n, hit, meta = table[rng.integers(0, len(table), len(table))].sum(axis=0)
        rates.append(hit / n)
        gaps.append((hit - meta) / n)

    def middle(values: list[float]) -> list[float]:
        return [round(float(np.quantile(values, p)), 4) for p in (0.025, 0.975)]

    return {"top5": middle(rates), "aboveMeta": middle(gaps)}


def logistic(gaps: Sequence[float], wins: Sequence[float]) -> tuple[float, float]:
    """Blue side's win chance from the Elo gap in log-odds: intercept and slope."""
    x, y = np.asarray(gaps), np.asarray(wins)

    def loss(p: Vector) -> tuple[float, Vector]:
        z = 1 / (1 + np.exp(-(p[0] + p[1] * x)))
        value = -np.mean(y * np.log(z + 1e-9) + (1 - y) * np.log(1 - z + 1e-9))
        return float(value), np.array([float(np.mean(z - y)), float(np.mean((z - y) * x))], dtype=np.float64)

    a, b = minimize(loss, np.array([0.0, 1.0]), jac=True, method="L-BFGS-B").x
    return float(a), float(b)


def elo_odds(strength: Strength, blue: str, red: str) -> float:
    return (strength.of(blue) - strength.of(red)) / 400 * math.log(10)


def strength_check(games: Sequence[tuple[float, float, bool, bool]]) -> tuple[dict[str, float], dict[str, Any]]:
    """The strength model fitted before TEST_FROM and scored after it. Rows: (log-odds gap, blue won, in test, two leagues)."""
    a, b = logistic([g for g, _, test, _ in games if not test], [w for _, w, test, _ in games if not test])

    def scored(rows: Sequence[tuple[float, float, bool, bool]]) -> dict[str, Any]:
        p = [1 / (1 + math.exp(-(a + b * g))) for g, *_ in rows]
        won = [w for _, w, *_ in rows]
        return {
            "games": len(rows),
            "favouriteWins": round(sum((q > 0.5) == (w > 0.5) for q, w in zip(p, won, strict=True)) / len(rows), 4),
            "logLoss": round(-sum(math.log(q if w > 0.5 else 1 - q) for q, w in zip(p, won, strict=True)) / len(rows), 4),
        }

    test = [g for g in games if g[2]]
    return {"a": round(a, 4), "b": round(b, 4)}, {"all": scored(test), "twoLeagues": scored([g for g in test if g[3]])}


def parity_rows(series: Sequence[DraftGame], reading: AsOf, weights: Mapping[str, Vector], strength: Strength) -> dict[str, Any]:
    """One series for the browser's twin: its day, and the ten likeliest champions with their chances at every decision."""
    decisions = []
    for row in reading.decisions(series, np.float64):
        s = row.x @ weights[row.kind]
        p = np.exp(s - s.max())
        p /= p.sum()
        order = np.argsort(-p, kind="stable")[:10]
        decisions.append([row.kind, row.number, [[reading.m.champions[row.legal[k]], float(p[k])] for k in order]])
    return {
        "match": series[0].match,
        "day": series[0].day,
        "elo": {s.team: strength.of(s.team) for s in series[0].sides},
        "decisions": decisions,
    }


PARITY_MATCHES = ("2026 Season World Championship/Main Event", "LCS/2026 Season", "LFL/2026 Season", "LCK/2026 Season")


def main() -> None:
    games = load()
    champions = sorted({c for g in games for s in g.sides for c in (*s.champions, *(b for b in s.bans if b))})
    wanted = [s[0].match for s in by_series(games) if TRAIN_FROM <= s[0].day < TEST_FROM and is_fearless(s)]
    sample = set(random.Random(1).sample(wanted, min(TRAIN_SERIES, len(wanted))))
    train: dict[str, list[Row]] = {"pick": [], "ban": []}
    weights: dict[str, Vector] = {}
    hits: dict[str, list[Hit]] = {"model": [], "meta": [], "sheet": []}
    meta, sheet = np.eye(10)[0], np.array([1.0, 0, 1, 1, 0, 0, 0, 0, 0, 0])
    results: list[tuple[float, float, bool, bool]] = []
    parity: list[dict[str, Any]] = []
    seen: Counter[str] = Counter()
    tested = 0
    for series, memory, strength in walk(games, champions):
        day = series[0].day
        test = day >= TEST_FROM
        for g in series if day >= TRAIN_FROM else []:
            blue, red = g.blue.team, g.red.team
            results.append(
                (elo_odds(strength, blue, red), 1.0 if g.blue_won else 0.0, test, strength.home(blue) != strength.home(red))
            )
        if series[0].match in sample:
            for row in AsOf(memory, day, lineups(series[0])).decisions(series):
                train[row.kind].append(row)
        if not test:
            continue
        if not weights:
            for kind, rows in train.items():
                weights[kind] = np.round(fit(rows), 4)
            print({k: w.tolist() for k, w in weights.items()}, flush=True)
            train.clear()
        reading = AsOf(memory, day, lineups(series[0]))
        tested += 1
        for row in reading.decisions(series):
            hits["model"].append(judge(row, weights[row.kind]))
            hits["meta"].append(judge(row, meta))
            hits["sheet"].append(judge(row, sheet))
        for start in PARITY_MATCHES:
            if series[0].match.startswith(start) and seen[start] < 1 and all(g.ordered for g in series) and len(series) >= 3:
                seen[start] += 1
                parity.append(parity_rows(series, reading, weights, strength))
    side_model, strength_report = strength_check(results)
    report: dict[str, Any] = {
        "source": "Leaguepedia scoreboards and pick-and-ban tables (CC BY-SA 3.0), every league",
        "train": {"from": TRAIN_FROM, "before": TEST_FROM, "series": len(sample)},
        "test": {"from": TEST_FROM, "to": max(g.day for g in games), "series": tested, "leagues": leagues_tested(games)},
        "weights": {k: dict(zip(NAMES[k], w.tolist(), strict=True)) for k, w in weights.items()},
        "strength": {"blue": side_model, **strength_report},
    }
    scopes: dict[str, Callable[[Hit], bool]] = {
        "every": lambda h: True,
        "major": lambda h: h.major,
        "majorGames3to5": lambda h: h.major and h.number >= 3,
        "other": lambda h: not h.major,
    }
    for scope, keep in scopes.items():
        report[scope] = {}
        for kind in ("pick", "ban"):
            chosen = {name: [h for h in rows if h.kind == kind and keep(h)] for name, rows in hits.items()}
            report[scope][kind] = {
                **{name: summary(rows) for name, rows in chosen.items()},
                "interval": gap_interval(chosen["model"], chosen["meta"]),
            }
    CHECK.write_text(json.dumps(report, indent=1) + "\n", encoding="utf-8")
    shipped = {
        "source": "python -m pipeline.asof",
        "halfLife": HALF_LIFE,
        "weights": report["weights"],
        "strength": {"k": ELO_K, "leagueK": LEAGUE_K, "blue": side_model},
    }
    WEIGHTS.write_text(json.dumps(shipped, indent=1) + "\n", encoding="utf-8")
    PARITY.write_text(json.dumps(parity, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=1))


def leagues_tested(games: Sequence[DraftGame]) -> int:
    return len({league_of(s[0].page) for s in by_series(games) if s[0].day >= TEST_FROM and is_fearless(s)})


if __name__ == "__main__":
    main()
