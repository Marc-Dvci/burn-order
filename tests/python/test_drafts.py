"""The draft file: what counts as a complete game, how its tables are matched, and that packing loses nothing."""

from __future__ import annotations

import json
import zlib
from typing import Any

import pytest

from pipeline.drafts import PERMUTATIONS, champion, compress, five, game_number, pack, read_games, unpack
from pipeline.games import ORDER
from pipeline.library import ROLES

LANES = {"top": "Top", "jungle": "Jungle", "mid": "Mid", "bot": "Bot", "support": "Support"}


def rows(game: str, side: str, team: str, won: bool, champions: list[str]) -> list[dict[str, Any]]:
    return [
        {
            "GameId": game,
            "Link": f"{team} {role}",
            "Team": team,
            "Role": LANES[role],
            "Champion": c,
            "Side": side,
            "PlayerWin": "Yes" if won else "No",
        }
        for role, c in zip(ROLES, champions, strict=True)
    ]


def board(game: str, blue: str = "Blue", red: str = "Red", **over: str) -> dict[str, str]:
    return {
        "GameId": game,
        "MatchId": game.rsplit("_", 1)[0],
        "OverviewPage": "LFL/2026 Season",
        "Team1": blue,
        "Team2": red,
        "WinTeam": blue,
        "Team1Bans": "B1,B2,None,B4,B5",
        "Team2Bans": "R1",
        "Patch": "26.1",
        "DateTime UTC": "2026-03-01 18:00:00",
        **over,
    }


BLUE, RED = [f"b-{r}" for r in ROLES], [f"r-{r}" for r in ROLES]


def draft(game: str, first: str, second: str, firsts: list[str], seconds: list[str]) -> dict[str, str]:
    out = {"GameId": game, "Team1": first, "Team2": second}
    for slot, champions in (("1", firsts), ("2", seconds)):
        for i in range(1, 6):
            out[f"Team{slot}Pick{i}"] = champions[i - 1]
            out[f"Team{slot}Ban{i}"] = "" if (slot, i) == ("2", 3) else f"ban-{slot}-{i}"
    return out


def one(game: str = "LFL/2026 Season_Week 1_2_1", **over: Any) -> tuple[list[Any], list[Any], list[Any]]:
    # the red side drafts first, and takes its champions support first
    return (
        rows(game, "1", "Blue", True, BLUE) + rows(game, "2", "Red", False, RED),
        [board(game, **over)],
        [draft(game, "Red", "Blue", RED[::-1], BLUE)],
    )


def test_a_game_keeps_the_sides_the_order_and_the_role_of_every_pick() -> None:
    [g] = read_games(*one())
    assert (g.blue.team, g.red.team, g.blue_won, g.blue_first, g.ordered, g.number) == ("Blue", "Red", True, False, True, 1)
    assert g.first.picks == RED[::-1] and g.first.champions == RED
    assert g.second.bans == ["ban-2-1", "ban-2-2", None, "ban-2-4", "ban-2-5"]
    actions = list(g.actions())
    assert [kind for kind, *_ in actions] == [kind for kind, _ in ORDER]
    assert actions[0] == ("ban", g.red, "ban-1-1")
    assert actions[6] == ("pick", g.red, "r-support")


def test_a_renamed_team_is_matched_by_its_side_and_its_champions() -> None:
    players, _, drafts = one()
    old = [board("LFL/2026 Season_Week 1_2_1", blue="Old Blue", red="Old Red")]
    drafts[0]["Team1"], drafts[0]["Team2"] = "Old Red", "Old Blue"
    [g] = read_games(players, old, drafts)
    assert (g.blue.team, g.red.team, g.blue_first, g.ordered, g.blue_won) == ("Blue", "Red", False, True, True)


def test_without_the_order_the_scoreboard_gives_the_bans_and_the_picks_stay_in_role_order() -> None:
    players, boards, _ = one()
    [g] = read_games(players, boards, [])
    assert not g.ordered
    assert g.blue.bans == ["B1", "B2", None, "B4", "B5"] and g.red.bans == ["R1", None, None, None, None]
    assert g.blue.picks == BLUE
    # a draft table that names other champions is not this game's
    [g] = read_games(players, boards, [draft("LFL/2026 Season_Week 1_2_1", "Red", "Blue", ["x"] * 5, BLUE)])
    assert not g.ordered


def test_a_game_without_ten_players_or_a_result_is_left_out() -> None:
    players, boards, drafts = one()
    assert read_games(players[1:], boards, drafts) == []
    assert read_games([{**p, "PlayerWin": "No"} for p in players], boards, drafts) == []
    assert read_games(players, [], drafts) == []


def test_packing_then_unpacking_gives_every_field_back() -> None:
    first, second = one(), one("Worlds_Final_7_2")
    games = read_games(*(a + b for a, b in zip(first, second, strict=True)))
    games[1].day = "2026-12-09"
    header, columns = unpack(
        compress(pack(games, [{"OverviewPage": "LFL/2026 Season", "League": "La Ligue", "Region": "EMEA"}], "2026-12-10"))
    )
    assert (header["asOf"], header["games"], header["leagues"]) == ("2026-12-10", 2, [["La Ligue", "EMEA", ""]])
    names = header["champions"]
    for i, g in enumerate(games):
        assert columns["day"][i] == (424 if i == 0 else 707)
        assert header["teams"][columns["blue"][i]] == g.blue.team and header["teams"][columns["red"][i]] == g.red.team
        assert columns["flags"][i] == int(g.blue_first) | int(g.blue_won) << 1 | int(g.ordered) << 2
        assert [names[columns[f"pickF{n}"][i]] for n in range(5)] == g.first.picks
        assert [None if columns[f"banS{n}"][i] == 255 else names[columns[f"banS{n}"][i]] for n in range(5)] == g.second.bans
        roles = PERMUTATIONS[columns["rolesF"][i]]
        assert [g.first.champions[r] for r in roles] == g.first.picks
        assert [header["players"][columns[f"red{r}"][i]] for r in ROLES] == g.red.players
        tail = header["matches"][columns["match"][i]]
        assert (tail[1:] if tail.startswith("=") else header["pages"][columns["page"][i]] + tail) == g.match


def test_the_shipped_file_is_whole() -> None:
    from pipeline.drafts import OUT

    header, columns = unpack(OUT.read_bytes())
    assert header["games"] == len(columns["day"]) == 26_823
    assert columns["day"] == sorted(columns["day"])
    assert max(columns["blue"]) < len(header["teams"]) and max(columns["rolesS"]) < 120


def test_small_helpers() -> None:
    assert (
        champion(" None ") is None
        and champion("Loss of Ban") is None
        and champion("Missing Data") is None
        and champion("Ahri") == "Ahri"
    )
    assert five(["a"]) == ["a", None, None, None, None]
    assert game_number("x_3") == 3 and game_number("x") == 0
    assert json.loads(zlib.decompress(compress(b"[1]"), -15)) == [1]
    with pytest.raises(ValueError):
        PERMUTATIONS.index((0, 0, 1, 2, 3))
