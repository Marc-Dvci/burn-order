"""Champion plan traits measured from high-elo ranked solo queue (Riot match and timeline data).

Each trait describes what a champion does in a role, measured over thousands of games, so a
plan requirement such as "a mid who roams" or "a support who peels" rests on behaviour rather
than on a label. The app reads percentiles within the role (0 to 100), shrunk towards the role
average when a champion has few games.

Inputs (gitignored, see docs/DATA.md): ``.cache/bulk/riot/*matches*.jsonl.gz`` and the matching
``*timelines*.jsonl.gz`` written by the bulk pulls. Output: ``src/data/traits.json``.
"""

from __future__ import annotations

import gzip
import json
import math
import zlib
from collections import defaultdict
from collections.abc import Iterator
from pathlib import Path
from typing import Any

from pipeline.rift import half, territory, zone

ROOT = Path(__file__).resolve().parents[1]
RIOT = ROOT / ".cache" / "bulk" / "riot"
ITEMS = ROOT / ".cache" / "review-2026-12-10" / "item.json"
OUT = ROOT / "src" / "data" / "traits.json"
DDRAGON = ROOT / "src" / "data" / "ddragon.json"
MERAKI = ROOT / ".cache" / "bulk" / "meraki" / "champions.json"
DDRAGON_CHAMPIONS = ROOT / ".cache" / "review-2026-12-10" / "champion.json"

POSITION = {"TOP": "top", "JUNGLE": "jungle", "MIDDLE": "mid", "BOTTOM": "bot", "UTILITY": "support"}
OWN_LANE = {"top": "top-lane", "mid": "mid-lane", "bot": "bot-lane", "support": "bot-lane"}
MIN_GAME_S = 900
SHRINK = 40  # games of pseudo-evidence at the role average
REFERENCE_N = 40  # champion-roles with at least this many games define the percentile scale

# id, label, roles it is measured for, what a high value means
TRAITS: list[dict[str, Any]] = [
    {"id": "roam", "label": "Leaves lane to roam, 3:00 to 10:00", "roles": ["top", "mid", "bot", "support"]},
    {"id": "topside", "label": "Jungler on the top half, 3:00 to 10:00", "roles": ["jungle"]},
    {"id": "invade", "label": "Jungler in enemy territory, 3:00 to 10:00", "roles": ["jungle"]},
    {"id": "early", "label": "Kills and assists before 10:00", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "lane", "label": "Wins lane (gold and XP lead at 14:00)", "roles": ["top", "mid", "bot", "support"]},
    {"id": "plates", "label": "Turret plates taken", "roles": ["top", "mid", "bot", "support"]},
    {"id": "split", "label": "Side lane alone, 14:00 to 25:00", "roles": ["top", "mid", "bot", "jungle"]},
    {"id": "cc", "label": "Crowd control on enemies per minute", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "peel", "label": "Healing and shielding on allies per minute", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "frontline", "label": "Share of the team's damage taken", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "damage", "label": "Share of the team's damage to champions", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "pick", "label": "Kills set up with an ally (picks) per minute", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "dive", "label": "Kills near the enemy's turrets", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "poke", "label": "Skill shots landed per minute", "roles": ["top", "jungle", "mid", "bot", "support"]},
    {"id": "spike", "label": "Early first legendary item (minutes, inverted)", "roles": ["top", "jungle", "mid", "bot"]},
    {
        "id": "scaling",
        "label": "Wins more of the long games (over 32 min) than of the short ones (under 26)",
        "roles": ["top", "jungle", "mid", "bot", "support"],
    },
]


def legendary_items(path: Path = ITEMS) -> set[int]:
    """Finished Summoner's Rift items of 2,500 gold or more: the first one marks a power spike."""
    data = json.loads(path.read_text(encoding="utf-8"))["data"]
    out = set()
    for key, item in data.items():
        if item.get("gold", {}).get("total", 0) >= 2500 and not item.get("into") and item.get("maps", {}).get("11", False):
            out.add(int(key))
    return out


def read_jsonl(path: Path) -> Iterator[dict[str, Any]]:
    """Yield records, stopping cleanly at a member another process is still writing."""
    try:
        with gzip.open(path, "rt", encoding="utf-8") as handle:
            for line in handle:
                try:
                    yield json.loads(line)
                except ValueError:
                    return
    except (EOFError, zlib.error, gzip.BadGzipFile):
        return


