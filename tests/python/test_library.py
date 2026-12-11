"""The league library, built from hand-made scoreboard rows (no cached files)."""

from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any

from pipeline.library import build, champion_pool, day_after, slugify

OV = "LCK/2026 Season/Spring Season"
TOURNAMENTS = [{"OverviewPage": OV, "League": "LCK", "Region": "Korea", "TournamentLevel": "Primary"}]
STANDARD = {
    "Top": ("Top One", "Ornn"),
    "Jungle": ("Jungle One", "Lee Sin"),
    "Mid": ("Mid One", "Ahri"),
    "Bot": ("Bot One", "Jinx"),
    "Support": ("Support One", "Thresh"),
}


def day(offset: int, start: str = "2026-03-01") -> str:
    """The date ``offset`` days after ``start``."""
    return (date.fromisoformat(start) + timedelta(days=offset)).isoformat()


def game(
    gid: str, team: str, day_: str, lineup: dict[str, tuple[str, str]], overview: str = OV, time: str = "18:00:00"
) -> list[dict[str, Any]]:
    """One team's rows for one game; ``lineup`` maps a Leaguepedia role to (player link, champion)."""
    return [
        {
            "GameId": gid,
            "OverviewPage": overview,
            "Link": link,
            "Team": team,
            "Champion": champ,
            "Role": role,
            "PlayerWin": "Yes",
            "DateTime UTC": f"{day_} {time}",
        }
        for role, (link, champ) in lineup.items()
    ]


def season(
    team: str, count: int, lineup: dict[str, tuple[str, str]] = STANDARD, start: str = "2026-03-01", overview: str = OV
) -> list[dict[str, Any]]:
    """``count`` games for a team with one lineup, one game per day from ``start``."""
    rows: list[dict[str, Any]] = []
    for i in range(count):
        rows += game(f"{team}-{i}", team, day(i, start), lineup, overview)
    return rows


def team_of(data: dict[str, Any], name: str) -> dict[str, Any]:
    """The team record with this name."""
    return next(t for t in data["teams"] if t["name"] == name)


def dump(data: dict[str, Any]) -> str:
    """The output as it is written to library.json."""
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False)


def test_teams_need_ten_stage_games() -> None:
    data = build(season("Alpha", 10) + season("Beta", 9), TOURNAMENTS, "2026-12-10")
    assert [t["name"] for t in data["teams"]] == ["Alpha"]
    assert data["teams"][0]["games"] == 10


def test_window_is_365_days_and_excludes_the_as_of_day() -> None:
    rows: list[dict[str, Any]] = []
    for i in range(9):
        rows += game(f"w{i}", "Window", day(i, "2026-06-01"), STANDARD)
    rows += game("edge-in", "Window", "2025-12-10", STANDARD)  # 365 days before the as-of date: counted
    rows += game("edge-out", "Window", "2025-12-09", STANDARD)  # 366 days before: not counted
    rows += game("as-of", "Window", "2026-12-10", STANDARD)  # the as-of day itself: not counted
    rows += season("Late", 10, start="2026-12-10")  # all after the as-of date: team absent
    data = build(rows, TOURNAMENTS, "2026-12-10")
    assert [t["name"] for t in data["teams"]] == ["Window"]
    assert data["teams"][0]["games"] == 10
    assert data["teams"][0]["last"] == "2026-06-09"
    assert data["asOf"] == "2026-12-10" and data["days"] == 365


def test_roster_comes_from_latest_game_and_a_missing_role_falls_back_to_most_played() -> None:
    old = {**STANDARD, "Top": ("Old Top", "Garen")}
    sup_b = {**old, "Support": ("Sup B", "Leona")}
    latest = {
        "Top": ("New Top", "Ornn"),
        "Jungle": ("Jungle One", "Lee Sin"),
        "Mid": ("Mid One", "Ahri"),
        "Bot": ("Bot One", "Jinx"),
    }
    rows: list[dict[str, Any]] = []
    for i in range(7):
        rows += game(f"a{i}", "Roster", day(i), {**old, "Support": ("Sup A", "Thresh")})
    for i in range(2):
        rows += game(f"b{i}", "Roster", day(10 + i), sup_b)
    rows += game("last", "Roster", "2026-07-01", latest)  # no support in the most recent game
    data = build(list(reversed(rows)), TOURNAMENTS, "2026-12-10")  # input order must not matter
    roster = team_of(data, "Roster")
    assert roster["last"] == "2026-07-01"
    assert roster["players"]["top"]["name"] == "New Top"
    assert roster["players"]["support"] == {"name": "Sup A", "games": 7, "pool": [["Thresh", 7]]}


def test_roster_name_is_spelled_as_in_the_latest_game() -> None:
    rows = season("Spell", 9, {**STANDARD, "Mid": ("Shiny", "Ahri")})
    rows += game("spell-last", "Spell", "2026-07-01", {**STANDARD, "Mid": ("shiny (Shiny)", "Zed")})
    mid = team_of(build(rows, TOURNAMENTS, "2026-12-10"), "Spell")["players"]["mid"]
    assert mid == {"name": "shiny", "games": 10, "pool": [["Ahri", 9], ["Zed", 1]]}


def test_role_nobody_played_is_omitted() -> None:
    lineup = {role: pair for role, pair in STANDARD.items() if role != "Support"}
    data = build(season("Solo", 10, lineup), TOURNAMENTS, "2026-12-10")
    assert list(team_of(data, "Solo")["players"]) == ["top", "jungle", "mid", "bot"]


