"""File-backed pool ingestion and champion trait generation from synthetic data."""

from __future__ import annotations

import gzip
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from pipeline import pools, traits


def write_json(path: Path, data: Any) -> None:
    path.write_text(json.dumps(data), encoding="utf-8")


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    text = "".join(json.dumps(row) + "\n" for row in rows)
    if path.suffix == ".gz":
        with gzip.open(path, "wt", encoding="utf-8") as handle:
            handle.write(text)
    else:
        path.write_text(text, encoding="utf-8")


def test_stage_games_loads_valid_scoreboard_rows_and_normalizes_players(tmp_path: Path) -> None:
    path = tmp_path / "scoreboard.jsonl"
    assert pools.stage_games(path) == {}
    base = {"Link": " Star (Player) ", "Role": "Mid", "Champion": "Ahri", "DateTime UTC": "2026-05-01 19:00:00"}
    write_jsonl(
        path,
        [
            {**base, "PlayerWin": "Yes"},
            {**base, "Link": "STAR", "Role": "Support", "Champion": "Lulu", "PlayerWin": "No"},
            {**base, "Role": "Substitute"},
            {**base, "Role": None},
            {**base, "Champion": ""},
            {**base, "Link": None},
        ],
    )
    assert pools.stage_games(path) == {"star": [("2026-05-01", "mid", "Ahri", True), ("2026-05-01", "support", "Lulu", False)]}


def test_soloq_games_resolves_accounts_names_roles_and_duplicate_matches(tmp_path: Path, monkeypatch: Any) -> None:
    names = tmp_path / "names.json"
    write_json(names, {"ids": {"Wukong": "MonkeyKing", "Ahri": "Ahri"}})
    monkeypatch.setattr(pools, "display_names", lambda: traits.display_names(names))
    write_json(tmp_path / "accounts_kr.json", {"one": {"puuid": "p1", "player": " Star (One) "}, "missing": {}})
    write_json(tmp_path / "accounts_eu.json", {"two": {"puuid": "p2", "player": "Other"}})
    created = int(datetime(2026, 5, 1, tzinfo=timezone.utc).timestamp() * 1000)
    game = {
        "id": "m1",
        "created": created,
        "participants": [
            {"puuid": "p1", "pos": "TOP", "champion": "MONKEYKING"},
            {"puuid": "p2", "pos": "UTILITY", "champion": "NewChampion"},
            {"puuid": "unknown", "pos": "TOP", "champion": "Ahri"},
            {"puuid": "p1", "pos": "NONE", "champion": "Ahri"},
        ],
    }
    write_jsonl(tmp_path / "matches_a.jsonl.gz", [game, {"participants": game["participants"]}])
    write_jsonl(
        tmp_path / "matches_b.jsonl.gz",
        [game, {"id": "m2", "participants": [{"puuid": "p1", "pos": "MIDDLE", "champion": "Ahri"}]}],
    )
    assert pools.soloq_games(tmp_path) == {
        "star": [("2026-05-01", "top", "Wukong"), ("1970-01-01", "mid", "Ahri")],
        "other": [("2026-05-01", "support", "NewChampion")],
    }


def test_pools_block_combines_scoreboards_soloq_grid_rosters_and_habits(tmp_path: Path, monkeypatch: Any) -> None:
    scoreboard = tmp_path / "scoreboard.jsonl"
    write_jsonl(
        scoreboard,
        [
            {"Link": "Star", "Role": "Mid", "Champion": "Ahri", "DateTime UTC": "2025-05-23 00:00", "PlayerWin": "Yes"},
            {"Link": "Star", "Role": "Mid", "Champion": "Zed", "DateTime UTC": "2026-05-23 00:00"},
        ],
    )
    write_json(tmp_path / "accounts_kr.json", {"star": {"puuid": "p", "player": "Star"}})
    created = int(datetime(2026, 5, 1, tzinfo=timezone.utc).timestamp() * 1000)
    write_jsonl(
        tmp_path / "matches_kr.jsonl.gz",
        [
            {"id": str(i), "created": created, "participants": [{"puuid": "p", "pos": "MIDDLE", "champion": "Azir"}]}
            for i in range(3)
        ],
    )
    stage_games, soloq_games = pools.stage_games, pools.soloq_games
    monkeypatch.setattr(pools, "stage_games", lambda: stage_games(scoreboard))
    monkeypatch.setattr(pools, "soloq_games", lambda: soloq_games(tmp_path))
    monkeypatch.setattr(pools, "display_names", lambda: {"azir": "Azir"})
    roles = {"s": "mid", "rookie": "top", "j": "jungle", "b": "bot", "sup": "support"}
    game = {
        "date": "2026-05-01T12:00:00Z",
        "number": 1,
        "teams": ["A"],
        "roles": roles,
        "champion_of": {"s": "Sylas", "rookie": "Gnar", "j": "Lee Sin", "b": "Jhin", "sup": "Nautilus"},
        "team_of": dict.fromkeys(roles, "A"),
    }
    incomplete = {**game, "number": 3, "roles": {"s": "mid"}}
    unscouted = {**game, "number": 3, "teams": ["B"], "team_of": dict.fromkeys(roles, "B")}
    block = pools.pools_block(
        [game],
        [game, incomplete, unscouted],
        {"A": {"mid": "s", "top": "rookie"}},
        {"s": "Star (Player)"},
        "2026-05-23",
        ["A", "Empty"],
    )
    assert block["pools"] == {
        "A": {
            "mid": {"player": "s", "name": "Star (Player)", "pool": [["Ahri", 1, 0], ["Azir", 0, 3]]},
            "top": {"player": "rookie", "name": "rookie", "pool": [["Gnar", 1, 0]]},
        },
        "Empty": {},
    }
    assert "365 days before 2026-05-23" in block["source"]["stage"]
    assert "60 days before 2026-05-23, 3+ games" in block["source"]["soloq"]
    assert block["habits"]["A"]["early"]["n"] == 1
    assert block["habits"]["league"]["early"] == block["habits"]["A"]["early"]
    assert "late" not in block["habits"]["A"] and "B" not in block["habits"]
    assert block["habits"]["league"]["late"]["n"] == 1


