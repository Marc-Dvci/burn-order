"""The league library: every team with at least ten stage games in the 365 days before a date, with its five players
and their champion pools, so a coach can pick any of them as an opponent.

Source: Leaguepedia scoreboards (CC BY-SA 3.0), read from ``.cache/bulk/leaguepedia``. Each team's roster is its players
in its most recent game of the window, one per role; each player's pool is their champions in that role across all
teams. The result is written to ``tests/fixtures/library.json`` by ``python -m pipeline.library [--as-of YYYY-MM-DD]``: the browser counts the same
library from the draft file (``src/core/library.ts``), and a test holds the two equal.
"""

from __future__ import annotations

import argparse
import json
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Iterator, Mapping
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from pipeline.pools import LP_ROLE, STAGE_DAYS, player_key

ROOT = Path(__file__).resolve().parents[1]
BULK = ROOT / ".cache" / "bulk" / "leaguepedia"
DEFAULT_OUT = ROOT / "tests" / "fixtures" / "library.json"
ROLES = ("top", "jungle", "mid", "bot", "support")
MIN_GAMES = 10
POOL_CAP = 20
SOURCE = "Leaguepedia scoreboards (CC BY-SA 3.0), stage games in the {days} days before {as_of}"

Row = dict[str, Any]


def read_rows(path: Path) -> Iterator[Row]:
    """Yield the JSON objects of a jsonl file, one per line, streaming."""
    with path.open(encoding="utf-8") as handle:
        for line in handle:
            if line.strip():
                yield json.loads(line)


def read_tournaments(path: Path) -> list[Row]:
    """All tournament rows (the file is small)."""
    return list(read_rows(path))


def latest_date(rows: Iterable[Row]) -> str:
    """The latest game date (YYYY-MM-DD) among the scoreboard rows."""
    return str(max(row["DateTime UTC"][:10] for row in rows))


def day_after(day: str) -> str:
    """The calendar day after a YYYY-MM-DD date."""
    return (date.fromisoformat(day) + timedelta(days=1)).isoformat()


def display_name(link: str) -> str:
    """A player's name without the disambiguation suffix: 'Faker (Lee Sang-hyeok)' gives 'Faker'."""
    return link.split(" (")[0].strip()


def slugify(name: str) -> str:
    """Lower-case slug of a team name: every run of non-alphanumerics becomes one '-'."""
    return re.sub(r"[\W_]+", "-", name.lower()).strip("-") or "team"


def name_order(name: str) -> tuple[str, str]:
    """Case-insensitive name order, with the exact name as the tie-break."""
    return name.casefold(), name


def team_ids(names: Iterable[str]) -> dict[str, str]:
    """Team name -> 'lp:<slug>'. Teams whose slugs collide get -2, -3, ... in name order; the first keeps the plain slug."""
    groups: defaultdict[str, list[str]] = defaultdict(list)
    for name in names:
        groups["lp:" + slugify(name)].append(name)
    ids: dict[str, str] = {}
    taken: set[str] = set()
    for base, members in groups.items():
        if len(members) == 1:
            ids[members[0]] = base
            taken.add(base)
    for base in sorted(groups):
        if len(groups[base]) == 1:
            continue
        for name in sorted(groups[base], key=name_order):
            n, cand = 1, base
            while cand in taken:
                n += 1
                cand = f"{base}-{n}"
            ids[name] = cand
            taken.add(cand)
    return ids


def champion_pool(by_role: Mapping[str, Mapping[str, set[str]]], role: str) -> list[list[Any]]:
    """[champion, games] for a player in a role, most played first, at most POOL_CAP entries.

    ``by_role`` maps role -> champion -> game ids. A player with no games in the role (new to it) gets the
    pool built from all of their roles instead.
    """
    scope = [by_role[role]] if by_role.get(role) else list(by_role.values())
    games: defaultdict[str, set[str]] = defaultdict(set)
    for champs in scope:
        for champ, gids in champs.items():
            games[champ] |= gids
    ranked = sorted(((champ, len(gids)) for champ, gids in games.items()), key=lambda e: (-e[1], e[0]))
    return [[champ, n] for champ, n in ranked[:POOL_CAP]]


def most_played(keys: Iterable[str], games: Mapping[str, set[str]], names: Mapping[str, str]) -> str:
    """The key with the most games, then the display name."""
    return min(keys, key=lambda k: (-len(games[k]), names[k]))


def majority(counts: Mapping[str, int]) -> str:
    """The most frequent value, ties broken alphabetically."""
    return min(counts, key=lambda k: (-counts[k], k))


def tournament_index(tournaments: Iterable[Row]) -> dict[str, tuple[str, str, str]]:
    """OverviewPage -> (league, region, tournament level). A row without a league takes the page's first part."""
    return {
        t["OverviewPage"]: (
            t.get("League") or t["OverviewPage"].split("/")[0],
            t.get("Region") or "",
            t.get("TournamentLevel") or "",
        )
        for t in tournaments
    }


def home_league(pages: Mapping[str, int], index: Mapping[str, tuple[str, str, str]]) -> tuple[str, str]:
    """(league, region) of the tournament where a team played most games, Primary tournaments first.

    A page missing from the tournaments gives the part of its name before the first '/' as the league, and no region.
    """

    def info(page: str) -> tuple[str, str, str]:
        return index.get(page, (page.split("/")[0], "", ""))

    best = min(pages, key=lambda page: (info(page)[2] != "Primary", -pages[page], page))
    league, region, _level = info(best)
    return league, region