def distance(a: list[float], b: list[float]) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def participant_features(match: dict[str, Any], timeline: dict[str, Any] | None, big: set[int]) -> list[dict[str, Any]]:
    """One row per player of a ranked game: champion, role, win, and every measured trait value."""
    duration = match.get("duration") or 0
    if match.get("queue") != 420 or duration < MIN_GAME_S:
        return []
    minutes = duration / 60
    players = match["participants"]
    if len(players) != 10:
        return []
    frames = (timeline or {}).get("frames") or []
    events = (timeline or {}).get("events") or []
    early_takedowns: dict[str, int] = defaultdict(int)
    first_big: dict[str, float] = {}
    for e in events:
        if e.get("type") == "CHAMPION_KILL" and e.get("timestamp", 0) < 600_000:
            for pid in [e.get("killerId"), *(e.get("assistingParticipantIds") or [])]:
                if pid:
                    early_takedowns[str(pid)] += 1
        elif e.get("type") == "ITEM_PURCHASED" and e.get("itemId") in big:
            pid = str(e.get("participantId"))
            first_big.setdefault(pid, e.get("timestamp", 0) / 1000)
    rows = []
    for i, p in enumerate(players):
        role = POSITION.get(p.get("pos") or "")
        champion = p.get("champion")
        if not role or not champion:
            continue
        pid = str(i + 1)
        side = "blue" if p.get("team") == 100 else "red"
        ch = p.get("ch") or {}
        row: dict[str, Any] = {"champion": champion, "role": role, "win": bool(p.get("win")), "minutes": minutes}
        if frames:
            out = seen = top = enemy = 0
            for f in frames[3:11]:
                pos = f.get(pid)
                if not pos or pos[0] is None:
                    continue
                z = zone(pos[0], pos[1])
                if z in ("blue-base", "red-base"):
                    continue
                seen += 1
                if role == "jungle":
                    top += half(pos[0], pos[1]) == "top"
                    enemy += territory(pos[0], pos[1]) != side
                else:
                    out += z != OWN_LANE[role]
            if seen >= 4:
                if role == "jungle":
                    row["topside"] = top / seen
                    row["invade"] = enemy / seen
                else:
                    row["roam"] = out / seen
            if role != "support" and len(frames) > 15:
                allies = [str(j + 1) for j, q in enumerate(players) if q.get("team") == p.get("team") and j != i]
                alone = n = 0
                for f in frames[14:26]:
                    pos = f.get(pid)
                    if not pos or pos[0] is None:
                        continue
                    z = zone(pos[0], pos[1])
                    if z in ("blue-base", "red-base"):
                        continue
                    n += 1
                    if z in ("top-lane", "bot-lane") and territory(pos[0], pos[1]) != side:
                        far = sum(1 for a in allies if f.get(a) and f[a][0] is not None and distance(pos, f[a]) > 5000)
                        alone += far >= 3
                if n >= 6:
                    row["split"] = alone / n
            row["early"] = early_takedowns.get(pid, 0)
            if pid in first_big and role != "support":
                row["spike"] = -first_big[pid] / 60
        if "laningPhaseGoldExpAdvantage" in ch and role != "jungle":
            row["lane"] = ch["laningPhaseGoldExpAdvantage"]
        if "turretPlatesTaken" in ch and role != "jungle":
            row["plates"] = ch["turretPlatesTaken"]
        if "enemyChampionImmobilizations" in ch:
            row["cc"] = ch["enemyChampionImmobilizations"] / minutes
        if "effectiveHealAndShielding" in ch:
            row["peel"] = ch["effectiveHealAndShielding"] / minutes
        if "damageTakenOnTeamPercentage" in ch:
            row["frontline"] = ch["damageTakenOnTeamPercentage"]
        if "teamDamagePercentage" in ch:
            row["damage"] = ch["teamDamagePercentage"]
        if "pickKillWithAlly" in ch:
            row["pick"] = ch["pickKillWithAlly"] / minutes
        if "killsNearEnemyTurret" in ch:
            row["dive"] = ch["killsNearEnemyTurret"]
        if "skillshotsHit" in ch:
            row["poke"] = ch["skillshotsHit"] / minutes
        rows.append(row)
    return rows


def sources(riot: Path = RIOT) -> list[tuple[Path, Path]]:
    """Pairs of match and timeline files: pros' ranked games and the high-elo corpora."""
    pairs = []
    for mpath in sorted(riot.glob("*matches*.jsonl.gz")):
        tpath = mpath.with_name(mpath.name.replace("matches", "timelines"))
        pairs.append((mpath, tpath))
    return pairs