def test_pool_includes_window_start_and_threshold_but_excludes_as_of_day() -> None:
    stage = {
        "star": [
            ("2025-05-22", "mid", "Old", True),
            ("2025-05-23", "mid", "Azir", True),
            ("2026-05-23", "mid", "Today", True),
        ]
    }
    soloq = {
        "star": (
            [("2026-03-24", "mid", "Azir")] * 3
            + [("2026-03-23", "mid", "Old")] * 3
            + [("2026-05-22", "mid", "Ahri")] * 2
            + [("2026-05-23", "mid", "Ahri")]
            + [("2026-05-22", "top", "Gnar")] * 3
        )
    }
    assert pools.pool("Star", "mid", "2026-05-23", stage, soloq) == [["Azir", 1, 3]]


def test_jsonl_stops_at_bad_json_and_invalid_gzip(tmp_path: Path) -> None:
    path = tmp_path / "bad.jsonl.gz"
    with gzip.open(path, "wt", encoding="utf-8") as handle:
        handle.write('{"id": 1}\nnot json\n{"id": 2}\n')
    assert list(traits.read_jsonl(path)) == [{"id": 1}]
    path.write_bytes(b"not gzip")
    assert list(traits.read_jsonl(path)) == []


def test_item_and_champion_metadata_use_eligible_items_and_tag_fallbacks(tmp_path: Path) -> None:
    items, names, meraki, ddragon = (tmp_path / name for name in ("items.json", "names.json", "meraki.json", "champion.json"))
    write_json(
        items,
        {
            "data": {
                "1": {"gold": {"total": 2500}, "maps": {"11": True}},
                "2": {"gold": {"total": 2499}, "maps": {"11": True}},
                "3": {"gold": {"total": 3000}, "maps": {"11": True}, "into": [4]},
                "4": {"gold": {"total": 3000}, "maps": {"11": False}},
                "5": {},
            }
        },
    )
    write_json(names, {"ids": {"Wukong": "MonkeyKing", "New": "NewChamp", "Default": "DefaultChamp"}})
    write_json(meraki, {"MonkeyKing": {"roles": ["Fighter", "Fighter"], "attackType": "Melee"}, "Unknown": {}})
    write_json(
        ddragon,
        {
            "data": {
                "MonkeyKing": {"tags": ["Mage"], "stats": {"attackrange": 500}},
                "NewChamp": {"tags": ["Assassin"], "stats": {"attackrange": 350}},
                "DefaultChamp": {},
                "Unknown": {},
            }
        },
    )
    lookup = traits.display_names(names)
    assert traits.legendary_items(items) == {1}
    assert lookup == {"monkeyking": "Wukong", "newchamp": "New", "defaultchamp": "Default"}
    assert traits.champion_tags(lookup, meraki, ddragon) == {
        "Wukong": ["fighter", "melee"],
        "New": ["assassin", "melee"],
        "Default": ["ranged"],
    }
    assert traits.champion_tags(lookup, tmp_path / "missing", tmp_path / "missing2") == {}


def ranked_match(mid: str = "m1") -> dict[str, Any]:
    positions = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]
    challenges = {
        "laningPhaseGoldExpAdvantage": 2,
        "turretPlatesTaken": 3,
        "enemyChampionImmobilizations": 30,
        "effectiveHealAndShielding": 300,
        "damageTakenOnTeamPercentage": 0.3,
        "teamDamagePercentage": 0.2,
        "pickKillWithAlly": 6,
        "killsNearEnemyTurret": 2,
        "skillshotsHit": 90,
    }
    return {
        "id": mid,
        "queue": 420,
        "duration": 1800,
        "participants": [
            {"champion": f"Champ{i}", "pos": positions[i % 5], "team": 100 if i < 5 else 200, "win": i < 5, "ch": challenges}
            for i in range(10)
        ],
    }


