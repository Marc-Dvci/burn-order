# Data

Burn Order reads the official GRID match data published for the Sky's The Limit 2026 hackathon in
[cloud9esports/stl-hackathon-2026-grid-starter](https://github.com/cloud9esports/stl-hackathon-2026-grid-starter).

## What is read

| | Count |
|---|---|
| League of Legends series feeds | 746 (743 with at least one finished game) |
| Finished games parsed | 1,736, from 15 Jan 2025 to 13 Oct 2026 |
| Games with all 20 draft actions in tournament order | 1,697 |
| Games before 23 May 2026, the date of the shipped pack | 1,622 |
| Games by league | LCK 554 · LEC 547 · LCS 212 · LTA South 194 · LTA North 189 · LTA Cross-Conference 40 |
| 2026 games | 452: LEC 240 and LCS 212 (the feeds hold LCK and LTA for 2025) |
| Rostered player-games given a role | 17,350 of 17,365 (a few rosters list a substitute) |

The showcase's draft model learns from every league in the feeds. The pack holds season reports, with the first fifteen
minutes, for the 20 teams with at least six 2026 games before its date, all of them LCS and LEC teams; every other
report comes from the draft file below.

`pipeline/grid.py` streams each `.jsonl.zst` feed once. For every game it keeps:

- the 20 draft actions in order, with GRID's reversal events (`team-!picked-character`) undone;
- positions and net worth of all ten players every 5 seconds from 0:00 to 15:00, taken from the
  `seriesState` carried by each event;
- kills with the victim's position, level-ups with the player's position, and objectives
  (drakes, void grubs, Rift Herald, Baron, scuttle crabs, towers) with time, team and position;
- the winner and game length, checked against `meta/games.csv` (1,736 of 1,736 agree).

`pipeline/features.py` infers roles from where each player stands
between 2:00 and 8:00: the player with most samples in jungle or river is the jungler, top and mid
take the player with most samples in their lane, and of the two left the one with less net worth at
10:00 is the support. The assignment is consistent: 93.4% of player-games get the role that the same player is assigned most often across all of that player's games.

## Season boundary

Jungle timings changed between seasons: the median first jungler level-up came at 1:48 in 2025 and
at 1:16 in 2026. Every early-game figure in the Scout report uses 2026 games only. Draft history
uses both seasons, weighted by recency (half-lives of 28 days for league meta, 75 days for team
habits and 120 days for player pools).

## Plans, pools and solo queue

The plan board adds three sources to GRID's.

| Source | What is read | What ships | Terms |
|---|---|---|---|
| Riot Games API, ranked solo queue | Games of Challenger and Grandmaster players in Korea, North America and Europe West, spread over March to October 2026, and the ranked games of the 2026 GRID pros' listed accounts: match details and minute-by-minute timelines (positions, kills, item purchases) | Per champion and role, a percentile for each plan trait (`src/data/traits.json`, with the game count in its `source`); per pro, the number of ranked games on each champion in the 60 days before the pack date, inside the pools of `public/data/pack.json` | Riot Developer Policies; aggregates only, no match records |
| Leaguepedia (Cargo API) | Scoreboards of 2025 and 2026 games in 86 leagues: player, role, champion, result; tournaments (league, region, level) | Per player, the number of stage games on each champion in the 365 days before the pack date (the `plans.pools` block of `pack.json`); every complete game from January 2025 to 9 December 2026 in `public/data/drafts.bin`: day, tournament, teams, who drafted first, winner, the 20 bans and picks, and the ten players with their champions (26,823 games) | CC BY-SA 3.0: the `plans.pools` block and `drafts.bin` are shared under the same licence, with attribution to Leaguepedia |
| Meraki Analytics lolstaticdata | Champion classes and subclasses (assassin, enchanter, vanguard...) and melee or ranged | The tags in `src/data/traits.json`; Data Dragon's classes and attack range for champions newer than the file | MIT |

`pipeline/traits.py` turns each ranked game into one row per player: time out of lane from 3:00 to
10:00, the jungler's half of the map and side of the river, kills and assists before 10:00, time
alone in an enemy side lane from 14:00 to 25:00 with three allies more than 5,000 units away, the
first legendary item, and Riot's per-game challenges (crowd control, healing and shielding on
allies, share of the team's damage taken and dealt, skill shots landed, lane lead, plates). Each
champion-role mean is shrunk towards the role average by 40 games of evidence, then ranked among
champion-roles with 40 games or more. The traits describe champions over the 2026 season; everything about a team or a
player stops at the pack date. `pipeline/builds.py` reads the finished items of the same games into what each champion
builds in each role (`src/data/builds.json`). `pipeline/pools.py` builds each player's pool as of the
pack date; `pipeline/plan_eval.py` writes the checks in `docs/plan-evaluation.json`, and `pipeline/dry_pools.py` the
study of players running out of proven champions in `docs/dry-pools.json`.

## Every pro draft, in the browser

`pipeline/drafts.py` writes `public/data/drafts.bin`, the one Leaguepedia file the app ships: a JSON header with the
names, then one column per field, compressed with deflate. A team renamed during a season can carry two names in two
Leaguepedia tables, so the tables are matched by side and by champions. From this file the app counts the league
library (every team with 10 or more stage games in the year: 512 teams, 62 leagues; a team's line-up is the five players
of its most recent game, a player's pool their stage games in the role across every team), each team's report and
habits, the meta, team strength and the forecast's memory, as of any day
([Methodology 10](METHODOLOGY.md#10-any-series-as-of-its-own-morning)). `pipeline/library.py` builds the same library
from the scoreboards into `tests/fixtures/library.json`, which a test compares with the browser's.

## Live from Leaguepedia

For matches played since the file was built, live ones and coming ones, the app reads Leaguepedia itself, from the browser,
through the same public Cargo API: a team's match schedule; for a played or live series,
its scoreboards joined to its pick-and-ban table; and the ten players' stage games in the 365 days before the series,
counted per player, role and champion. Nothing passes through a server of ours, and the coach's browser keeps the
loaded series (the twelve most recent) with the prep. `tests/fixtures/wiki/responses.json` holds Leaguepedia's
answers about the showcase series, recorded once by `tests/eval/wiki.eval.ts` so the tests run offline; like the
rest of the Leaguepedia material it is shared under CC BY-SA 3.0 with attribution to Leaguepedia.

`pipeline/board_check.py` reads the same Leaguepedia scoreboards as the pool study, every league since July 2025,
into `docs/board-check.json`.

The browser stores limits, the burn order, notes, pool edits, plans and custom teams in `localStorage`. A shared link carries prep data in the URL fragment. Share it only with the intended staff.

For [player check-ins](adaptive-draft.md#check-in-links), the local preview server offers a 30-minute mailbox for structured choices. Static hosting uses response codes. The player’s original message stays on their device. The coach reviews the selected options before applying them.

## What the repository holds

The licence forbids redistributing the data. The repository and the live app hold only:

- `public/data/pack.json`: counts, rates and fitted weights as of 23 May 2026, plus the draft of
  the one showcase series the demo replays (Cloud9 Kia vs FlyQuest, LCS Split 2 2026 playoffs,
  series 2953533), which the licence allows as a small excerpt needed to demonstrate the project;
- `tests/fixtures/parity.json`: forecasts for the 100 actions of that same showcase series;
- `src/data/traits.json` and `src/data/plans.json`: champion trait percentiles and the plan library;
- `public/data/drafts.bin`: every complete pro game on Leaguepedia since January 2025, drafts and line-ups (CC BY-SA 3.0, `python -m pipeline.drafts`);
- `src/data/forecast.json`: the weights of the forecast as of any day (`python -m pipeline.asof`);
- `public/data/showcase-outlooks.json`: the simulated outlooks of that showcase series before each of its games (`npm run data:outlooks`);
- `tests/fixtures/plans-parity.json`: 300 plan problems with the Python engine's answers;
- `tests/fixtures/asof-parity.json`, `library.json` and `openings.json`: Python's answers the browser must match on the draft file (CC BY-SA 3.0);
- `tests/fixtures/wiki/responses.json`: Leaguepedia's recorded answers about the showcase series (CC BY-SA 3.0);
- `docs/*.json`: evaluation summaries.

Parsed games stay in `.cache/` on the build machine, which `.gitignore` excludes along with every
`.zst`, `.jsonl`, `.parquet` and database file. To rebuild from the starter clone:

```sh
git clone --filter=blob:none --sparse https://github.com/cloud9esports/stl-hackathon-2026-grid-starter.git ../stl-hackathon-2026-grid-starter
git -C ../stl-hackathon-2026-grid-starter sparse-checkout set lol meta
pip install -r requirements.txt
npm run data
```

`pipeline/grid.py` finds the clone through `STL_DATA_DIR` or as a sibling folder.

## Champion images

Portraits come from Riot Games' Data Dragon (version in `src/data/ddragon.json`). `scripts/portraits.py`
packs them into one sheet, `public/portraits.webp`, so a view loads one image instead of a hundred and the
app works offline from its first visit. They are Riot Games' property and are not covered by this
repository's licence. Burn Order isn't endorsed by Riot Games and
doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or
managing Riot Games properties. Riot Games, and all associated properties are trademarks or
registered trademarks of Riot Games, Inc.
