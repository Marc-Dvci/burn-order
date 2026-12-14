"""The board check sets the board up as the app does when a draft starts, and its arithmetic is right on hand-built cases."""

from __future__ import annotations

import random
from typing import Any

import pytest

from pipeline.board_check import (
    OPEN,
    SPLIT,
    Cell,
    Habits,
    beyond_habit,
    cells_of,
    closing_gap,
    interval,
    pool_before,
    rate,
    ratio,
    report,
)
from pipeline.dry_pools import fearless_series, formats, read_games, stage_history

ROLES = ("Top", "Jungle", "Mid", "Bot", "Support")
# one plan: a tank in the top lane
PLAN = {"id": "tank-top", "requires": [{"id": "t", "roles": ["top"], "count": 1, "test": {"tag": ["tank"]}}]}
TRAITS: dict[str, Any] = {f"Tank{n}": {"tags": ["tank"]} for n in range(4)}


def rows(game: str, match: str, when: str, team: str, won: bool, champions: list[str]) -> list[dict[str, Any]]:
    return [
        {
            "GameId": game, "MatchId": match, "OverviewPage": "LCS/2026 Season", "DateTime UTC": when, "Team": team,
            "Side": "1" if won else "2", "PlayerWin": "Yes" if won else "No", "Role": role, "Link": f"{team} {role}", "Champion": champion,
        }
        for role, champion in zip(ROLES, champions, strict=True)
    ]  # fmt: skip


def lineup(team: str, top: str, n: int) -> list[str]:
    return [top, *[f"{team}-{role}-{n}" for role in ROLES[1:]]]


def history(team: str, tops: list[str]) -> list[dict[str, Any]]:
    """Two earlier games on each champion, so every one of them is proven."""
    out = []
    for i, top in enumerate(t for t in tops for _ in range(2)):
        out += rows(f"{team}-old-{i}_1", f"{team}-old-{i}", f"2026-01-{i + 1:02d} 12:00:00", team, True, lineup(team, top, i % 3))
    return out


def test_a_plan_closes_when_its_last_proven_champion_is_burned_and_the_other_team_can_close_it_in_the_draft() -> None:
    players = history("A", ["Tank0", "Tank1", "Mage"]) + history("B", ["Mage2", "Mage3", "Mage4"])
    boards = []
    games = [
        (lineup("A", "Tank0", 0), lineup("B", "Mage2", 0), []),  # A plays a tank: the plan ran, Tank0 burns
        (lineup("A", "Mage", 1), lineup("B", "Mage3", 1), ["Tank1"]),  # B bans Tank1, A's last proven tank
    ]
    for n, (a, b, bans) in enumerate(games, start=1):
        game, when = f"final_{n}", f"2026-03-01 1{n}:00:00"
        players += rows(game, "final", when, "A", True, a) + rows(game, "final", when, "B", False, b)
        boards.append({"GameId": game, "Team1": "A", "Team2": "B", "Team1Bans": "None", "Team2Bans": ",".join(bans) or "None"})
    found = read_games(players, boards)
    cells = cells_of(fearless_series(found.values()), stage_history(found.values()), [PLAN], TRAITS)
    first, second = [c for c in cells if c.number == 1], [c for c in cells if c.number == 2]
    assert len(first) == len(second) == 2  # both teams, one plan
    a1 = next(c for c in first if c.ran)
    assert (a1.depth, a1.still_open, a1.ran) == (2, True, True)  # two proven tanks: two bans to close
    a2 = next(c for c in second if c.depth == 1)
    assert (a2.still_open, a2.ran) == (False, False)  # one tank left, and B banned it
    b1 = next(c for c in first if not c.ran)
    assert b1.depth == 0  # B has no proven tank at all


def test_pools_count_the_year_before_in_the_role_and_fall_back_on_every_role() -> None:
    stage = {
        "p": [
            ("2026-01-05", "top", "Gnar"),
            ("2026-01-06", "top", "Gnar"),
            ("2026-01-07", "mid", "Ahri"),
            ("2024-01-01", "top", "Old"),
        ]
    }
    assert pool_before(stage, "p", "top", "2026-03-01") == [["Gnar", 2, 0]]
    assert pool_before(stage, "p", "support", "2026-03-01") == [["Gnar", 2, 0], ["Ahri", 1, 0]]
    assert pool_before(stage, "p", "top", "2026-01-06") == [["Gnar", 1, 0]]
    assert pool_before(stage, "p", "top", "2026-01-05") == []


