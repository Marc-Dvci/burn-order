"""Every pro draft on Leaguepedia since January 2025 in one small file the browser reads whole.

A game is 57 bytes: its day, series and number, the two teams, who drafted first, who won, the 20 bans and picks in
the order they were made, and the ten players with the champion each one played. The app rebuilds everything it says
about a team as of any day from these rows (``src/core/drafts.ts`` reads them, ``src/core/asof.ts`` and
``src/core/report.ts`` count them), so a series from any league is read the way the showcase is.

Source: Leaguepedia scoreboards and pick-and-ban tables (CC BY-SA 3.0), from ``.cache/bulk/leaguepedia``. Usage:
    python -m pipeline.drafts            # writes public/data/drafts.bin

The file is a little-endian uint32 (the header's length), a JSON header with the dictionaries, and one column per
field, all of it compressed with raw deflate.
"""

from __future__ import annotations

import json
import struct
import zlib
from collections import defaultdict
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from itertools import permutations
from pathlib import Path
from typing import Any

from pipeline.games import ORDER
from pipeline.library import ROLES, latest_date, read_rows, tournament_index
from pipeline.pools import LP_ROLE

ROOT = Path(__file__).resolve().parents[1]
BULK = ROOT / ".cache" / "bulk" / "leaguepedia"
OUT = ROOT / "public" / "data" / "drafts.bin"
EPOCH = date(2025, 1, 1)
NONE = 255
"""A ban that was not made, in a champion column."""
NO_CHAMPION = {"", "None", "Loss of Ban", "Missing Data"}
PERMUTATIONS = list(permutations(range(5)))
"""Which role each of a team's five picks went to, in pick order, as an index into this list."""

Row = dict[str, Any]


@dataclass
class Side:
    """One team in one game: its players and champions by role, and its bans and picks in the order it made them."""

    team: str
    players: list[str]
    champions: list[str]
    bans: list[str | None]
    picks: list[str]


@dataclass
class DraftGame:
    id: str
    match: str
    page: str
    number: int
    day: str
    when: str
    patch: str
    blue_first: bool
    blue_won: bool
    blue: Side
    red: Side
    ordered: bool
    """False when Leaguepedia has the bans and picks but not the order they were made in."""
    sides: tuple[Side, Side] = field(init=False)

    def __post_init__(self) -> None:
        self.sides = (self.blue, self.red)

    @property
    def first(self) -> Side:
        return self.blue if self.blue_first else self.red

    @property
    def second(self) -> Side:
        return self.red if self.blue_first else self.blue

    def actions(self) -> Iterator[tuple[str, Side, str | None]]:
        """The 20 actions in tournament order: (kind, side, champion)."""
        made = {("ban", "F"): 0, ("ban", "S"): 0, ("pick", "F"): 0, ("pick", "S"): 0}
        for kind, who in ORDER:
            side = self.first if who == "F" else self.second
            i = made[(kind, who)]
            made[(kind, who)] += 1
            yield kind, side, side.bans[i] if kind == "ban" else side.picks[i]


def champion(name: str | None) -> str | None:
    text = (name or "").strip()
    return None if text in NO_CHAMPION else text


def five(values: Sequence[str | None]) -> list[str | None]:
    """Five bans, missing ones as None."""
    kept = list(values)[:5]
    return kept + [None] * (5 - len(kept))


def game_number(game_id: str) -> int:
    tail = game_id.rsplit("_", 1)[-1]
    return int(tail) if tail.isdigit() else 0


