# Burn Order

[![CI](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml)
[![Qodana](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml)
[![CodeQL](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-marc--dvci.github.io%2Fburn--order-4cc3ff)](https://marc-dvci.github.io/burn-order/)
![Tests](https://img.shields.io/badge/tests-681%20passing-2ea043)
![Plans](https://img.shields.io/badge/pick%20plan%20bans%20to%20close-5.1%20in%20G1%20%E2%86%92%202.0%20in%20G5-4cc3ff)
![Teams](https://img.shields.io/badge/teams-512%20in%2062%20leagues-4cc3ff)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

![The Burn Order plan board for Cloud9 Kia vs FlyQuest: the burn order strip files a plan per game and shows the bans FlyQuest needs to close each one once Cloud9 Kia's own earlier drafts are burned, with the line "Takes Taliyah from Game 2: mid-jungle 5 → 4"; below, both teams' eight plans by game](docs/burn-order.png)

**Burn Order is a Fearless draft planner for League of Legends coaching staffs: for every game plan of both teams it counts the bans the other side needs to close it, game by game, and it plans which plan to spend in which game, counting the champions your own drafts burn.**

I peaked Grandmaster in solo queue and Challenger in flex. In Fearless a team rarely runs out of champions; it runs out of ways to play, and it burns half of them itself.

| | |
|---|---|
| Live demo | [marc-dvci.github.io/burn-order](https://marc-dvci.github.io/burn-order/?view=plan&game=1&slot=0) (Cloud9 Kia vs FlyQuest, LCS Split 2 playoffs, 23 May 2026; any other matchup from the top bar) |
| Category | Cloud9 x JetBrains Sky's The Limit 2026, Category 2: Macro Scouting & Draft Management |
| Data | GRID official match data (746 series, 1,736 games); 22,766 ranked games with timelines from the Riot Games API; Leaguepedia scoreboards: 512 teams in 62 leagues |
| Built with | PyCharm, Junie, Air, Qodana, Python, NumPy, SciPy, React, TypeScript, Vite, Web Workers |
| Headline | Fearless burns plans, not champions: the bans needed to close a team's pick plan fall from 5.1 in Game 1 to 2.0 in Game 5 (345 GRID series), and a team's own earlier picks do 52% of that burning (277 series) |

[See it work](#see-it-work) · [What it does](#what-burn-order-does) · [Run it](#run-it) · [How it works](#how-it-works) · [Evidence](#evidence) · [Methodology](docs/METHODOLOGY.md) · [Data](docs/DATA.md)

## For judges

| Criterion | Where to look |
|---|---|
| Technological implementation | The [burn order engine](src/core/burn.ts) on top of an exact [fewest-bans search](src/core/plans.ts) with its [Python twin](pipeline/plans.py), held equal by a [parity test](tests/unit/plans.parity.test.ts) and checked against [brute force](tests/python/test_plans.py); [champion traits](pipeline/traits.py) from ranked timelines [checked on pro games](pipeline/plan_eval.py); the [league library](pipeline/library.py) merged into the forecast at runtime ([library.ts](src/core/library.ts)); [GRID feed reader](pipeline/grid.py), [forecast](pipeline/forecast.py) and its [browser twin](src/core/forecast.ts); [JetBrains tools](#jetbrains-tools) with [prompts, costs and checks](AI_SHOWCASE.md) |
| Design | Four views on one series (Plan, Draft, Scout, Brief), a command palette, keyboard control, editors for pools and plans, share links and prep files; [26 browser tests](tests/browser/) with axe on every view and dialog |
| Potential impact | Any matchup: the GRID teams, 512 teams from 62 leagues, or a team typed in. The brief's questions answered in plans: [what they run](src/components/PlansView.tsx) in Games 1-2 and 3-5 and [which bans close their plans](src/core/board.ts); [player limits in a coach's words](src/core/constraints.ts) |
| Quality of the idea | A draft is a plan, and Fearless takes plans away long before the last champion. Your own picks do much of it: Burn Order plans the order in which to spend them |
| Presentation | Open the live demo: file two plans in the burn order and read what the first draft costs the second |

## See it work

![Suggesting a burn order: Burn Order fills Games 3 to 5 with a plan each, the bans FlyQuest needs to close each one, the draft it would use and what it costs the later games](docs/burn-suggest.gif)

![Ctrl+K, "gen.g", Enter: a new series against Gen.G from the league library, its plan board computed from its players' pools](docs/palette.gif)

## The problem

Fearless Draft removes every champion played earlier in a series, for both teams. Coaches draft
plans, not lists: a mid who roams with a jungler who fights early, a carry behind a frontline, a
support who roams for picks. A plan needs a few specific champions, so Fearless closes plans long
before it empties a pool. Across 345 GRID series since July 2025, a team's pick-and-catch plan took
5.1 bans to close in Game 1 and 2.0 in Game 5, and its mid-jungle plan 5.1 and 2.5: by Game 5, fewer
bans than the opponent's opening three close either one.

Half of it is self-inflicted. Across 277 GRID series since July 2025, a team's own picks
in earlier games took 52% of the bans-to-close its plans lost from Game 2 on (95% interval
50.8% to 53.3%, resampling series); the opponent's picks took the rest. Of 530 plans
pushed within one ban phase of closing, the team's own picks alone did it 152 times and the
opponent's alone 124. The order in which a team spends its plans decides much of what it
has left for Game 5.

A spreadsheet of champions cannot answer the questions a staff asks between games: which of our
plans are still alive and how many bans from closing, which plan to keep for the deciding game, what
our next draft costs it, and which of their plans we can close this game.

## What Burn Order does

**Plan.** The first screen. For each team, eight game plans (play through mid and jungle, strong
side top, protect the carry, engage, pick and catch, split push, poke, early skirmish) by game of the
series. Each cell is the number of bans the other team needs to close the plan with the five players
on the roster, after Fearless has burned earlier games' champions; for the game being drafted, after
this game's bans and picks so far. Sentences above the numbers say what matters ("Split hangs on
Gwen: one FlyQuest ban closes it"). A cell opens the plan: what it needs, each requirement marked
*checked on pro games*, *solo queue* or *champion class*, the champions that still meet it, the
most comfortable draft and the bans that close it. Later games also carry the chance the plan still
needs three bans when that game starts, over 400 simulated finishes of the series.

**The burn order.** Above the boards: one plan per game still ahead. Each game reads the bans the
other team needs once your earlier filed drafts and their likeliest picks are burned, the draft it
would use, how many drafts are left, and what it costs the later games ("Takes Taliyah from Game 2:
mid-jungle 5 → 4"). Each draft keeps away from champions a later plan leans on ("Keeps Bard for
Game 3, 5"). **Suggest an order** searches for the order whose weakest game keeps the most bans to
close, spending fragile plans early and keeping deep ones for the deciding games.

**Your players and your plans.**

- **Limits in a coach's words**, one per line: "Thanatos: melee only", "mid: no assassins", "jungle: not Lee Sin", "save Azir for Game 5", "bot: comfort picks only". Everything recomputes as you type.
- **Pools**: drop a champion a player will not play, add one being practised, rename a player, for your team or theirs.
- **Plans**: hide the measured plans your team never runs, or write your own from champion classes and measured traits; the editor counts the champions in your pools that meet each need as you write it.
- **Series notes**, printed on the Brief.

**Draft.** The 20 actions of the current game in tournament order. At every slot: the six likeliest
picks or bans for whoever acts with their reasons ("takes Canyon's pick · in 35% of recent drafts");
what the opponent wants from 400 simulated finishes, with calibrated chances and one option each
(**Ban it**, **Take it**, or **Ban now or take at slot 7**); the filed plan followed live ("Take Gwen
now and FlyQuest cannot ban the plan away"); and the Fearless ledger of every player's pool. Search
takes the community's short names (tf, j4, asol, mf). **Practice** lets the opponent draft itself
from the forecast, for rehearsing a series.

**Scout.** For the 20 LCS and LEC teams with GRID games: the bans and picks they repeat, how their
picks change between Game 1 and Games 3 to 5, and the first fifteen minutes on each side from GRID
positions. For a library team: its players and pools.

**Brief.** One printed A4 page: the burn order with each game's draft, what the opponent wants,
their repeated bans, the bans that close their plans, the notes, who runs thin and their first
fifteen minutes on this side.

**Any matchup.** The top bar opens a new series between any two teams, best of 3 or 5: the GRID
teams, 512 teams from 62 leagues in the league library (LCK, LPL, LEC, LCS, the ERLs, academy and
challenger leagues), or a team typed in with its five players and their champions.

**Working fast.** <kbd>Ctrl</kbd> <kbd>K</kbd> finds any view, team, plan, action or, in the draft,
champion. <kbd>1</kbd>-<kbd>4</kbd> switch views, arrow keys move across the board and <kbd>F</kbd>
files the selected plan, <kbd>/</kbd> searches champions, <kbd>N</kbd> starts a series, <kbd>S</kbd>
suggests a burn order, <kbd>?</kbd> lists them all. Each matchup's prep is saved in the browser; a
link or a file carries the whole prep (order, limits, notes, pool edits, plans) to the rest of the
staff, inside the link itself, with no account and no server. After the first visit the app works
offline.

## How it works

![Architecture: the Python build reads GRID feeds into the forecast, Riot ranked games into champion traits and Leaguepedia scoreboards into player pools and the league library, and ships aggregates only; in the browser, library.ts merges library teams, typed teams and pool edits, plans.ts and board.ts compute exact bans to close, a Web Worker runs the forecast and 400 simulated finishes, burn.ts plays the burn order, and the four views keep the prep in the browser or a share link](docs/architecture.png)

1. `pipeline/traits.py` reads 22,766 high-elo ranked games with minute timelines into a percentile
   per champion, role and behaviour (roaming, early fights, side-lane time, crowd control, frontline
   share...). `pipeline/plans.py` defines the eight plans as role requirements over those traits and
   champion classes, and finds the fewest bans that close a plan, exactly.
2. `pipeline/pools.py` and `pipeline/library.py` build each player's pool from Leaguepedia stage games
   and the pros' ranked games; `pipeline/grid.py`, `features.py` and `forecast.py` read the GRID
   feeds, assign roles from positions and fit the draft forecast; `pipeline/pack.py` writes counts,
   rates and weights as of a date. No raw event leaves the build machine.
3. In the browser, `src/core/board.ts` builds both boards, `src/core/burn.ts` plays the burn order
   forward and searches for one, `src/core/forecast.ts` recomputes the forecast and
   `src/core/simulate.ts` plays out the rest of the series 400 times in a Web Worker, which also gives
   the other team's likeliest burns. `src/core/library.ts` merges library teams, typed teams and pool
   edits into the pack, so every view reads any team the same way.

Details: [Methodology](docs/METHODOLOGY.md) · [Data and licence handling](docs/DATA.md)

## JetBrains tools

PyCharm carries the project's run configurations and inspection profile, Junie wrote and fixed code in the
decision core, Air ran Junie inside PyCharm to type the Python pipeline, and Qodana inspects every push.
The full account, with prompts, costs and how each result was checked, is in [AI_SHOWCASE.md](AI_SHOWCASE.md).

| Tool | What it did |
|---|---|
| PyCharm 2026.3 | The module setup in [`.idea/`](.idea) and nine shared run configurations in [`.run/`](.run), one per pipeline stage (extract the GRID feeds, build the pack, evaluate on held-out series, write the parity fixture, pytest) and per npm script (unit tests, browser tests, simulation check, dev server). PyCharm's command-line inspector ran the committed [inspection profile](.idea/inspectionProfiles/BurnOrder.xml) over `pipeline/`: it found names shadowed inside the role inference, an unused parameter in the parity adapter and a memory interface shared by two classes without a declared type, now the `MemoryLike` protocol in [`pipeline/forecast.py`](pipeline/forecast.py). Over `src/` it found six style rules no component used, which are gone. |
| Junie | Sessions on the TypeScript decision core, each guided by [`.junie/AGENTS.md`](.junie/AGENTS.md). It wrote the [property-based tests](tests/unit/fearless.property.test.ts) that play random legal best-of-3 and best-of-5 series and check every Fearless rule after every action. It reviewed the core and reported 13 findings, each confirmed on the code path or with a temporary test on the shipped data. It then fixed nine of them in eight changes, with nine regression tests: a practice series between the showcase teams was treated as the recorded one, four team-roles credited a former player, impossible picks showed a small chance, and in Game 5 the series chance could fall below this game's. No forecast probability changed. A later session fixed the 14 findings Qodana reported in the pipeline code and confirmed zero with Qodana's own linter. A sixth wrote 31 properties for the [burn order](tests/unit/burn.property.test.ts), [share links and the saved store](tests/unit/prep.property.test.ts) and the [library merge](tests/unit/library.property.test.ts); they found a stale "Keeps" line in the burn order, which it fixed (the property fails on its counterexample without the fix), and loose checks on shared preps, which it tightened. A seventh fixed the 26 findings Qodana reported in the new plan code and brought the pipeline's coverage from 82% to 91% with tests for the data readers. |
| Air in PyCharm | A fourth Junie session, run from Air inside PyCharm, made the Python pipeline pass mypy (55 errors to none, strict on the five core modules) with annotations and renames only, and added the check to [CI](.github/workflows/ci.yml). Rebuilding the data pack and the parity fixture from the GRID games gave byte-identical files. Air's Agent Sessions panel keeps every Junie session with the project. |
| Qodana | [`qodana.yml`](.github/workflows/qodana.yml) runs JetBrains Qodana for Python on the pipeline on every push, with the same inspection profile as PyCharm and a fail threshold of zero ([`qodana.yaml`](qodana.yaml)). |

## Evidence

| Claim | Result | Reproduce |
|---|---|---|
| Fearless closes plans game by game | Plans of a team that need 3 or more bans to close: 7.5 of 8 in Game 1, 6.3 in Game 4, 5.0 in Game 5 (345 GRID series since July 2025, pools as of each series date) | `python -m pipeline.plan_eval` ([Methodology 6](docs/METHODOLOGY.md#6-game-plans-what-fearless-really-burns)) |
| Teams burn their own plans | A team's own earlier picks take 52% of the bans-to-close its plans lose from Game 2 on (95% interval 50.8% to 53.3%, resampling series; 51% in Game 2, 54% in Game 5; 277 GRID series since July 2025). Of 530 plans pushed within one ban phase of closing, own picks alone did it 152 times, the opponent's alone 124 | `python -m pipeline.plan_eval --self-burn` ([Methodology 7](docs/METHODOLOGY.md#who-burns-a-teams-plans)) |
| Suggesting the order beats spending your best plan first | Across all 380 matchups of the 20 GRID teams (best of 5 from Game 1, the other team's likely burns from 120 simulated finishes, pools as of 2026-05-23), the weakest game of the suggested order needs 5.5 bans to close on average, against 4.3 when each game files the deepest plan left ("our best plan now"), 4.8 for one plan every game and 3.0 for a random order. Against "best plan now" it is deeper in 285 matchups, equal in 92, shallower in 3. Measured with the board's own bans to close, not match results | `npm run check:burn` (shipped data only; [burn-check.json](docs/burn-check.json)) |
| The burn order counts every burn once and exactly | No champion drafted twice across a filed order; each later game equals the exact engine run on the thinned pools; each draft's cost recomputed by playing the order forward without it | `npm test` ([burn tests](tests/unit/burn.test.ts)) |
| Plan traits from solo queue hold in pro games | A champion's solo-queue percentile against what it did in 2026 GRID games, which solo queue never saw: mid roaming r = 0.40 (0.34 to 0.46), support roaming 0.44 (0.39 to 0.49), share of damage taken 0.49 to 0.73 by role | `python -m pipeline.plan_eval` |
| The fewest bans to close a plan is exact | Equal to brute force on random problems with the shipped plans and on 400 random coach-written plans (one to three needs, classes or measured traits), and Python and the browser agree on 300 problems, closing set included | `python -m pytest`, `npm test` |
| Any team gets a board and a forecast | 512 teams in 62 leagues with 10+ stage games in the year to 10 December 2026; a library team's pools move the forecast (unit test), and its board, draft and Scout pools open in the browser test | `python -m pipeline.library`, `npm test`, `npm run test:browser` |
| The forecast beats league meta on series it never saw | Picks: the real pick in the top 5 for 43.3% of 1,620 decisions (95% interval 40.8% to 45.5%, resampling series), against 21.6% for league meta. Bans: 51.5% against 39.9%. Browser code, 55 series from May to October 2026, each with a pack built before it started | `npm run check:simulation` with the GRID clone ([Data](docs/DATA.md)) |
| "What they want" ranks the rest of the game better than league meta | Fitted on 40 series, checked on 15 later ones: the top five hold 18.9% of the opponent's real remaining picks in that game, against 16.6% for league meta (gap +0.3 to +4.4 points, 95% interval over series). Before the series ends the chances match league meta | `npm run check:simulation` with the GRID clone |
| Python and the browser are one model | Same ranking and probabilities to 9 decimal places on all 100 showcase decisions | `npm test` ([parity test](tests/unit/parity.test.ts)) |
| The Brief prints on one page | The A4 PDF of the Game 4 brief has exactly one page | `npm run test:browser` |

Tests: 82 pipeline (pytest, including a brute-force check of the fewest bans to close a plan and the
league library), 573 unit (vitest: burn order, library merge, prep store and share links, champion
search, 100 forecast parity cases, 300 plan-engine parity cases, and property-based tests of the
Fearless rules, the burn order, shared preps, the library merge and the fewest bans on random coach-written plans), 26 browser (Playwright with axe on every view and dialog: the guide, the burn order
and its suggestion, the suggested order on a new matchup, the palette, a new series against a library team, pool and plan editors, a share
link opened in a second browser, keyboard control, practice drafting, a one-page print check and an
offline reload; CI runs them against the production build and again against the Docker image).

The draft data, positions and results are GRID's official records of real LCK, LEC, LCS and LTA games.

## Run it

Node.js 24:

```sh
npm ci
npm run dev        # http://127.0.0.1:5173/
```

Or `docker compose up --build` and open `http://127.0.0.1:4173/`. The app ships its data, so nothing
else is needed. Tests:

```sh
npm test                       # unit tests, including Python parity
npx playwright install chromium && npm run build && npm run test:browser
pip install -r requirements-dev.txt && pytest
```

Rebuilding the pack needs the GRID starter clone next to this folder ([data page](docs/DATA.md)):
`npm run data`. The league library rebuilds from the Leaguepedia download with `python -m pipeline.library`.

## Layout

| Path | What |
|---|---|
| `pipeline/` | Python: GRID reader, roles and features, forecast fit, traits, plans, pools, league library, pack builder, evaluation |
| `src/core/` | TypeScript decision core: series rules, plans and bans to close, burn order, library merge, prep store and share links, search, forecast, simulation, calibration, advice, scouting |
| `src/components/` | React views and dialogs |
| `tests/python`, `tests/unit`, `tests/browser`, `tests/eval` | pytest, vitest, Playwright with axe, held-out evaluation |
| `docs/` | Methodology, data, evaluation results, architecture |
| `scripts/` | Diagram and link-card builders, link and placeholder checks, offline cache list |

MIT licence. GRID data is used under the hackathon's data licence and is not in this repository;
the Leaguepedia-derived pools are shared under CC BY-SA 3.0. Burn Order was called Fogless until
11 December 2026. Burn Order isn't endorsed by Riot Games and doesn't reflect the views or opinions
of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot
Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