CHALLENGES = (
    "laningPhaseGoldExpAdvantage",
    "turretPlatesTaken",
    "enemyChampionImmobilizations",
    "effectiveHealAndShielding",
    "damageTakenOnTeamPercentage",
    "teamDamagePercentage",
    "pickKillWithAlly",
    "killsNearEnemyTurret",
    "skillshotsHit",
)


def slim(match: dict[str, Any]) -> dict[str, Any]:
    """A match reduced to the fields the traits read, so a region's games fit in memory."""
    players = [
        {
            "pos": p.get("pos"),
            "champion": p.get("champion"),
            "team": p.get("team"),
            "win": p.get("win"),
            "ch": {k: v for k, v in (p.get("ch") or {}).items() if k in CHALLENGES},
        }
        for p in match["participants"]
    ]
    return {"queue": match.get("queue"), "duration": match.get("duration"), "participants": players}


def collect(riot: Path = RIOT, big: set[int] | None = None) -> tuple[list[dict[str, Any]], dict[str, int]]:
    """Every player row of every distinct ranked game. Timelines are read one at a time and dropped."""
    items: set[int] = big if big is not None else legendary_items()
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    stats = {"games": 0, "with_timeline": 0}

    def add(game: dict[str, Any], timeline: dict[str, Any] | None) -> None:
        got = participant_features(game, timeline, items)
        if got:
            stats["games"] += 1
            stats["with_timeline"] += timeline is not None
            rows.extend(got)

    for mpath, tpath in sources(riot):
        waiting: dict[str, dict[str, Any]] = {}
        for m in read_jsonl(mpath):
            mid = m.get("id")
            if mid and mid not in seen:
                seen.add(mid)
                waiting[mid] = slim(m)
        for t in read_jsonl(tpath) if tpath.exists() else ():
            match = waiting.pop(t["id"], None)
            if match is not None:
                add(match, t)
        for match in waiting.values():
            add(match, None)
    return rows, stats


def aggregate(rows: list[dict[str, Any]]) -> dict[tuple[str, str], dict[str, Any]]:
    """Mean of each trait per champion and role, with the number of games behind it."""
    sums: dict[tuple[str, str], dict[str, list[float]]] = defaultdict(lambda: defaultdict(lambda: [0.0, 0.0]))
    games: dict[tuple[str, str], int] = defaultdict(int)
    for r in rows:
        key = (r["champion"], r["role"])
        games[key] += 1
        for trait in TRAITS:
            v = r.get(trait["id"])
            if v is not None and r["role"] in trait["roles"]:
                acc = sums[key][trait["id"]]
                acc[0] += v
                acc[1] += 1
        # scaling: win rate in long games minus short games, kept as two tallies
        bucket = "long" if r["minutes"] > 32 else "short" if r["minutes"] < 26 else None
        if bucket:
            acc = sums[key][f"win_{bucket}"]
            acc[0] += r["win"]
            acc[1] += 1
    out = {}
    for key, n in games.items():
        means = {t: s / c for t, (s, c) in sums[key].items() if c and not t.startswith("win_")}
        counts = {t: int(c) for t, (s, c) in sums[key].items() if c and not t.startswith("win_")}
        long_, short = sums[key].get("win_long"), sums[key].get("win_short")
        out[key] = {
            "n": n,
            "mean": means,
            "count": counts,
            "long": tuple(long_) if long_ else (0.0, 0.0),
            "short": tuple(short) if short else (0.0, 0.0),
        }
    return out


