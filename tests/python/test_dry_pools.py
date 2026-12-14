"""The pool study reads series the way a Fearless draft plays out, and its arithmetic is right on hand-built cases."""

from __future__ import annotations

import math
from dataclasses import replace
from typing import Any

import numpy as np
import pytest

from pipeline.dry_pools import (
    Thin,
    elo_before,
    fearless_series,
    game_number,
    logistic,
    open_at_pick,
    outcome,
    points,
    proven_before,
    read_games,
    report,
    stage_history,
    thinnest,
)

ROLES = ("Top", "Jungle", "Mid", "Bot", "Support")


def player_rows(game: str, match: str, when: str, team: str, side: str, won: bool, champions: list[str]) -> list[dict[str, Any]]:
    return [
        {
            "GameId": game,
            "MatchId": match,
            "OverviewPage": "LCS/2026 Season",
            "DateTime UTC": when,
            "Team": team,
            "Side": side,
            "PlayerWin": "Yes" if won else "No",
            "Role": role,
            "Link": f"{team} {role} (Somebody)",
            "Champion": champion,
        }
        for role, champion in zip(ROLES, champions, strict=True)
    ]


def history(team: str, pools: int, start: int = 0) -> list[dict[str, Any]]:
    """Twenty earlier games in which each player cycles through ``pools`` champions of their own."""
    rows = []
    for n in range(20):
        champions = [f"{team}-{role}-{n % pools}" for role in ROLES]
        game = f"{team}-old-{start + n}_1"
        rows += player_rows(game, f"{team}-old-{start + n}", f"2026-01-{n + 1:02d} 12:00:00", team, "1", True, champions)
    return rows


