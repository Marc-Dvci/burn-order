"""The forecast as of any day: the vectorised memory against pipeline/forecast.py's own, strength, and the walk in time."""

from __future__ import annotations

import random
from typing import Any

import numpy as np
import pytest

from pipeline.asof import (
    AsOf,
    Memory,
    Strength,
    fit,
    gap_interval,
    is_fearless,
    judge,
    lineups,
    logistic,
    strength_check,
    summary,
    walk,
)
from pipeline.drafts import DraftGame, Side
from pipeline.forecast import Memory as Reference
from pipeline.forecast import day, decisions, game_decisions
from pipeline.library import ROLES

CHAMPIONS = [f"C{i:02d}" for i in range(48)]


def made_up(
    match: str, number: int, when: str, teams: tuple[str, str], rng: random.Random, burned: set[str], league: str = "LFL"
) -> DraftGame:
    pool = [c for c in CHAMPIONS if c not in burned]
    rng.shuffle(pool)
    sides = []
    for t, team in enumerate(teams):
        champions, bans = pool[10 * t : 10 * t + 5], pool[10 * t + 5 : 10 * t + 10]
        picks = list(champions)
        rng.shuffle(picks)
        sides.append(Side(team, [f"{team} {r}" for r in ROLES], champions, list(bans), picks))
    return DraftGame(
        id=f"{match}_{number}", match=match, page=f"{league}/2026 Season", number=number, day=when, when=f"{when} 1{number}:00:00", patch="26.1",
        blue_first=rng.random() < 0.5, blue_won=rng.random() < 0.6, blue=sides[0], red=sides[1], ordered=True,
    )  # fmt: skip


def season(seed: int = 4, series: int = 14) -> list[DraftGame]:
    rng, out = random.Random(seed), []
    teams = {"LFL": ["Alpha", "Beta", "Gamma"], "LCK": ["Delta", "Omega", "Sigma"]}
    for i in range(series):
        league = "LFL" if i % 2 else "LCK"
        a, b = rng.sample(teams[league], 2)
        burned: set[str] = set()
        for n in (1, 2):
            g = made_up(f"{league}_{i}", n, f"2026-0{1 + i // 5}-{1 + 5 * (i % 5):02d}", (a, b), rng, burned, league)
            burned |= {c for s in g.sides for c in s.champions}
            out.append(g)
    return out


def as_record(g: DraftGame, series: list[DraftGame]) -> dict[str, Any]:
    """The same game in the shape pipeline/forecast.py reads."""
    earlier = [x for x in series if x.number < g.number]
    bans: dict[str, dict[str, int]] = {}
    for x in earlier:
        for s in x.sides:
            for b in s.bans:
                if b:
                    bans.setdefault(s.team, {})[b] = bans.get(s.team, {}).get(b, 0) + 1
    names = [s.team for s in g.sides]
    return {
        "game_id": g.id,
        "series_id": g.match,
        "number": g.number,
        "date": g.day,
        "event": g.page.split("/")[0],
        "teams": names,
        "opponent": {names[0]: names[1], names[1]: names[0]},
        "standard": True,
        "draft": [{"team": s.team, "type": kind, "champion": c} for kind, s, c in g.actions()],
        "roles": {p: r for s in g.sides for p, r in zip(s.players, ROLES, strict=True)},
        "team_of": {p: s.team for s in g.sides for p in s.players},
        "champion_of": {p: c for s in g.sides for p, c in zip(s.players, s.champions, strict=True)},
        "lockouts": [c for x in earlier for s in x.sides for c in s.champions],
        "series_bans": bans,
    }