def build(rows: Iterable[Row], tournaments: Iterable[Row], as_of: str) -> dict[str, Any]:
    """The league library as of a date (exclusive): teams with MIN_GAMES or more stage games in the STAGE_DAYS before it."""
    end = date.fromisoformat(as_of)
    lo, hi = (end - timedelta(days=STAGE_DAYS)).isoformat(), end.isoformat()
    team_games: defaultdict[str, set[str]] = defaultdict(set)
    team_pages: defaultdict[tuple[str, str], set[str]] = defaultdict(set)
    team_role: defaultdict[tuple[str, str], defaultdict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    player_role: defaultdict[tuple[str, str], set[str]] = defaultdict(set)
    stage: defaultdict[str, defaultdict[str, defaultdict[str, set[str]]]] = defaultdict(
        lambda: defaultdict(lambda: defaultdict(set))
    )
    names: defaultdict[str, Counter[str]] = defaultdict(Counter)
    # team -> ((date time, game id) of its latest game in the window, {role: {player key: name as linked in that game}})
    latest: dict[str, tuple[tuple[str, str], dict[str, dict[str, str]]]] = {}

    for row in rows:
        dt = row["DateTime UTC"]
        if not (lo <= dt[:10] < hi):
            continue
        role = LP_ROLE.get(row.get("Role") or "")
        team, link, gid = row.get("Team") or "", row.get("Link") or "", row["GameId"]
        if not role or not team or not link:
            continue
        key = player_key(link)
        team_games[team].add(gid)
        team_pages[(team, row.get("OverviewPage") or "")].add(gid)
        team_role[(team, role)][key].add(gid)
        player_role[(key, role)].add(gid)
        names[key][display_name(link)] += 1
        if row.get("Champion"):
            stage[key][role][row["Champion"]].add(gid)
        mark = (dt, gid)
        linked = display_name(link)
        held = latest.get(team)
        if held is None or mark > held[0]:
            latest[team] = (mark, {role: {key: linked}})
        elif mark == held[0]:
            in_role = held[1].setdefault(role, {})
            in_role[key] = min(in_role.get(key, linked), linked)

    index = tournament_index(tournaments)
    pages: defaultdict[str, dict[str, int]] = defaultdict(dict)
    for (team, page), gids in team_pages.items():
        pages[team][page] = len(gids)
    display = {key: majority(counts) for key, counts in names.items()}
    kept = sorted(team for team, gids in team_games.items() if len(gids) >= MIN_GAMES)
    ids = team_ids(kept)

    teams: list[dict[str, Any]] = []
    for name in kept:
        league, region = home_league(pages[name], index)
        latest_roles = latest[name][1]
        players: dict[str, Any] = {}
        for role in ROLES:
            seen = team_role.get((name, role))
            if not seen:
                continue
            # the latest game's player and spelling; otherwise the most played in the role, with the usual spelling
            in_latest = latest_roles.get(role)
            shown = in_latest or display
            key = most_played(in_latest or seen, seen, shown)
            players[role] = {
                "name": shown[key],
                "games": len(player_role[(key, role)]),
                "pool": champion_pool(stage.get(key, {}), role),
            }
        teams.append(
            {
                "id": ids[name],
                "name": name,
                "league": league,
                "region": region,
                "games": len(team_games[name]),
                "last": latest[name][0][0][:10],
                "players": players,
            }
        )
    teams.sort(key=lambda t: (t["league"], name_order(t["name"])))

    regions: defaultdict[str, Counter[str]] = defaultdict(Counter)
    for team in teams:
        regions[team["league"]][team["region"]] += 1
    counts = Counter(team["league"] for team in teams)
    leagues = [
        {"id": lid, "region": majority(regions[lid]), "teams": n}
        for lid, n in sorted(counts.items(), key=lambda e: (-e[1], e[0]))
    ]
    return {
        "asOf": as_of,
        "days": STAGE_DAYS,
        "source": SOURCE.format(days=STAGE_DAYS, as_of=as_of),
        "leagues": leagues,
        "teams": teams,
    }


def main(argv: list[str] | None = None) -> None:
    """Build library.json from the cached Leaguepedia files and print a one-line summary."""
    parser = argparse.ArgumentParser(description="Build the league library from the cached Leaguepedia scoreboards.")
    parser.add_argument("--as-of", help="YYYY-MM-DD; default: the day after the latest scoreboard game")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="output file (default tests/fixtures/library.json)")
    args = parser.parse_args(argv)
    scoreboard = BULK / "ScoreboardPlayers.jsonl"
    as_of = args.as_of or day_after(latest_date(read_rows(scoreboard)))
    data = build(read_rows(scoreboard), read_tournaments(BULK / "Tournaments.jsonl"), as_of)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(text, encoding="utf-8")
    players = {player_key(p["name"]) for team in data["teams"] for p in team["players"].values()}
    kb = len(text.encode("utf-8")) / 1024
    print(f"{len(data['teams'])} teams, {len(data['leagues'])} leagues, {len(players)} players, {kb:.1f} KB")


if __name__ == "__main__":
    main()
