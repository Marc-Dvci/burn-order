# Burn Order

[![CI](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml)
[![Qodana](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml)
[![CodeQL](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-marc--dvci.github.io%2Fburn--order-4cc3ff)](https://marc-dvci.github.io/burn-order/)
![Tests](https://img.shields.io/badge/tests-871%20passing-2ea043)
![Game 5](https://img.shields.io/badge/an%20established%20player%20on%203%20proven%20champions%20by%20Game%205-50%25%20of%20teams-ff8a4c)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

![Burn Order before Game 4 of Cloud9 Kia vs FlyQuest. Against FlyQuest: ban Karma, Alistar and Neeko, the last three proven champions Cryogen has. For Cloud9: play the engage plan and keep front to back for Game 5. Below, the burn order for each game and the two boards, where Cryogen's proven champions fall from 8 to 7, 5 and 3](docs/burn-order.png)

**Burn Order tells a League of Legends coaching staff whose champion pool runs dry in a Fearless series, which bans finish the job, and which game plan to keep for later.**

I peaked Grandmaster in solo queue and Challenger in flex. In Fearless a team rarely runs out of champions. One player does.

| | |
|---|---|
| Live demo | [marc-dvci.github.io/burn-order](https://marc-dvci.github.io/burn-order/): opens before Game 4 of Cloud9 Kia vs FlyQuest, LCS playoffs, 23 May 2026 |
| The finding | 50% of teams that reach Game 5 have an established player on three proven champions or fewer, and one in four in the major leagues. Three is one ban phase, and still one of them is open 86% of the time when that player's turn to pick comes |
| For Cloud9 | Since July 2025 Cloud9 has started 17 drafts against a player this thin, and 16 times a proven champion was still open when that player's turn to pick came. Scout lists the 17, and each opens on the board |
| Any team, any day | Press <kbd>L</kbd>: 512 teams and 6,866 series since January 2025, each open in under a second with the pools, the habits and the forecast as they stood that morning. Live and coming matches are read from Leaguepedia |
| The forecast | It puts the real next pick in its top five 48% of the time in the major leagues and 44% in every league, against 23% and 22% for popularity: 39,470 picks of 1,705 series it never saw, in 68 leagues |
| The check | Real drafts follow the board: over 28,453 team-games in every league, a plan it scores more than five bans deep is run 2.9 times as often as one it scores closed. Part of that is habit; with a team's own habit known, each extra ban of depth still raises the odds by 4.4% |
| Category | Cloud9 x JetBrains Sky's The Limit 2026, Category 2: Macro Scouting & Draft Management |
| Data | Every pro draft since January 2025 on Leaguepedia, 26,823 games in a 1 MB file the browser reads whole; GRID official match data (746 series, 1,736 games); 69,619 ranked games with timelines from the Riot Games API |
| Built with | PyCharm, Junie, Air, Qodana, Python, NumPy, SciPy, React, TypeScript, Vite, Web Workers |

[See it work](#see-it-work) · [The problem](#the-problem) · [What it does](#what-it-does) · [How it works](#how-it-works) · [JetBrains tools](#jetbrains-tools) · [Evidence](#evidence) · [Run it](#run-it)

> [!TIP]
> **In one minute:** open the [live demo](https://marc-dvci.github.io/burn-order/) and press **One-minute tour**. It walks through the real app and leaves you in it. Then step back to Game 1 with the tabs at the top right and watch the boards burn, open **Scout** to see the 17 openings Cloud9 had, or press <kbd>L</kbd> and load any series: T1 against Bilibili Gaming at the 2026 Worlds, your own team's last match.

## See it work

Cloud9 Kia lead FlyQuest 2-1 and Game 4 is about to be drafted. Thirty champions are gone. FlyQuest's support, Cryogen, came in with eight proven champions and has three left: Karma, Alistar and Neeko. Burn Order puts that in its first line.

![Stepping from Game 1 to Game 5: Cryogen's proven champions fall from 8 to 7, 5, 3 and 1, and the call changes with them](docs/burn-down.gif)

In the real Game 4, Cloud9 banned five other champions, Cryogen played Neeko and FlyQuest won. In Game 5 one was left, Alistar. Cryogen went to Renata Glasc, a champion with one stage game; Cloud9 took Alistar and won the series.

![Taking Alistar out of the trial bans: FlyQuest's plans reopen one by one; putting it back closes all eight](docs/what-if.gif)

Cloud9 has been here before. Scout lists the 17 drafts since July 2025 that started with a player this thin across from it, which of that player's last champions were still open when the turn to pick came, and what followed. A row opens that game on the board.

![Openings, seen from Cloud9: 17 drafts since July 2025, 16 of them left open, with the date, the opponent, the player, the proven champions left (dimmed when gone before the pick), the champion played and the result](docs/openings.png)

Any other series is one key away. Press <kbd>L</kbd>, pick a team and a series: the drafts, the pools, the opponent's habits, the team strengths and the forecast are all counted again from what had been played by that morning. Loaded this way, the showcase series matches GRID's official record action for action.

![Pressing L, searching T1 and loading the 2026 Worlds semifinal against Bilibili Gaming; the call and both boards appear, then Bilibili Gaming's scouting report as of that morning](docs/load-series.gif)

## The problem

In Fearless Draft, a champion played once is gone for both teams until the series ends. Staffs keep the list of burned champions in a spreadsheet. The damage lands on one player at a time, and a list does not show it.

I read 5,770 Fearless series since July 2025, in every league, and followed the thinnest established player of each team (15 or more stage games in the role and five proven champions before the series; 4,736 series have a team with four such players). 15% of those teams start Game 3 with that player on three proven champions or fewer, 30% start Game 4 that way and 50% Game 5 (proven: two or more stage games in the past year). Three is one ban phase. In the major leagues, where pools are deepest, it is 12% in Game 4 and 24% in Game 5. That player has 2.47 proven champions left on average. The other team bans 0.44 of them, and all of them 6% of the time. When that player's turn to pick comes, at least one is still open 86% of the time, 84% in the major leagues. When that player ends up on a champion outside the proven ones, the other team wins 5.3 points more often in an even game (95% interval 0.5 to 10.2, team strength and side accounted for).

Cloud9's own record says the same. Since July 2025 it started 17 drafts, in 8 series, with an opponent this thin across from it; in 16 of them a proven champion was still open when that player's turn to pick came. In the 2026 Americas Cup, RED Canids' jungler went into Games 3 and 4 with one proven champion left, Vi. Nobody banned it in either.

The same thing happens to you, and much of it is your own doing: a team's own earlier picks do 53% of the damage to its game plans (277 GRID series). So a staff has two questions between games: who can we finish, and what are we about to run out of? Burn Order answers both.

## What it does

### The call

Two sentences at the top of the first screen, before any number: what to ban, and which plan to play. "Ban Karma, Alistar and Neeko. They are the last three proven champions Cryogen has." "Play the engage plan. Keep the front to back plan for Game 5."

### Any series, as of that morning

Press <kbd>L</kbd> and pick a team. The 6,866 Bo3 and Bo5 series whose drafts are on record since January 2025 are in the app: each opens at once, offline, with its 20 actions per game, the sides and the winners, and everything around it counted as of the day it began: each player's pool, what the opponent repeats, the meta, both teams' strength and the forecast. Matches played since the file was built, live ones and coming ones are read from Leaguepedia. A live one opens on the game about to be drafted with the games so far burned, so between games the call is ready before anyone types a pick.

### The boards

For both teams, game by game: the proven champions each player has left, and the bans it takes to close each of eight game plans (play through mid and jungle, strong side top, protect the carry, engage, pick and catch, split push, poke, early skirmish). Played games are exact. Games ahead show where each row usually stands by then, over 400 simulated finishes of the series, so before Game 1 you can already read that Cryogen will be on three by Game 5. A click on any cell shows the champions behind it.

### The burn order

One plan per game. Each game counts your earlier drafts and the opponent's likeliest picks as burned, shows the draft it would use and says what it takes from a later game ("Takes Taliyah from Game 2: mid-jungle 4 → 3"). Burn Order suggests the order whose weakest game is the hardest to close, and tells you what playing your best plan first would have left.

### What if we ban…

Click champions in and out and read what is left of every plan of theirs.

### The draft

The 20 actions in tournament order. On your turn, your best bans or picks with the reason for each; on theirs, what they are likely to do. Your plan is followed live: "FlyQuest has 2 bans left: bans alone cannot close it." Practice mode lets the opponent draft itself.

### Scout

Three answers for any of 512 teams: what they ban and pick again and again, what changes in Games 3 to 5, and who runs dry. The counts are underneath: repeated bans and picks, the champions that come out late, the plans they run against their league, and who plays what. For LCS and LEC teams, GRID's positions add the first fifteen minutes on each side.

**Openings** lists every draft since July 2025 that started with a player one ban phase from empty, the champions that player had left, which ones were banned and what came of it: a team's own players, and the players across from it. A row opens that game on the board.

### The Brief

The call, the order, the pools and the report on one A4 page.

### What your staff knows

Type limits the way you say them ("Thanatos: melee only", "save Azir for Game 5"), count a pick a player is practising, write your own plans, start a series between any two teams with today's line-ups or a team you type in. <kbd>Ctrl</kbd> <kbd>K</kbd> reaches everything. A link carries the whole prep to the rest of the staff, with no account to create, and the app works offline after the first visit.

## For judges

| Criterion | Where to look |
|---|---|
| Technological implementation | The exact [fewest-bans search](src/core/plans.ts) and its [Python twin](pipeline/plans.py), held equal by a [parity test](tests/unit/plans.parity.test.ts) and checked against [brute force](tests/python/test_plans.py); [every pro draft in 1 MB](pipeline/drafts.py), read [whole in the browser](src/core/drafts.ts) and [counted again as of any day](src/core/asof.ts), with [the same chances as Python](tests/unit/drafts.test.ts) at every decision; a forecast [checked on 78,759 picks and bans](docs/forecast-check.json) it never saw; the [simulation](src/core/simulate.ts) split over [four workers](src/core/outlook.ts); the [GRID reader](pipeline/grid.py); [JetBrains tools](#jetbrains-tools) with [prompts, costs and checks](AI_SHOWCASE.md) |
| Design | One answer first, the evidence under it, then the tools to change it; a [tour](src/components/Tour.tsx) of the real app; keyboard control throughout; [browser tests](tests/browser/) with axe on every view and dialog |
| Potential impact | [A measured gap](docs/METHODOLOGY.md#5-whose-pool-runs-dry) between what Fearless hands a team and what teams do with it; [Cloud9's own 17 openings](docs/METHODOLOGY.md#every-opening-listed), each one click from the board; [a board that real drafts follow](docs/METHODOLOGY.md#does-the-board-read-real-drafts); a report, a plan and a forecast for any of 512 teams |
| Quality of the idea | Burn Order follows the player who is running out of champions, names the bans that finish the job, and plans the order in which you burn your own |
| Presentation | The [live demo](https://marc-dvci.github.io/burn-order/) opens on the answer |

## How it works

![Architecture: the Python build reads GRID feeds into the showcase's data pack, Riot ranked games into champion traits, and every pro draft on Leaguepedia into one 1 MB file; in the browser, asof.ts and report.ts count any team as of any day, openings.ts finds every player who ran dry, players.ts and plans.ts count what is left, a pool of Web Workers simulates 400 finishes, burn.ts, openers.ts and moves.ts find the order, the bans and the next action, and call.ts says it in words](docs/architecture.png)

1. **Every pro draft.** `pipeline/drafts.py` packs all 26,823 pro games on Leaguepedia since January 2025 into one file: 57 bytes a game, 1 MB compressed. The browser reads it whole, and `src/core/asof.ts` counts everything again from the games before the day a series began: line-ups, each player's pool, what a team repeats, the meta, team strength and the forecast's memory. `src/core/players.ts` subtracts what the series has burned.
2. **Plans.** `pipeline/traits.py` turns 69,619 ranked games with minute timelines into a percentile per champion, role and behaviour (roaming, early fights, crowd control, frontline share). A plan is a set of needs over those traits and champion classes; the engine finds the fewest bans that leave no draft meeting them, exactly.
3. **The rest of the series.** A draft forecast, a conditional logit over the champions still legal, plays the series out 400 times in a pool of Web Workers. That gives the usual state of every player and plan in later games, and the opponent's likeliest burns.
4. **The answers.** `src/core/burn.ts` searches for the burn order, `src/core/openers.ts` for the bans that hurt most, `src/core/moves.ts` for the action at each slot, and `src/core/call.ts` puts the result in words.

Everything runs in the browser, and every number comes from code. Details: [Methodology](docs/METHODOLOGY.md) · [Data and licences](docs/DATA.md)

## JetBrains tools

PyCharm carries the project's run configurations and inspection profile, Junie wrote features, tests and fixes in the decision core, Air ran Junie inside PyCharm to type the Python pipeline, and Qodana inspects every push. [AI_SHOWCASE.md](AI_SHOWCASE.md) has the full account: eleven Junie sessions with their prompts, what each cost and how I checked the result.

| Tool | What it did |
|---|---|
| PyCharm 2026.3 | The module setup in [`.idea/`](.idea) and seventeen shared run configurations in [`.run/`](.run): the GRID extract, the data pack, the draft file, the parity fixture, the forecast and simulation checks, the studies behind the headline (whose pools run dry, its sensitivity and the list of openings, the plan evaluation, the board check), the dev server and the three test suites. Its command-line inspector ran the committed [inspection profile](.idea/inspectionProfiles/BurnOrder.xml) over the code: it found names shadowed in the role inference, an unused parameter in the parity adapter and a shared memory interface without a declared type (now the `MemoryLike` protocol in [`pipeline/forecast.py`](pipeline/forecast.py)) |
| Junie | Built the [ban what-if](src/core/openers.ts) and the [openings finder](src/core/openings.ts) from specifications, the first held to a [brute-force oracle](tests/unit/openers.property.test.ts), the second to the Python study on [all 1,623 openings](tests/unit/openings.test.ts), each with three mutations that had to fail. [Audited](tests/unit/asof.property.test.ts) everything counted as of a day for a look ahead, and fixed the three bugs its properties found. Wrote the [property tests](tests/unit/fearless.property.test.ts) that play random legal series and check every Fearless rule, and 31 more for the [burn order](tests/unit/burn.property.test.ts), [shared preps](tests/unit/prep.property.test.ts) and the [library merge](tests/unit/library.property.test.ts). Reviewed the core (13 findings, each confirmed) and fixed nine of them without changing a forecast probability |
| Air in PyCharm | Ran the Junie session that took the Python pipeline from 55 mypy errors to none, strict on the five core modules; the rebuilt data pack and parity fixture were byte-identical. Its Agent Sessions panel keeps every session with the project |
| Qodana | [`qodana.yaml`](qodana.yaml) and its [workflow](.github/workflows/qodana.yml) run JetBrains Qodana for Python on every push with the same profile as PyCharm and a fail threshold of zero. Junie fixed its 40 findings |

## Evidence

| Claim | Result | Reproduce |
|---|---|---|
| Fearless runs one player dry | An established player on three proven champions or fewer when the draft starts: 15% of teams in Game 3, 30% in Game 4, 50% in Game 5 (292 of 587), and 24% in the major leagues (35 of 147); teams with four established players, in 4,736 of 5,770 series since July 2025 | `python -m pipeline.dry_pools` ([Methodology 5](docs/METHODOLOGY.md#5-whose-pool-runs-dry), [results](docs/dry-pools.json)) |
| Teams leave it on the table | In Games 3 to 5 the other team bans 0.44 of that player's 2.47 remaining proven champions, and all of them 6% of the time. One is still open at that player's pick in 86% of the 1,173 drafts whose order is on record, and in 84% to 90% under each of seven definitions of proven and established | same; `python -m pipeline.dry_pools --sensitivity` ([results](docs/dry-pools-sensitivity.json)) |
| It goes with winning | When that player ends up off the proven champions, the other team wins 5.3 points more often in an even game (95% interval 0.5 to 10.2; 1,623 team-games; Elo and side controlled) | same |
| Real drafts follow the board | Over 28,453 team-games of 5,549 Fearless series in every league, teams ran a plan the board scored more than five bans deep in 36% of games and one it scored closed in 12% (2.9 times, 95% interval 2.8 to 3.1); in each of the eight plans the closed ones are played least. Beyond the team's own habit over the past year, each ban of depth multiplies the odds by 1.044 (1.038 to 1.051), and knowing it improves the prediction of 8,436 later team-games | `python -m pipeline.board_check` ([Methodology 7](docs/METHODOLOGY.md#does-the-board-read-real-drafts), [results](docs/board-check.json)) |
| Fearless closes plans, game by game | Plans of a team that need three or more bans to close: 7.2 of 8 in Game 1, 5.4 in Game 3, 2.6 in Game 5 (345 GRID series) | `python -m pipeline.plan_eval` ([Methodology 7](docs/METHODOLOGY.md#7-game-plans-what-fearless-really-burns)) |
| Teams do half of it to themselves | A team's own earlier picks take 53% of the bans-to-close its plans lose (95% interval 51.9% to 54.1%, 277 series) | `python -m pipeline.plan_eval --self-burn` |
| The suggested order beats playing the best plan first | Over all 380 matchups of the 20 GRID teams, its weakest game needs 3.6 bans to close on average, against 2.7; deeper in 253 matchups, equal in 127, never shallower. Measured in the board's bans to close, which real drafts follow (row above) | `npm run check:burn` ([results](docs/burn-check.json)) |
| The fewest bans to close one plan is exact | Equal to brute force on random problems: up to four bans with the shipped plans, up to three on 400 random coach-written plans and up to five on 300 more; Python and the browser agree on 300, closing set included | `pytest`, `npm test` |
| Roaming and frontline carry from solo queue to the stage | Percentiles from ranked games against 2026 GRID games they never saw: mid roaming r = 0.40, support roaming 0.43, share of damage taken 0.48 to 0.73 by role | `python -m pipeline.plan_eval` |
| The forecast names the next pick | The real pick is in the top five for 48.3% of 7,600 decisions in the major leagues (95% interval 46.9% to 49.6%) against 22.6% for league meta, and 44.3% of 39,470 in every league against 21.9%; bans 52.9% and 51.4%. All 1,705 Fearless series from July to 9 December 2026, fitted on series before July | `python -m pipeline.asof` ([Methodology 2](docs/METHODOLOGY.md#any-team-any-league-any-day), [results](docs/forecast-check.json)) |
| The simulation sees further than popularity | On 400 Fearless series from September to December 2026, every league, the five champions the app shows hold 24.3% of a team's real picks later in the game against 16.2% for league meta (gap +7.4 to +8.7 points), 15.8% against 12.4% before the series ends and 12.8% against 10.0% in a later game; where it shows 13.5%, it happened 14.0% of the time | `npm run check:asof` ([Methodology 3](docs/METHODOLOGY.md#the-same-check-for-every-league), [results](docs/simulation-check-asof.json)) |
| The forecast holds on GRID's record | Top five for 43.3% of 1,620 picks against 21.6% for league meta, on 55 series played after each monthly pack was built | `npm run check:simulation` with the GRID clone ([Data](docs/DATA.md)) |
| Python and the browser are one model | The same chances to eight decimals at every decision of four series from four leagues, the same 1,623 openings on every field, and the same line-ups and pools for all 512 teams; to nine decimals on the 100 showcase decisions | `npm test` ([test](tests/unit/drafts.test.ts)) |
| A loaded series is the official record | Loaded from the draft file or live from Leaguepedia, the showcase series has GRID's 100 draft actions, sides, first drafters and winners, and every player the stage games the pipeline counted for that day | `npm test` ([test](tests/unit/wiki.test.ts)) |
| Fearless means hard Fearless | 98.8% of the 5,858 complete multi-game series since July 2025 never repeat a champion, and all 1,027 in the major leagues | `python -m pipeline.dry_pools` |

Tests: 114 pipeline (pytest), 718 unit (vitest, with property-based tests of the Fearless rules, the burn order, the ban search, the openings, the look-ahead audit, shared preps, the library merge and the Leaguepedia importer) and 39 browser (Playwright with axe: the call, both boards, the what-if, the tour, Cloud9's 17 openings, a report on any team, a new series against a library team, a series loaded with Leaguepedia down and one read live from it, pool and plan editors, a share link opened in a second browser, keyboard control, practice drafting, a one-page print check and an offline reload). CI runs them against the production build and again against the Docker image.

The showcase's draft data, positions and results are GRID's official records; every other series is Leaguepedia's record of real pro games.

## Run it

Node.js 24:

```sh
npm ci
npm run dev        # http://127.0.0.1:5173/
```

Or `docker compose up --build` and open `http://127.0.0.1:4173/`. The app ships its data, so nothing else is needed. Tests:

```sh
npm test                       # unit tests, including Python parity
npx playwright install chromium && npm run build && npm run test:browser
pip install -r requirements-dev.txt && pytest
```

Rebuilding the pack needs the GRID starter clone next to this folder ([data page](docs/DATA.md)): `npm run data`, then `npm run data:outlooks`.

## Layout

| Path | What |
|---|---|
| `pipeline/` | Python: GRID reader, roles and features, forecast fit, traits, plans, pools, league library, pack builder, studies |
| `src/core/` | TypeScript decision core: series rules, players, plans, burn order, ban search, moves, the call, simulation, forecast, prep store and share links |
| `src/components/` | React views and dialogs |
| `tests/python`, `tests/unit`, `tests/browser`, `tests/eval` | pytest, vitest, Playwright with axe, evaluations |
| `docs/` | Methodology, data, evaluation results, architecture |
| `scripts/` | Portrait sheet, diagram and link-card builders, link checks, offline cache list |

MIT licence. GRID data is used under the hackathon's data licence and is not in this repository; the draft file and the pools, from Leaguepedia, are shared under CC BY-SA 3.0. Burn Order was called Fogless until 11 December 2026. Burn Order isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