def series(
    picks: list[tuple[list[str], list[str]]], bans: list[str] | None = None
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    players: list[dict[str, Any]] = []
    boards: list[dict[str, Any]] = []
    for n, (a, b) in enumerate(picks, start=1):
        game, when = f"final_{n}", f"2026-03-01 1{n}:00:00"
        players += player_rows(game, "final", when, "A", "1", True, a) + player_rows(game, "final", when, "B", "2", False, b)
        boards.append({"GameId": game, "Team1": "A", "Team2": "B", "Team1Bans": ",".join(bans or []), "Team2Bans": "None"})
    return players, boards


def own(team: str, number: int) -> list[str]:
    return [f"{team}-{role}-{number}" for role in ROLES]


def test_a_series_counts_only_when_complete_and_without_a_repeated_champion() -> None:
    players, boards = series([(own("A", 0), own("B", 0)), (own("A", 1), own("B", 1))])
    assert [len(s) for s in fearless_series(read_games(players, boards).values())] == [2]
    repeated, boards = series([(own("A", 0), own("B", 0)), (own("A", 0), own("B", 1))])
    assert fearless_series(read_games(repeated, boards).values()) == []
    missing = [r for r in players if r["GameId"] != "final_1"]
    assert fearless_series(read_games(missing, boards).values()) == []


def test_proven_needs_two_stage_games_in_the_role_within_the_year_and_an_established_player() -> None:
    games = read_games(history("A", 6), [])
    stage = stage_history(games.values())
    assert proven_before(stage, "a top", "top", "2026-03-01") == {f"A-Top-{n}" for n in range(6)}
    assert proven_before(stage, "a top", "mid", "2026-03-01") is None
    assert proven_before(stage, "a top", "top", "2027-06-01") is None
    assert proven_before(stage_history(read_games(history("A", 4), []).values()), "a top", "top", "2026-03-01") is None


def test_the_thinnest_player_loses_champions_to_both_teams_and_the_bans_that_hit_him_are_counted() -> None:
    a, b = own("A", 0), own("B", 0)
    b[4] = "A-Support-1"  # the other team burns one of A's support's champions
    second_a, second_b = own("A", 2), own("B", 2)
    second_a[4] = "Surprise"
    players, boards = series([(a, b), (second_a, second_b)], bans=["B-Support-1", "B-Support-3"])
    games = read_games(history("A", 5) + history("B", 5) + players, boards)
    rows = thinnest(fearless_series(games.values()), stage_history(games.values()), elo_before(games.values()))
    first, second = [r for r in rows if r.number == 2]
    assert (first.role, first.left, first.off) == ("support", 3, True)
    assert (second.left, second.banned, second.off, second.other_won) == (4, 0, False, True)
    assert [r.left for r in rows if r.number == 1] == [5, 5]


def test_a_champion_is_open_at_the_pick_only_if_nobody_took_it_before() -> None:
    draft = [("ban", "B", "Karma"), ("pick", "A", "Surprise"), ("pick", "B", "Alistar"), ("ban", "B", "Neeko")]
    assert open_at_pick({"Karma", "Alistar", "Neeko"}, "A", "Surprise", draft) == ("Alistar", "Neeko")
    late = [("ban", "B", "Karma"), ("pick", "B", "Alistar"), ("pick", "A", "Surprise")]
    assert open_at_pick({"Karma", "Alistar"}, "A", "Surprise", late) == ()
    # the champion the player takes is open until then
    assert open_at_pick({"Karma"}, "A", "Karma", [("pick", "B", "Ahri"), ("pick", "A", "Karma")]) == ("Karma",)


def test_the_report_reads_what_was_open_only_where_the_order_is_known() -> None:
    rows = [replace(thin("m1", 4, 2, 0, True, True), open=o) for o in [("Karma",), (), None, ("Neeko",)]]
    late = report(rows)["games3to5"]
    assert (late["teamGames"], late["orderKnown"], late["openAtPick"]) == (4, 3, 0.667)


def test_elo_is_read_before_the_game_it_describes() -> None:
    players, boards = series([(own("A", 0), own("B", 0)), (own("A", 1), own("B", 1))])
    elo = elo_before(read_games(players, boards).values())
    assert elo["final_1"] == {"A": 1500.0, "B": 1500.0}
    assert elo["final_2"] == {"A": 1512.0, "B": 1488.0}


def test_logistic_recovers_known_weights() -> None:
    rng = np.random.default_rng(1)
    x = np.column_stack([np.ones(40_000), rng.normal(size=40_000)])
    y = (rng.random(40_000) < 1 / (1 + np.exp(-(0.3 + 0.8 * x[:, 1])))).astype(float)
    assert logistic(x, y) == pytest.approx([0.3, 0.8], abs=0.05)
    assert points(0.0) == 0.0
    assert points(math.log(3)) == 25.0


def thin(match: str, number: int, left: int, banned: int, off: bool, won: bool) -> Thin:
    return Thin(match, number, False, "support", left, banned, off, won, 0.0, match.endswith("0"))


def test_the_report_counts_one_ban_phase_and_the_effect_has_the_sign_of_the_data() -> None:
    rows = [thin(f"m{i}", 5, 3 if i % 2 else 6, i % 4, i % 4 == 1, (i % 4 == 1) != (i % 7 == 0)) for i in range(400)]
    out = report(rows, 500)
    assert out["fearlessSeries"] == 500
    assert out["games3to5MajorLeagues"]["allBanned"] is None
    assert out["byGame"]["5"] == {"teamGames": 400, "thin": 200, "share": 0.5}
    assert out["games3to5"]["allBanned"] == 0.5
    assert out["offProvenPicks"]["logOdds"] > 0
    low, high = out["offProvenPicks"]["interval"]
    assert low < out["offProvenPicks"]["logOdds"] < high
    assert outcome([r for r in rows if r.left <= 3]) == outcome([r for r in rows if r.left <= 3])


def test_game_numbers_come_from_the_id() -> None:
    assert game_number("LCS/2026 Season_Week 1_2_3") == 3
    assert game_number("no number") == 0