def test_every_feature_equals_the_one_of_the_reference_forecast() -> None:
    games = season()
    played, last = games[:-2], games[-2:]
    memory, reference = Memory(CHAMPIONS), Reference()
    for g in played:
        memory.learn(g)
        reference.learn(as_record(g, [x for x in games if x.match == g.match]))
    seen = memory.roles.sum(axis=1)
    priors = {
        c: {ROLES[r]: memory.roles[i, r] / seen[i] for r in range(5) if memory.roles[i, r]}
        for i, c in enumerate(CHAMPIONS)
        if seen[i]
    }
    reading = AsOf(memory, last[0].day, lineups(last[0]))
    ours = list(reading.decisions(last, np.float64))
    theirs = [d for g in last for d in game_decisions(as_record(g, last), CHAMPIONS, priors, reference)]
    assert len(ours) == len(theirs) == 40
    for a, b in zip(ours, theirs, strict=True):
        assert (a.kind, a.number, a.chosen) == (b.kind, b.number, b.chosen)
        assert [CHAMPIONS[i] for i in a.legal] == b.candidates
        np.testing.assert_allclose(a.x, b.x, atol=1e-9)
    assert decisions and day(last[0].day) > day(played[0].day)


def test_walking_the_calendar_never_shows_a_series_its_own_day() -> None:
    games = season()
    seen = []
    for series, memory, strength in walk(games, CHAMPIONS):
        before = [g for g in games if g.day < series[0].day]
        fresh = Memory(CHAMPIONS)
        for g in before:
            fresh.learn(g)
        assert memory.games == pytest.approx(fresh.games)
        np.testing.assert_allclose(memory.league, fresh.league)
        assert sum(sum(c.values()) for c in strength.games.values()) == 2 * len(before)
        seen.append(series[0].match)
    assert len(seen) == 14
    assert is_fearless(games[:2]) and not is_fearless(games[:1]) and not is_fearless([games[0], games[2]])


def test_strength_moves_points_between_teams_and_leagues_without_making_any() -> None:
    strength, games = Strength(), season()
    for g in games:
        strength.learn(g)
    assert sum(strength.team.values()) == pytest.approx(0)
    assert dict(strength.league).get("LFL", 1500.0) == 1500.0
    final = made_up("Worlds_1", 1, "2026-06-01", ("Alpha", "Delta"), random.Random(1), set(), "Worlds")
    final.blue_won = True
    before = strength.of("Alpha"), strength.of("Delta")
    strength.learn(final)
    assert strength.of("Alpha") > before[0] and strength.of("Delta") < before[1]
    assert strength.league["LFL"] - 1500 == pytest.approx(1500 - strength.league["LCK"])
    assert strength.home("Alpha") == "LFL" and strength.home("Nobody") == ""


def test_the_fit_finds_the_feature_that_decides_and_the_scores_follow() -> None:
    games = season(seed=9, series=40)
    rows = []
    for series, memory, _ in walk(games, CHAMPIONS):
        if memory.games:
            rows += [r for r in AsOf(memory, series[0].day, lineups(series[0])).decisions(series) if r.kind == "pick"]
    rng = np.random.default_rng(2)
    for r in rows:  # a world where champions are picked by role fit alone
        p = np.exp(3 * r.x[:, 5])
        r.chosen = int(rng.choice(len(p), p=p / p.sum()))
    weights = fit(rows)
    assert weights[5] > 1.5 and weights[5] == max(weights)
    model, flat = [judge(r, weights) for r in rows], [judge(r, np.zeros(10)) for r in rows]
    assert summary(model)["logLoss"] < summary(flat)["logLoss"]
    interval = gap_interval(model, flat, draws=50)
    assert interval["top5"][0] <= summary(model)["top5"] <= interval["top5"][1]


def test_the_strength_model_is_fitted_before_the_split_and_scored_after_it() -> None:
    rng = np.random.default_rng(3)
    gaps = rng.normal(size=6000)
    won = (rng.random(6000) < 1 / (1 + np.exp(-(0.1 + gaps)))).astype(float)
    assert logistic(list(gaps), list(won)) == pytest.approx((0.1, 1.0), abs=0.08)
    weights, scores = strength_check(
        [(float(g), float(w), i > 4000, i % 3 == 0) for i, (g, w) in enumerate(zip(gaps, won, strict=True))]
    )
    assert weights["b"] == pytest.approx(1, abs=0.1)
    assert scores["all"]["games"] == 1999 and 0.6 < scores["all"]["favouriteWins"] < 0.8