def test_participant_features_handles_missing_timeline_invalid_players_and_all_challenges() -> None:
    match = ranked_match()
    assert traits.participant_features({**match, "participants": match["participants"][:9]}, None, set()) == []
    match["participants"][8]["pos"] = "INVALID"
    match["participants"][9]["champion"] = ""
    rows = traits.participant_features(match, None, set())
    assert len(rows) == 8
    top, jungle = rows[:2]
    assert {key: top[key] for key in ("lane", "plates", "cc", "peel", "frontline", "damage", "pick", "dive", "poke")} == {
        "lane": 2,
        "plates": 3,
        "cc": 1,
        "peel": 10,
        "frontline": 0.3,
        "damage": 0.2,
        "pick": 0.2,
        "dive": 2,
        "poke": 3,
    }
    assert "early" not in top and "lane" not in jungle and "plates" not in jungle


def test_timeline_ignores_invalid_positions_bases_and_late_kills() -> None:
    match = ranked_match()
    frames = [{str(i): [1000, 9000] for i in range(1, 11)} for _ in range(26)]
    for frame in frames[3:11]:
        frame["1"] = [None, None]
        frame["2"] = [100, 100]
    events = [
        {"type": "CHAMPION_KILL", "timestamp": 599999, "killerId": 1, "assistingParticipantIds": [2, 0]},
        {"type": "CHAMPION_KILL", "timestamp": 600000, "killerId": 1},
        {"type": "ITEM_PURCHASED", "timestamp": 600000, "participantId": 1, "itemId": 1},
        {"type": "ITEM_PURCHASED", "timestamp": 900000, "participantId": 1, "itemId": 1},
        {"type": "ITEM_PURCHASED", "timestamp": 600000, "participantId": 5, "itemId": 1},
    ]
    rows = traits.participant_features(match, {"frames": frames, "events": events}, {1})
    assert rows[0]["early"] == rows[1]["early"] == 1
    assert rows[0]["spike"] == -10 and "spike" not in rows[4]
    assert "roam" not in rows[0] and "topside" not in rows[1]
    assert rows[0]["split"] == 0


def test_scaling_uses_long_and_short_results_and_low_sample_reference() -> None:
    rows = []
    for champion, long_win in [("Scaler", True), ("Early", False)]:
        rows += [{"champion": champion, "role": "mid", "minutes": 33, "win": long_win, "roam": 1}] * 2
        rows += [{"champion": champion, "role": "mid", "minutes": 25, "win": not long_win, "roam": 1}] * 2
    agg = traits.aggregate(rows)
    table = traits.percentiles(agg)
    assert agg[("Scaler", "mid")]["long"] == (2, 2)
    assert agg[("Scaler", "mid")]["short"] == (0, 2)
    assert table["Scaler"]["mid"]["p"]["scaling"] == 75
    assert table["Early"]["mid"]["p"]["scaling"] == 25
    assert table["Scaler"]["mid"]["p"]["roam"] == 50


def test_build_collects_distinct_games_and_writes_champions_and_tags(tmp_path: Path, monkeypatch: Any) -> None:
    game = ranked_match()
    timeline = {"id": "m1", "frames": [{}] * 4, "events": []}
    write_jsonl(tmp_path / "a_matches.jsonl.gz", [game, game, {**game, "id": "bad", "queue": 450}, {**game, "id": ""}])
    write_jsonl(tmp_path / "a_timelines.jsonl.gz", [timeline])
    write_jsonl(tmp_path / "b_matches.jsonl.gz", [game, {**game, "id": "m2"}])
    names = tmp_path / "names.json"
    meraki = tmp_path / "meraki.json"
    items = tmp_path / "items.json"
    write_json(names, {"ids": {"First": "Champ0", "Unplayed": "Unused"}})
    write_json(meraki, {"Champ0": {"roles": ["Tank"], "attackType": "Melee"}, "Unused": {"roles": ["Mage"]}})
    write_json(items, {"data": {"1": {"gold": {"total": 2500}, "maps": {"11": True}}}})
    read_items, read_names, read_tags = traits.legendary_items, traits.display_names, traits.champion_tags
    monkeypatch.setattr(traits, "legendary_items", lambda: read_items(items))
    monkeypatch.setattr(traits, "display_names", lambda: read_names(names))
    monkeypatch.setattr(traits, "champion_tags", lambda lookup: read_tags(lookup, meraki, tmp_path / "missing"))
    output = tmp_path / "traits.json"
    result = traits.build(output, tmp_path)
    payload = json.loads(output.read_text(encoding="utf-8"))
    assert result["stats"] == {"games": 2, "with_timeline": 1} and result["rows"] == 20
    assert payload["source"]["games"] == 2 and payload["source"]["withTimeline"] == 1
    assert payload["source"]["playerGames"] == 20
    assert payload["champions"]["First"]["tags"] == ["melee", "tank"]
    assert payload["champions"]["First"]["roles"]["top"]["n"] == 2
    assert payload["champions"]["Champ1"]["tags"] == []
    assert payload["champions"]["Unplayed"] == {"tags": ["mage"], "roles": {}}
