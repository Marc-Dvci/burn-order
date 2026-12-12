"""What a champion builds in each role: attack damage, ability power, or neither (tanks and utility supports).

Read from the finished items of the same ranked games as the traits. An item of 2,500 gold or more counts as ability power
when Data Dragon tags it SpellDamage, as attack damage when it carries Damage, CriticalStrike or AttackSpeed, and as neither
otherwise. A champion-role takes the kind that makes up at least half of its finished items. Written to
``src/data/builds.json``; the app shows the mix of a draft ("3 AD, 1 AP, 1 tank"). Usage: python -m pipeline.builds
"""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from pipeline.traits import (
    DDRAGON_CHAMPIONS,
    ITEMS,
    MERAKI,
    POSITION,
    RIOT,
    champion_tags,
    display_names,
    legendary_items,
    read_jsonl,
)

OUT = Path(__file__).resolve().parents[1] / "src" / "data" / "builds.json"
MIN_GAMES = 20
ATTACK = {"Damage", "CriticalStrike", "AttackSpeed"}


def item_kinds(path: Path = ITEMS) -> dict[int, str]:
    """Each finished item as ``ap``, ``ad`` or ``other``."""
    data = json.loads(path.read_text(encoding="utf-8"))["data"]
    kinds = {}
    for item in legendary_items(path):
        tags = set(data[str(item)].get("tags") or [])
        kinds[item] = "ap" if "SpellDamage" in tags else "ad" if tags & ATTACK else "other"
    return kinds


def builds(
    matches: Iterable[dict[str, Any]], kinds: dict[int, str], tags: dict[str, list[str]], names: dict[str, str]
) -> dict[str, dict[str, str]]:
    """Champion -> role -> ``ad``, ``ap`` or ``tank``; an enchanter's ability power protects rather than kills, so it reads ``support``."""
    items: dict[tuple[str, str], Counter[str]] = defaultdict(Counter)
    games: Counter[tuple[str, str]] = Counter()
    for match in matches:
        if match.get("queue") != 420:
            continue
        for p in match.get("participants") or []:
            role = POSITION.get(p.get("pos") or "")
            if not role or not p.get("champion"):
                continue
            key = (names.get(p["champion"].lower(), p["champion"]), role)
            games[key] += 1
            items[key].update(kinds[i] for i in p.get("items") or [] if i in kinds)
    out: dict[str, dict[str, str]] = defaultdict(dict)
    for (champion, role), n in sorted(games.items()):
        total = sum(items[(champion, role)].values())
        if n < MIN_GAMES or not total:
            continue
        kind = next((k for k in ("ad", "ap") if items[(champion, role)][k] * 2 >= total), "tank")
        if role == "support" and "enchanter" in tags.get(champion, []):
            kind = "support"
        out[champion][role] = kind
    return dict(out)


def main() -> None:
    names = display_names()
    seen: set[str] = set()

    def matches() -> Iterable[dict[str, Any]]:
        for path in sorted(RIOT.glob("*matches*.jsonl.gz"), key=str):
            for m in read_jsonl(path):
                if m.get("id") and m["id"] not in seen:
                    seen.add(m["id"])
                    yield m

    table = builds(matches(), item_kinds(), champion_tags(names, MERAKI, DDRAGON_CHAMPIONS), names)
    OUT.write_text(json.dumps(table, separators=(",", ":"), ensure_ascii=False, sort_keys=True), encoding="utf-8")
    print(len(seen), "games", len(table), "champions", Counter(k for roles in table.values() for k in roles.values()))


if __name__ == "__main__":
    main()