def read_games(players: Iterable[Row], scoreboards: Iterable[Row], drafts: Iterable[Row]) -> list[DraftGame]:
    """Complete games, oldest first: both line-ups of five with their champions, a scoreboard and a result.

    A team renamed during the season can carry two names in two tables, so the tables are matched by side and by
    champions; the name kept is the one the players' rows carry.
    """
    line: dict[str, dict[str, dict[str, tuple[str, str]]]] = defaultdict(lambda: defaultdict(dict))
    named: dict[tuple[str, str], tuple[str, bool]] = {}
    for r in players:
        role, pick = LP_ROLE.get(r.get("Role") or ""), champion(r.get("Champion"))
        if role and pick and r.get("Link") and r.get("Team") and r.get("Side") in ("1", "2"):
            line[r["GameId"]][r["Side"]][role] = (r["Link"].strip(), pick)
            named[r["GameId"], r["Side"]] = (r["Team"], r.get("PlayerWin") == "Yes")
    order = {r["GameId"]: r for r in drafts}
    out: list[DraftGame] = []
    for g in scoreboards:
        sides = line.get(g["GameId"], {})
        if any(len(sides.get(n, {})) != 5 for n in ("1", "2")):
            continue
        (blue, blue_won), (red, red_won) = named[g["GameId"], "1"], named[g["GameId"], "2"]
        if blue == red or blue_won == red_won:
            continue
        made = order.get(g["GameId"])
        champions = {n: [sides[n][role][1] for role in ROLES] for n in ("1", "2")}
        drafted = {slot: [champion((made or {}).get(f"Team{slot}Pick{i}")) for i in range(1, 6)] for slot in ("1", "2")}
        # which of the draft table's teams is on each side: the one with its five champions
        slot_of = {
            n: next((s for s in ("1", "2") if sorted(c or "" for c in drafted[s]) == sorted(champions[n])), None)
            for n in ("1", "2")
        }
        known = made is not None and None not in slot_of.values()
        built: dict[str, Side] = {}
        for n, team in (("1", blue), ("2", red)):
            bans = five([champion(b) for b in (g.get(f"Team{n}Bans") or "").split(",")])
            picks = list(champions[n])
            if known and made is not None:
                picks = [c for c in drafted[slot_of[n] or "1"] if c]
                bans = [champion(made.get(f"Team{slot_of[n]}Ban{i}")) for i in range(1, 6)]
            played: list[str] = []
            for name in picks:
                if name is not None:
                    played.append(name)
            built[n] = Side(team, [sides[n][role][0] for role in ROLES], champions[n], bans, played)
        when = g["DateTime UTC"]
        out.append(
            DraftGame(
                id=g["GameId"],
                match=g["MatchId"],
                page=g.get("OverviewPage") or "",
                number=game_number(g["GameId"]),
                day=when[:10],
                when=when,
                patch=g.get("Patch") or "",
                blue_first=slot_of["1"] == "1" if known else True,
                blue_won=blue_won,
                blue=built["1"],
                red=built["2"],
                ordered=known,
            )
        )
    return sorted(out, key=lambda x: (x.when, x.match, x.number))


def load(bulk: Path = BULK) -> list[DraftGame]:
    return read_games(
        read_rows(bulk / "ScoreboardPlayers.jsonl"),
        read_rows(bulk / "ScoreboardGames.jsonl"),
        read_rows(bulk / "PicksAndBansS7.jsonl"),
    )


def index(values: Iterable[str]) -> tuple[list[str], dict[str, int]]:
    """A dictionary of strings, most used first, so the common ones compress best."""
    count: dict[str, int] = defaultdict(int)
    for v in values:
        count[v] += 1
    ordered = sorted(count, key=lambda name: (-count[name], name))
    return ordered, {name: i for i, name in enumerate(ordered)}


def suffix(game: DraftGame) -> str:
    """A match id without its page, which the event column holds: 'Week 1_2' for 'LFL/2025 Season/Spring Season_Week 1_2'."""
    return game.match[len(game.page) :] if game.match.startswith(game.page) else "=" + game.match


def role_order(side: Side) -> int:
    """Which role each pick went to, as an index into PERMUTATIONS."""
    return PERMUTATIONS.index(tuple(side.champions.index(c) for c in side.picks))