def percentiles(agg: dict[tuple[str, str], dict[str, Any]]) -> dict[str, dict[str, dict[str, Any]]]:
    """Shrink each champion-role towards its role average, then rank it among well-sampled peers."""
    by_role: dict[str, list[tuple[str, str]]] = defaultdict(list)
    for key in agg:
        by_role[key[1]].append(key)
    table: dict[str, dict[str, dict[str, Any]]] = defaultdict(dict)
    for role, keys in by_role.items():
        values: dict[str, dict[tuple[str, str], float]] = defaultdict(dict)
        for trait in TRAITS:
            t = trait["id"]
            if role not in trait["roles"]:
                continue
            if t == "scaling":
                lw = sum(agg[k]["long"][0] for k in keys)
                ln = sum(agg[k]["long"][1] for k in keys)
                sw = sum(agg[k]["short"][0] for k in keys)
                sn = sum(agg[k]["short"][1] for k in keys)
                base_long, base_short = (lw / ln if ln else 0.5), (sw / sn if sn else 0.5)
                for k in keys:
                    (w1, n1), (w0, n0) = agg[k]["long"], agg[k]["short"]
                    values[t][k] = (w1 + SHRINK / 2 * base_long) / (n1 + SHRINK / 2) - (w0 + SHRINK / 2 * base_short) / (
                        n0 + SHRINK / 2
                    )
                continue
            total = sum(agg[k]["mean"].get(t, 0) * agg[k]["count"].get(t, 0) for k in keys)
            count = sum(agg[k]["count"].get(t, 0) for k in keys)
            if not count:
                continue
            base = total / count
            for k in keys:
                c = agg[k]["count"].get(t, 0)
                values[t][k] = (agg[k]["mean"].get(t, base) * c + base * SHRINK) / (c + SHRINK)
        for t, vals in values.items():
            reference = sorted(v for k, v in vals.items() if agg[k]["n"] >= REFERENCE_N) or sorted(vals.values())
            for k, v in vals.items():
                below = sum(1 for r in reference if r < v) + 0.5 * sum(1 for r in reference if r == v)
                entry = table[k[0]].setdefault(role, {"n": agg[k]["n"], "p": {}, "raw": {}})
                entry["p"][t] = round(100 * below / len(reference))
                entry["raw"][t] = round(v, 4)
    return table


def display_names(path: Path = DDRAGON) -> dict[str, str]:
    """Riot's internal champion ids (MonkeyKing, FiddleSticks) to the names coaches read (Wukong)."""
    ids = json.loads(path.read_text(encoding="utf-8"))["ids"]
    return {riot_id.lower(): name for name, riot_id in ids.items()}


def champion_tags(names: dict[str, str], meraki: Path = MERAKI, ddragon: Path = DDRAGON_CHAMPIONS) -> dict[str, list[str]]:
    """Class and subclass tags (Meraki lolstaticdata, MIT) and melee or ranged, by display name.

    Champions newer than the Meraki file fall back to Data Dragon's classes and attack range.
    """
    out: dict[str, list[str]] = {}
    if meraki.exists():
        for riot_id, c in json.loads(meraki.read_text(encoding="utf-8")).items():
            name = names.get(riot_id.lower())
            if name:
                out[name] = sorted({r.lower() for r in c.get("roles") or []} | {(c.get("attackType") or "").lower()} - {""})
    if ddragon.exists():
        for riot_id, c in json.loads(ddragon.read_text(encoding="utf-8"))["data"].items():
            name = names.get(riot_id.lower())
            if name and name not in out:
                melee = (c.get("stats") or {}).get("attackrange", 500) <= 350
                out[name] = sorted({t.lower() for t in c.get("tags") or []} | {"melee" if melee else "ranged"})
    return out


def build(out: Path = OUT, riot: Path = RIOT) -> dict[str, Any]:
    rows, stats = collect(riot)
    agg = aggregate(rows)
    table = percentiles(agg)
    names = display_names()
    tags = champion_tags(names)
    champions = {}
    for riot_id, roles in sorted(table.items()):
        name = names.get(riot_id.lower(), riot_id)
        champions[name] = {
            "tags": tags.get(name, []),
            "roles": {role: {"n": e["n"], "p": e["p"]} for role, e in sorted(roles.items())},
        }
    for name, t in tags.items():
        champions.setdefault(name, {"tags": t, "roles": {}})
    payload = {
        "source": {
            "provider": "Riot Games API, ranked solo queue (Challenger, Grandmaster and pros' accounts)",
            "games": stats["games"],
            "withTimeline": stats["with_timeline"],
            "playerGames": len(rows),
            "period": "March to October 2026",
            "tags": "Meraki Analytics lolstaticdata (MIT) and Riot Data Dragon",
        },
        "traits": [{k: t[k] for k in ("id", "label", "roles")} for t in TRAITS],
        "champions": dict(sorted(champions.items())),
    }
    out.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    return {"stats": stats, "rows": len(rows), "table": table, "agg": agg}


if __name__ == "__main__":
    result = build()
    print(result["stats"], "player rows", result["rows"], "champions", len(result["table"]))
