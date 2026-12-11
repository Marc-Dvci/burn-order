"""Champion traits from ranked games, and player pools as of a date."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

from pipeline.pools import habits, player_key, pool
from pipeline.traits import aggregate, collect, participant_features, percentiles, read_jsonl

POS = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]
# minute positions: blue (team 100) bottom-left, red (team 200) top-right
LANE_SPOT = {
    "TOP": (1_000, 9_000),
    "JUNGLE": (3_800, 7_900),
    "MIDDLE": (6_500, 6_600),
    "BOTTOM": (9_000, 1_000),
    "UTILITY": (9_200, 1_200),
}
RED_SPOT = {
    "TOP": (6_000, 14_000),
    "JUNGLE": (11_000, 7_000),
    "MIDDLE": (8_400, 8_300),
    "BOTTOM": (14_000, 6_000),
    "UTILITY": (13_800, 6_200),
}


def match(
    champions: list[str], minutes: int = 30, blue_wins: bool = True, mid_roams: bool = False
) -> tuple[dict[str, Any], dict[str, Any]]:
    """A ranked game and its timeline: ten players standing in lane, the blue mid optionally roaming."""
    parts = []
    for i, champ in enumerate(champions):
        team = 100 if i < 5 else 200
        parts.append(
            {
                "puuid": f"p{i}",
                "champion": champ,
                "pos": POS[i % 5],
                "team": team,
                "win": (team == 100) == blue_wins,
                "ch": {
                    "enemyChampionImmobilizations": 30 if i == 4 else 3,
                    "effectiveHealAndShielding": 9000 if i == 9 else 0,
                    "damageTakenOnTeamPercentage": 0.3 if i % 5 == 0 else 0.15,
                    "laningPhaseGoldExpAdvantage": int(i < 5),
                },
            }
        )
    frames = []
    for minute in range(minutes + 1):
        frame = {}
        for i in range(10):
            spot = (LANE_SPOT if i < 5 else RED_SPOT)[POS[i % 5]]
            if i == 2 and mid_roams and 3 <= minute <= 10:
                spot = (1_000, 9_000)  # in the top lane
            if i == 0 and 14 <= minute <= 25:
                spot = (5_000, 14_200)  # blue top alone in the red side of the top lane
            frame[str(i + 1)] = [spot[0], spot[1], 0, 0, 0, 0]
        frames.append(frame)
    events = [
        {"type": "CHAMPION_KILL", "timestamp": 300_000, "killerId": 2, "assistingParticipantIds": [3]},
        {"type": "ITEM_PURCHASED", "timestamp": 600_000, "participantId": 4, "itemId": 3031},
    ]
    m = {"id": f"KR_{'_'.join(champions)}_{minutes}", "queue": 420, "duration": minutes * 60, "participants": parts}
    return m, {"id": m["id"], "frames": frames, "events": events}


BLUE = ["Gnar", "Lee Sin", "Ahri", "Jhin", "Nautilus"]
RED = ["Sion", "Sejuani", "Azir", "Ezreal", "Soraka"]


def test_participant_features_read_positions_events_and_challenges() -> None:
    m, t = match(BLUE + RED, mid_roams=True)
    rows = {r["champion"]: r for r in participant_features(m, t, big={3031})}
    assert rows["Ahri"]["roam"] == 1.0 and rows["Azir"]["roam"] == 0.0
    assert rows["Lee Sin"]["early"] == 1 and rows["Ahri"]["early"] == 1 and rows["Gnar"]["early"] == 0
    assert rows["Lee Sin"]["topside"] == 1.0 and rows["Lee Sin"]["invade"] == 0.0
    assert rows["Gnar"]["split"] == 1.0 and rows["Sion"]["split"] == 0.0
    assert rows["Jhin"]["spike"] == -10.0
    assert rows["Nautilus"]["cc"] == 1.0 and rows["Soraka"]["peel"] == 300.0
    assert "lane" not in rows["Lee Sin"] and rows["Gnar"]["lane"] == 1


def test_remakes_and_other_queues_are_skipped() -> None:
    m, t = match(BLUE + RED, minutes=10)
    assert participant_features(m, t, big=set()) == []
    m, t = match(BLUE + RED)
    assert participant_features({**m, "queue": 450}, t, big=set()) == []


def test_percentiles_rank_within_the_role_and_shrink_small_samples() -> None:
    rows = []
    for _ in range(60):
        m, t = match(BLUE + RED, mid_roams=True)
        rows += participant_features(m, t, big=set())
    for _ in range(3):
        m, t = match(["Gnar", "Lee Sin", "Zed", "Jhin", "Nautilus"] + RED, mid_roams=True)
        rows += [r for r in participant_features(m, t, big=set()) if r["champion"] == "Zed"]
    table = percentiles(aggregate(rows))
    assert table["Ahri"]["mid"]["p"]["roam"] > table["Azir"]["mid"]["p"]["roam"]
    # Zed roamed every game but has 3 games: shrunk towards the mid average, below Ahri
    assert table["Azir"]["mid"]["raw"]["roam"] < table["Zed"]["mid"]["raw"]["roam"] < table["Ahri"]["mid"]["raw"]["roam"]
    # scaling: blue won every 30-minute game, but no game is long or short, so all sit at the role average
    assert table["Gnar"]["top"]["raw"]["scaling"] == table["Sion"]["top"]["raw"]["scaling"]


def test_collect_reads_files_once_and_stops_at_a_cut_off_member(tmp_path: Path) -> None:
    m, t = match(BLUE + RED)
    with gzip.open(tmp_path / "corpus_kr_matches.jsonl.gz", "wt", encoding="utf-8") as h:
        h.write(json.dumps(m) + "\n" + json.dumps(m) + "\n")
    with gzip.open(tmp_path / "corpus_kr_timelines.jsonl.gz", "wt", encoding="utf-8") as h:
        h.write(json.dumps(t) + "\n")
    rows, stats = collect(tmp_path, big=set())
    assert stats == {"games": 1, "with_timeline": 1} and len(rows) == 10
    raw = (tmp_path / "corpus_kr_matches.jsonl.gz").read_bytes()
    (tmp_path / "cut.jsonl.gz").write_bytes(raw[: len(raw) // 2])
    assert len(list(read_jsonl(tmp_path / "cut.jsonl.gz"))) <= 2


def test_pool_counts_stage_games_in_the_year_and_solo_queue_in_sixty_days() -> None:
    stage = {
        "quad": [
            ("2026-05-01", "mid", "Azir", True),
            ("2026-04-01", "mid", "Azir", False),
            ("2025-01-01", "mid", "Zoe", True),
            ("2026-05-02", "top", "Gnar", True),
            ("2026-06-01", "mid", "Ahri", True),
        ]
    }
    soloq = {
        "quad": [("2026-05-10", "mid", "Akali")] * 3 + [("2026-01-10", "mid", "Ryze")] * 5 + [("2026-05-11", "mid", "Sylas")] * 2
    }
    assert pool("Quad (Soon-hyung Kim)", "mid", "2026-05-23", stage, soloq) == [["Azir", 2, 0], ["Akali", 0, 3]]
    # no Leaguepedia row under the name: GRID games stand in
    assert pool("Newcomer", "mid", "2026-05-23", stage, soloq, [("2026-05-01", "mid", "Orianna")]) == [["Orianna", 1, 0]]
    # nothing in this role: what the player has played anywhere
    assert pool("Quad", "jungle", "2026-05-23", stage, {}) == [["Azir", 2, 0], ["Gnar", 1, 0]]
    assert player_key("Quad (Soon-hyung Kim)") == "quad"


def test_habits_share_drafts_by_plan_for_games_one_two_and_three_to_five() -> None:
    def game(number: int, champs: list[str]) -> dict[str, Any]:
        roles = ["top", "jungle", "mid", "bot", "support"]
        ids = [f"{number}-{i}" for i in range(5)]
        return {
            "number": number,
            "teams": ["A"],
            "roles": dict(zip(ids, roles, strict=True)),
            "champion_of": dict(zip(ids, champs, strict=True)),
            "team_of": dict.fromkeys(ids, "A"),
        }

    out = habits(
        [game(1, ["Gnar", "Lee Sin", "Ahri", "Jhin", "Nautilus"]), game(3, ["Sion", "Sejuani", "Azir", "Ezreal", "Soraka"])],
        ["A"],
    )
    assert out["A"]["early"]["n"] == 1 and out["A"]["late"]["n"] == 1
    assert set(out["A"]["early"]["share"]) == set(out["league"]["late"]["share"])
    assert all(0 <= v <= 1 for v in out["A"]["early"]["share"].values())