def test_pools_count_across_teams_sort_by_games_and_cap_at_twenty() -> None:
    rows: list[dict[str, Any]] = []
    for i, champ in enumerate(["Zed"] * 4 + ["Ahri"] * 3 + ["Syndra"] * 3):
        rows += game(f"x{i}", "Team X", day(i), {**STANDARD, "Mid": ("Pool Man", champ)})
    # team Y lists the player with a disambiguation suffix: the same player, counted together
    for i, champ in enumerate(["Ahri"] * 5 + ["Syndra"] * 5):
        rows += game(f"y{i}", "Team Y", day(i), {**STANDARD, "Mid": ("Pool Man (Poolman)", champ)})
    champs = [f"Champ{i:02d}" for i in range(25)] + ["Champ24"]
    for i, champ in enumerate(champs):
        rows += game(f"c{i}", "Cap", day(i), {**STANDARD, "Mid": ("Cap Man", champ)})
    data = build(rows, TOURNAMENTS, "2026-12-10")
    mid_x = team_of(data, "Team X")["players"]["mid"]
    assert mid_x == {"name": "Pool Man", "games": 20, "pool": [["Ahri", 8], ["Syndra", 8], ["Zed", 4]]}
    assert team_of(data, "Team Y")["players"]["mid"]["name"] == "Pool Man"
    cap = team_of(data, "Cap")["players"]["mid"]["pool"]
    assert len(cap) == 20
    assert cap[0] == ["Champ24", 2]
    assert cap[1:3] == [["Champ00", 1], ["Champ01", 1]]
    assert cap[-1] == ["Champ18", 1]


def test_new_to_role_pool_uses_all_roles_only_when_the_role_is_empty() -> None:
    by_role = {"top": {"Jax": {"g1", "g2"}, "Garen": {"g3"}}, "mid": {"Ahri": {"g4"}}}
    assert champion_pool(by_role, "top") == [["Jax", 2], ["Garen", 1]]
    assert champion_pool({"top": {"Jax": {"g1", "g2"}, "Garen": {"g3"}}}, "support") == [["Jax", 2], ["Garen", 1]]
    assert champion_pool({}, "support") == []


def test_league_prefers_primary_then_most_games() -> None:
    tournaments = TOURNAMENTS + [
        {
            "OverviewPage": "LCK CL/2026 Season/Spring",
            "League": "LCK Challengers League",
            "Region": "Korea",
            "TournamentLevel": "Secondary",
        },
        {"OverviewPage": "Worlds/2026/Group", "League": "Worlds", "Region": "International", "TournamentLevel": "Primary"},
    ]
    rows = season("Prim", 10)  # 10 Primary games in LCK ...
    for i in range(15):  # ... and 15 Secondary games in the challengers league: Primary wins
        rows += game(f"p-cl-{i}", "Prim", day(20 + i), STANDARD, overview="LCK CL/2026 Season/Spring")
    rows += season("Two", 10)  # 10 games in LCK and 14 in Worlds, both Primary: the most games wins
    for i in range(14):
        rows += game(f"two-w-{i}", "Two", day(30 + i), STANDARD, overview="Worlds/2026/Group")
    rows += season("Unknown", 10, overview="Hitpoint Winter/2026 Season/Qualifiers")  # not in Tournaments
    data = build(rows, tournaments, "2026-12-10")
    leagues = {t["name"]: (t["league"], t["region"]) for t in data["teams"]}
    assert leagues == {"Prim": ("LCK", "Korea"), "Two": ("Worlds", "International"), "Unknown": ("Hitpoint Winter", "")}
    assert data["leagues"] == [
        {"id": "Hitpoint Winter", "region": "", "teams": 1},
        {"id": "LCK", "region": "Korea", "teams": 1},
        {"id": "Worlds", "region": "International", "teams": 1},
    ]


def test_slugs_and_collisions_are_suffixed_in_name_order() -> None:
    assert slugify("Gen.G") == "gen-g"
    assert slugify("  Karmine Corp  Blue ") == "karmine-corp-blue"
    assert slugify("Barça eSports") == "barça-esports"
    rows = season("Team-Liquid", 10) + season("Team Liquid!", 10) + season("Team Liquid", 10)
    data = build(rows, TOURNAMENTS, "2026-12-10")
    ids = {t["name"]: t["id"] for t in data["teams"]}
    # name order (case-insensitive): "Team Liquid" < "Team Liquid!" < "Team-Liquid"
    assert ids == {"Team Liquid": "lp:team-liquid", "Team Liquid!": "lp:team-liquid-2", "Team-Liquid": "lp:team-liquid-3"}


def test_output_is_deterministic_and_has_the_schema_keys() -> None:
    rows = season("Alpha", 10) + season("Beta", 12) + season("Gamma", 11, overview="Worlds/2026/Group")
    first = dump(build(rows, TOURNAMENTS, "2026-12-10"))
    assert first == dump(build(rows, TOURNAMENTS, "2026-12-10"))
    assert first == dump(build(list(reversed(rows)), TOURNAMENTS, "2026-12-10"))
    data = json.loads(first)
    assert list(data) == ["asOf", "days", "source", "leagues", "teams"]
    assert list(data["teams"][0]) == ["id", "name", "league", "region", "games", "last", "players"]
    assert [t["name"] for t in data["teams"]] == ["Alpha", "Beta", "Gamma"]


def test_day_after_crosses_the_year() -> None:
    assert day_after("2026-12-31") == "2027-01-01"
    assert day_after("2026-12-09") == "2026-12-10"