def pack(games: Sequence[DraftGame], tournaments: Iterable[Row], as_of: str) -> bytes:
    """The file's bytes before compression."""
    champions = sorted({c for g in games for s in g.sides for c in (*s.champions, *(b for b in s.bans if b))})
    champion_at = {c: i for i, c in enumerate(champions)}
    if len(champions) >= NONE:
        raise ValueError("too many champions for one byte")
    teams, team_at = index(s.team for g in games for s in g.sides)
    links, link_at = index(p for g in games for s in g.sides for p in s.players)
    pages, page_at = index(g.page for g in games)
    patches, patch_at = index(g.patch for g in games)
    matches, match_at = index(suffix(g) for g in games)
    leagues = tournament_index(tournaments)
    header = {
        "asOf": as_of,
        "epoch": EPOCH.isoformat(),
        "source": "Leaguepedia scoreboards and pick-and-ban tables (CC BY-SA 3.0)",
        "games": len(games),
        "champions": champions,
        "teams": teams,
        "players": links,
        "pages": pages,
        # page -> league, region and tournament level, for a team's home league
        "leagues": [list(leagues.get(p, (p.split("/")[0], "", ""))) for p in pages],
        "patches": patches,
        "matches": matches,
    }
    text = json.dumps(header, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    u16: list[list[int]] = [
        [(date.fromisoformat(g.day) - EPOCH).days for g in games],
        [page_at[g.page] for g in games],
        [match_at[suffix(g)] for g in games],
        [team_at[g.blue.team] for g in games],
        [team_at[g.red.team] for g in games],
        *[[link_at[side(g).players[i]] for g in games] for side in (blue_of, red_of) for i in range(5)],
    ]
    u8: list[list[int]] = [
        [g.number for g in games],
        [patch_at[g.patch] for g in games],
        [int(g.blue_first) | int(g.blue_won) << 1 | int(g.ordered) << 2 for g in games],
        *[[ban_code(side(g).bans[i], champion_at) for g in games] for side in (first_of, second_of) for i in range(5)],
        *[[champion_at[side(g).picks[i]] for g in games] for side in (first_of, second_of) for i in range(5)],
        [role_order(g.first) for g in games],
        [role_order(g.second) for g in games],
    ]
    body = b"".join(struct.pack(f"<{len(c)}H", *c) for c in u16) + b"".join(bytes(c) for c in u8)
    return struct.pack("<I", len(text)) + text + body


def ban_code(name: str | None, at: Mapping[str, int]) -> int:
    return NONE if name is None else at[name]


def blue_of(g: DraftGame) -> Side:
    return g.blue


def red_of(g: DraftGame) -> Side:
    return g.red


def first_of(g: DraftGame) -> Side:
    return g.first


def second_of(g: DraftGame) -> Side:
    return g.second


def compress(data: bytes) -> bytes:
    """Raw deflate, which every browser's DecompressionStream reads."""
    stream = zlib.compressobj(9, zlib.DEFLATED, -15)
    return stream.compress(data) + stream.flush()


def unpack(blob: bytes) -> tuple[dict[str, Any], dict[str, list[int]]]:
    """The header and the columns again: the reader the browser mirrors, kept here for the round-trip test."""
    data = zlib.decompress(blob, -15)
    (size,) = struct.unpack_from("<I", data)
    header = json.loads(data[4 : 4 + size].decode("utf-8"))
    n, at = header["games"], 4 + size
    names16 = ["day", "page", "match", "blue", "red", *[f"{s}{r}" for s in ("blue", "red") for r in ROLES]]
    names8 = [
        "number",
        "patch",
        "flags",
        *[f"{k}{w}{i}" for k in ("ban", "pick") for w in "FS" for i in range(5)],
        "rolesF",
        "rolesS",
    ]
    columns: dict[str, list[int]] = {}
    for name in names16:
        columns[name] = list(struct.unpack_from(f"<{n}H", data, at))
        at += 2 * n
    for name in names8:
        columns[name] = list(data[at : at + n])
        at += n
    return header, columns


def main() -> None:
    games = load()
    as_of = (date.fromisoformat(latest_date(read_rows(BULK / "ScoreboardGames.jsonl"))) + timedelta(days=1)).isoformat()
    blob = compress(pack(games, read_rows(BULK / "Tournaments.jsonl"), as_of))
    OUT.write_bytes(blob)
    known = sum(g.ordered for g in games)
    print(f"{OUT.name}: {len(games)} games ({known} with the order of the draft), {len(blob) / 1024:.0f} KB, to {as_of}")


if __name__ == "__main__":
    main()
