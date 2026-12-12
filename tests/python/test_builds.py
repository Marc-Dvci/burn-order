"""A champion's build is read from its finished items, role by role."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from pipeline.builds import MIN_GAMES, builds, item_kinds

ITEMS = """{"data": {
 "1": {"gold": {"total": 3000}, "maps": {"11": true}, "tags": ["SpellDamage", "Health"]},
 "2": {"gold": {"total": 3000}, "maps": {"11": true}, "tags": ["Damage"]},
 "3": {"gold": {"total": 2700}, "maps": {"11": true}, "tags": ["Armor"]},
 "4": {"gold": {"total": 900}, "maps": {"11": true}, "tags": ["Damage"]}
}}"""
KINDS = {1: "ap", 2: "ad", 3: "other"}


def games(champion: str, pos: str, items: list[int], n: int = MIN_GAMES, queue: int = 420) -> list[dict[str, Any]]:
    return [{"queue": queue, "participants": [{"champion": champion, "pos": pos, "items": items}]} for _ in range(n)]


def test_finished_items_are_sorted_by_what_they_give(tmp_path: Path) -> None:
    path = tmp_path / "item.json"
    path.write_text(ITEMS, encoding="utf-8")
    assert item_kinds(path) == KINDS


def test_the_kind_behind_half_the_items_names_the_build_per_role() -> None:
    rows = games("Galio", "MIDDLE", [1, 1, 3]) + games("Galio", "UTILITY", [3, 3, 1]) + games("Varus", "BOTTOM", [2, 2, 1])
    assert builds(rows, KINDS, {}, {}) == {"Galio": {"mid": "ap", "support": "tank"}, "Varus": {"bot": "ad"}}


def test_an_enchanter_in_support_protects_rather_than_kills() -> None:
    tags = {"Karma": ["enchanter", "ranged"]}
    rows = games("karma", "UTILITY", [1]) + games("karma", "MIDDLE", [1])
    assert builds(rows, KINDS, tags, {"karma": "Karma"}) == {"Karma": {"mid": "ap", "support": "support"}}


def test_rare_roles_unfinished_items_and_other_queues_are_left_out() -> None:
    rows = games("Sion", "TOP", [3], n=MIN_GAMES - 1) + games("Jinx", "BOTTOM", [4]) + games("Ahri", "MIDDLE", [1], queue=440)
    assert builds(rows, KINDS, {}, {}) == {}