def test_rates_ratios_and_the_closing_gap() -> None:
    cells = [
        Cell("s1", 1, "p", OPEN, True, True), Cell("s1", 1, "q", OPEN, True, False),
        Cell("s2", 1, "p", 0, False, False), Cell("s2", 1, "q", 0, False, True),
        Cell("s3", 2, "p", 0, False, False), Cell("s3", 2, "q", 0, False, False),
        Cell("s4", 1, "p", 2, True, True), Cell("s4", 1, "q", 3, False, False),
    ]  # fmt: skip
    assert rate(cells) == 0.375
    assert rate([]) is None
    assert ratio(cells) == 2.0  # deep plans ran 1 in 2, closed ones 1 in 4
    assert closing_gap(cells) == 1.0
    low, high = interval(cells, ratio, draws=200)
    assert low <= 2.0 <= high
    r = report(cells, series=4, draws=50)
    assert r["ranByDepth"]["5+"] == {"n": 2, "ran": 0.5}
    assert r["closedByTheOtherTeam"]["n"] == 1
    assert r["teamGames"] == 4
    assert r["byPlan"]["p"]["closed"] == 0.0


def test_a_team_s_habit_counts_its_year_before_the_day_and_leans_on_every_team_when_it_has_few_drafts() -> None:
    players = history("A", ["Tank0", "Tank1"]) + history("B", ["Mage2", "Mage3", "Mage4"])
    habits = Habits(read_games(players, []).values(), [PLAN], TRAITS)
    # ten drafts on record, four with a tank: every team's rate is (4 + 1) / (10 + 4)
    every = 5 / 14
    assert habits.of("A", "2026-03-01", [PLAN])["tank-top"] == pytest.approx((4 + 5 * every) / 9)
    assert habits.of("B", "2026-03-01", [PLAN])["tank-top"] == pytest.approx((0 + 5 * every) / 11)
    assert habits.of("Nobody", "2026-03-01", [PLAN])["tank-top"] == pytest.approx(every)
    # a game on the day itself is not known that morning
    assert habits.of("A", "2026-01-02", [PLAN])["tank-top"] < habits.of("A", "2026-01-03", [PLAN])["tank-top"]


@pytest.mark.parametrize("per_ban", [0.3, 0.0])
def test_depth_is_credited_only_with_what_the_habit_does_not_say(per_ban: float) -> None:
    rng, cells = random.Random(5), []
    for i in range(6000):
        habit, depth = rng.uniform(0.1, 0.6), rng.randint(0, OPEN)
        odds = habit / (1 - habit) * 2.718281828 ** (per_ban * (depth - 3))
        day = "2026-03-01" if i % 2 else SPLIT
        cells.append(
            Cell(f"m{i // 4}-{i % 2}", 1 + i % 5, "pq"[i % 3 == 0], depth, True, rng.random() < odds / (1 + odds), day, habit)
        )
    found = beyond_habit(cells, draws=20)
    assert found["fitTeamGames"] == found["testTeamGames"] == 1500
    if per_ban:
        assert found["gainInterval"][0] > 0 and found["oddsPerBan"] == pytest.approx(2.718281828**per_ban, rel=0.15)
    else:
        assert found["gain"] < 0.001 and found["oddsPerBan"] == pytest.approx(1.0, abs=0.08)


def test_formats_tell_hard_fearless_from_per_team_and_from_none() -> None:
    players: list[dict[str, Any]] = []
    boards: list[dict[str, Any]] = []
    for match, picks in (
        ("hard", [(lineup("A", "X", 0), lineup("B", "Y", 0)), (lineup("A", "Z", 1), lineup("B", "W", 1))]),
        ("team", [(lineup("A", "X", 0), lineup("B", "Y", 0)), (lineup("A", "Y", 1), lineup("B", "X", 1))]),
        ("none", [(lineup("A", "X", 0), lineup("B", "Y", 0)), (lineup("A", "X", 1), lineup("B", "W", 1))]),
    ):
        for n, (a, b) in enumerate(picks, start=1):
            game = f"{match}_{n}"
            players += rows(game, match, f"2026-03-0{n} 12:00:00", "A", True, a) + rows(
                game, match, f"2026-03-0{n} 12:00:00", "B", False, b
            )
            boards.append({"GameId": game, "Team1": "A", "Team2": "B", "Team1Bans": "None", "Team2Bans": "None"})
    assert formats(read_games(players, boards).values())["all"] == pytest.approx(
        {"series": 3, "hard": 1, "perTeam": 1, "none": 1, "hardShare": 0.333}
    )
