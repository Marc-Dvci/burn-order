# Fogless

[![CI](https://github.com/Marc-Dvci/fogless/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Dvci/fogless/actions/workflows/ci.yml)
[![Qodana](https://github.com/Marc-Dvci/fogless/actions/workflows/qodana.yml/badge.svg)](https://github.com/Marc-Dvci/fogless/actions/workflows/qodana.yml)
[![CodeQL](https://github.com/Marc-Dvci/fogless/actions/workflows/codeql.yml/badge.svg)](https://github.com/Marc-Dvci/fogless/actions/workflows/codeql.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-marc--dvci.github.io%2Ffogless-4cc3ff)](https://marc-dvci.github.io/fogless/)
![Tests](https://img.shields.io/badge/tests-560%20passing-2ea043)
![Plans](https://img.shields.io/badge/pick%20plan%20bans%20to%20close-5.1%20in%20G1%20%E2%86%92%202.0%20in%20G5-4cc3ff)
![Forecast](https://img.shields.io/badge/next%20pick%20in%20top%205-43%25%20vs%2022%25%20meta-4cc3ff)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

![The Fogless plan board before Game 5 of Cloud9 Kia vs FlyQuest: for each team, eight game plans by game, each cell the number of bans the other team needs to close the plan, with the sentences "Split hangs on Gwen: one FlyQuest ban closes it" and "Cloud9 Kia closes mid-jungle with two bans: Galio and Zilean. In Game 1 it needed 5+."](docs/plans.png)

**Fogless is a Fearless draft board for League of Legends coaching staffs: for every game plan of both teams, it shows how many bans it takes to close the plan once Fearless has burned the champions of earlier games, and which bans those are.**

I peaked Grandmaster in solo queue and Challenger in flex. In Fearless a team rarely runs out of champions; it runs out of ways to play. Fogless shows which plans each side still has, game by game.

| | |
|---|---|
| Live demo | [marc-dvci.github.io/fogless](https://marc-dvci.github.io/fogless/) (opens on the plan board of Cloud9 Kia vs FlyQuest, LCS Split 2 playoffs, 23 May 2026) |
| Category | Cloud9 x JetBrains Sky's The Limit 2026, Category 2: Macro Scouting & Draft Management |
| Data | GRID official match data (746 series, 1,736 games); 22,766 ranked games with timelines from the Riot Games API; Leaguepedia scoreboards from 86 leagues |
| Built with | PyCharm, Python, NumPy, SciPy, React, TypeScript, Vite, Web Workers |
| Headline | Fearless burns plans: the bans needed to close a team's pick plan fall from 5.1 in Game 1 to 2.0 in Game 5, its mid-jungle plan from 5.1 to 2.5 (345 GRID series) |

[See it work](#see-it-work) · [Run it](#run-it) · [How it works](#how-it-works) · [Evidence](#evidence) · [Methodology](docs/METHODOLOGY.md) · [Data](docs/DATA.md)

## For judges

| Criterion | Where to look |
|---|---|
| Technological implementation | [Plan engine](src/core/plans.ts) with an exact [fewest-bans search](src/core/plans.ts) and its [Python twin](pipeline/plans.py), held to the same answers by a [parity test](tests/unit/plans.parity.test.ts) and checked against [brute force](tests/python/test_plans.py); [champion traits](pipeline/traits.py) from ranked timelines [checked on pro games](pipeline/plan_eval.py); [GRID feed reader](pipeline/grid.py), [forecast model](pipeline/forecast.py) and its [browser twin](src/core/forecast.ts); [JetBrains tools](#jetbrains-tools): PyCharm, Junie, Air and Qodana, with [prompts, costs and checks](AI_SHOWCASE.md) |
| Design | Four views on one series state: Plans, Series board, Scout report, one-page Brief ([browser tests](tests/browser/) with axe on every view) |
| Potential impact | The brief's two questions answered in plans: [what they run](src/components/PlansView.tsx) in Games 1-2 and in Games 3-5, [which bans close their plans](src/core/board.ts), and [player limits in a coach's words](src/core/constraints.ts) ("Thanatos: melee only") for any roster |
| Quality of the idea | A draft is a plan, and Fearless takes plans away before it takes away the last champion. Fogless counts the bans between each plan and its end, for both teams, at every slot of the series |
| Presentation | Open the live demo: the first screen says which plans hang on one champion; click any cell for its draft and its closing bans |

## See it work

![Pressing Play the real ban: FlyQuest's real ban, Varus, lands in slot 4 as the forecast's number one, then the next two real bans bring Cloud9 Kia's first pick and the Take it options](docs/real-ban.gif)

## The problem

Fearless Draft removes every champion played earlier in a series, for both teams. In the 26 GRID
series that went to Game 5 before 23 May 2026, the same players picked one of their five
most-played champions 54% of the time in Game 1 and 27% of the time in Game 5. The opponent's
Game 4 is not their Game 1, and a static scouting sheet cannot say what they still have.

Coaches draft plans, not lists: a mid who roams with a jungler who fights early, a carry behind a
frontline, a support who roams for picks. A plan needs a few specific champions, so Fearless closes
plans long before it empties a pool. Across 345 GRID series since July 2025, a team's pick-and-catch
plan took 5.1 bans to close in Game 1 and 2.0 in Game 5, and its mid-jungle plan 5.1 and 2.5: by
Game 5, on average, fewer bans than the opponent's three opening bans close either one.

The questions between games are specific: which of our plans are still alive and how many bans
away from closing, which of theirs can we close this game, what will they want, and what can we take
from them now so they never get it?

## What Fogless does

**Plans.** The first screen. For each team, eight game plans (play through mid and jungle, strong side
top, protect the carry, engage, pick and catch, split push, poke, early skirmish) by game of the
series. Each cell is the number of bans the other team needs to close the plan with the five players
on the roster, after Fearless has burned earlier games' champions; for the game being drafted, after
this game's bans and picks so far. Above the numbers, sentences say what matters ("Split hangs on
Gwen: one FlyQuest ban closes it"). A cell opens the plan: what it needs, each requirement marked
*checked on pro games*, *solo queue* or *champion class*, the champions that can still meet it, the most
comfortable draft, and the bans that close it. For games not played yet, each cell also carries the
chance the plan still needs three bans or more when that game starts, over 400 simulated finishes of
the series ("Split burns fastest: by Game 5 it still needs three bans in 13% of simulated series"). Below:

- **File a plan** for any game; the Series view then follows it live, slot by slot ("Take Gwen now and FlyQuest cannot ban the plan away").
- **Your players' limits** in a coach's words, one per line: "Thanatos: melee only", "mid: no assassins", "jungle: not Lee Sin", "save Azir for Game 5", "bot: comfort picks only". The board recomputes as you type.
- **Bans that close their plans**: one to three bans that close the opponent's plans, weighted by how often they run each plan at this stage of a series.
- **What they run**: the share of their drafts that executed each plan in Games 1 and 2 and in Games 3 to 5, against the league.

**Series.** The 20 actions of the current game in tournament order, with the 2026 First Selection
rule (side and pick order are separate choices). At every slot:

- **Forecast**: the six most likely picks or bans for whoever acts, each with its reasons in a coach's words ("in 34% of recent drafts · Quad's pool · pairs with Jhin").
- **What they want**: the opponent's likely picks from 400 simulated finishes of the series, each with two calibrated chances (later in this game, and before the series ends), the player behind it, and one option. **Ban it** when a ban is your next action, since a ban lasts one game. **Take it** when one of your players plays it and your next action is a pick, since a pick is a ban that lasts the series. Taking it shows what it costs you: the chance you would have played it yourself in a later game. At a ban, a champion one of your players can take reads **Ban now or take at slot 7**: a ban for this game, or a pick for the series.
- **Fearless ledger**: each player's six most-played champions this season on both teams, with what earlier games burned, and how many of the player's proven champions (two or more games) are still available in this game.
- **On the map**: what the opponent did in the first fifteen minutes on this side, and with the jungler they just locked.

Each real action shows where it sat in the forecast when it was made. In Game 4 of the showcase, 12 of the 20 real actions were in the top five when they were made.

**Scout.** For any of 20 teams with 2026 games: the bans and picks they repeat as "n of N games",
how their picks change between Game 1 and Games 3 to 5 against the league, and the first fifteen
minutes on each side from GRID positions: jungle start, first scuttle, first epic monster, first
blood, gold at 15:00, where the jungler stands at 3:15 and where they score kills before 10:00.
Select your own team to see what opponents see.

**Brief.** One printed A4 page for the next game: burned champions, what the opponent wants with
one option each, their repeated bans, what they turn to in Games 3 to 5, who runs thin and their
first fifteen minutes on this side.

**New series.** Any two of the 20 teams, best of 3 or 5, either side and draft order.

## How it works

![Architecture: GRID feeds are read once by the Python pipeline into a local cache; the forecast and the scouting aggregates are written to a pack of counts and weights; the browser recomputes the forecast from the pack and simulates the series in a Web Worker](docs/architecture.png)

1. `pipeline/grid.py` streams each GRID series feed once: the ordered draft, all ten players'
   positions and net worth every 5 seconds to 15:00, kills, level-ups and objectives.
2. `pipeline/features.py` assigns roles from where players stand (93.4% match each player's usual
   role) and computes the early-game facts an analyst notes from a VOD.
3. `pipeline/forecast.py` fits a conditional logit over the legal champions at each slot: league,
   regional and team habits, player pools in open roles, role fit, pairs, answers and repeated bans.
4. `pipeline/pack.py` writes counts, rates and weights as of a date. No raw event leaves the build machine.
5. The browser recomputes the same features (`src/core/forecast.ts`) and plays out the rest of the
   series 400 times in a Web Worker (`src/core/simulate.ts`), with game winners drawn from team
   strength and side. `src/core/calibration.ts` combines each simulated share with league meta in
   a logistic model fitted on held-out series, and `src/core/advice.ts` turns the result into one
   option per champion. Everything runs client-side, and after the first load the app and its data work offline.

Details: [Methodology](docs/METHODOLOGY.md) · [Data and licence handling](docs/DATA.md)

## JetBrains tools

PyCharm carries the project's run configurations and inspection profile, Junie wrote and fixed code in the
decision core, Air ran Junie inside PyCharm to type the Python pipeline, and Qodana inspects every push.
The full account, with prompts, costs and how each result was checked, is in [AI_SHOWCASE.md](AI_SHOWCASE.md).

| Tool | What it did |
|---|---|
| PyCharm 2026.3 | The module setup in [`.idea/`](.idea) and nine shared run configurations in [`.run/`](.run), one per pipeline stage (extract the GRID feeds, build the pack, evaluate on held-out series, write the parity fixture, pytest) and per npm script (unit tests, browser tests, simulation check, dev server). PyCharm's command-line inspector ran the committed [`Fogless` profile](.idea/inspectionProfiles/Fogless.xml) over `pipeline/`: it found names shadowed inside the role inference, an unused parameter in the parity adapter and a memory interface shared by two classes without a declared type, now the `MemoryLike` protocol in [`pipeline/forecast.py`](pipeline/forecast.py). Over `src/` it found six style rules no component used, which are gone. |
| Junie | Sessions on the TypeScript decision core, each guided by [`.junie/AGENTS.md`](.junie/AGENTS.md). It wrote the [property-based tests](tests/unit/fearless.property.test.ts) that play random legal best-of-3 and best-of-5 series and check every Fearless rule after every action. It reviewed the core and reported 13 findings, each confirmed on the code path or with a temporary test on the shipped data. It then fixed nine of them in eight changes, with nine regression tests: a practice series between the showcase teams was treated as the recorded one, four team-roles credited a former player, impossible picks showed a small chance, and in Game 5 the series chance could fall below this game's. No forecast probability changed. A later session fixed the 14 findings Qodana reported in the pipeline code and confirmed zero with Qodana's own linter. |
| Air in PyCharm | A fourth Junie session, run from Air inside PyCharm, made the Python pipeline pass mypy (55 errors to none, strict on the five core modules) with annotations and renames only, and added the check to [CI](.github/workflows/ci.yml). Rebuilding the data pack and the parity fixture from the GRID games gave byte-identical files. Air's Agent Sessions panel keeps every Junie session with the project. |
| Qodana | [`qodana.yml`](.github/workflows/qodana.yml) runs JetBrains Qodana for Python on the pipeline on every push, with the same inspection profile as PyCharm and a fail threshold of zero ([`qodana.yaml`](qodana.yaml)). |

## Evidence

| Claim | Result | Reproduce |
|---|---|---|
| Fearless closes plans game by game | Plans of a team that need 3 or more bans to close: 7.5 of 8 in Game 1, 6.3 in Game 4, 5.0 in Game 5 (345 GRID series since July 2025, pools as of each series date) | `python -m pipeline.plan_eval` ([Methodology 6](docs/METHODOLOGY.md#6-game-plans-what-fearless-really-burns)) |
| Plan traits from solo queue hold in pro games | A champion's solo-queue percentile against what it did in 2026 GRID games, which solo queue never saw: mid roaming r = 0.40 (0.34 to 0.46), support roaming 0.44 (0.39 to 0.49), share of damage taken 0.49 to 0.73 by role | same |
| The fewest bans to close a plan is exact | Equal to brute force on random problems, and Python and the browser agree on 300 problems, closing set included | `python -m pytest`, `npm test` |
| The forecast beats league meta on series it never saw | Picks: the real pick in the top 5 for 43.3% of 1,620 decisions (95% interval 40.8% to 45.5%, resampling series), against 21.6% for league meta. Bans: 51.5% against 39.9%. Browser code, 55 series from May to October 2026, each with a pack built before it started | `npm run check:simulation` with the GRID clone ([Data](docs/DATA.md)) |
| It holds in Games 3 to 5 | Picks: 44.6% against 24.2% (520 decisions). Bans: 51.5% against 37.5% | same |
| The Python fit generalises | Fitted on 673 series, scored on 58 later ones: picks top 5 46.2% against 24.8%; the temperature that minimises held-out log loss is 1.0 | `python pipeline/evaluate.py` |
| "What they want" ranks the rest of the game better than league meta | Fitted on 40 series, checked on 15 later ones: the top five hold 18.9% of the opponent's real remaining picks in that game, against 16.6% for league meta (gap +0.3 to +4.4 points, 95% interval over series), with the lowest log loss of four models. Chances shown between 5% and 10% came true 7.2% of the time. Before the series ends the chances match league meta | `npm run check:simulation` with the GRID clone |
| Python and the browser are one model | Same ranking and probabilities to 9 decimal places on all 100 showcase decisions | `npm test` ([parity test](tests/unit/parity.test.ts)) |
| The showcase was never in the forecast's training | Pack built from series before 23 May 2026; the real action was in the top 5 for 55 of the series' 100 decisions | `python pipeline/parity.py` |
| The Brief prints on one page | The A4 PDF of the Game 4 brief has exactly one page | `npm run test:browser` |
| Roles from positions are consistent | 93.4% of 17,350 player-games match the player's usual role | [Data](docs/DATA.md) |

Tests: 61 pipeline (pytest, including a brute-force check of the fewest bans to close a plan), 485 unit
(vitest, including 100 forecast parity cases, 300 plan-engine parity cases and 7 property-based tests of
the Fearless rules), 14 browser (Playwright with axe on every view, a one-page print check and an
offline reload; CI runs them against the production build and again against the Docker image).
Decision-core coverage: 98.1% of lines and 87.0% of branches in `src/core`; 82% (lines and branches)
of the Python pipeline.

The draft data, positions and results are GRID's official records of real LCK, LEC, LCS and LTA games.

## Run it

Node.js 24:

```sh
npm ci
npm run dev        # http://127.0.0.1:5173/?game=4
```

Or `docker compose up --build` and open `http://127.0.0.1:4173/`. The app ships its data pack, so
nothing else is needed. Tests:

```sh
npm test                       # unit tests, including Python parity
npx playwright install chromium && npm run build && npm run test:browser
pip install -r requirements-dev.txt && pytest
```

Rebuilding the pack needs the GRID starter clone next to this folder ([data page](docs/DATA.md)):
`npm run data`.

## Layout

| Path | What |
|---|---|
| `pipeline/` | Python: GRID reader, roles and early-game features, forecast fit, pack builder, evaluation |
| `src/core/` | TypeScript decision core: series rules, forecast, simulation, calibration, advice, scouting |
| `src/components/` | React views |
| `tests/python`, `tests/unit`, `tests/browser`, `tests/eval` | pytest, vitest, Playwright with axe, held-out evaluation |
| `docs/` | Methodology, data, evaluation results, architecture |
| `scripts/` | Diagram and link-card builders, link and placeholder checks, offline cache list |

MIT licence. GRID data is used under the hackathon's data licence and is not in this repository.
Fogless isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or
anyone officially involved in producing or managing Riot Games properties. Riot Games, and all
associated properties are trademarks or registered trademarks of Riot Games, Inc.
