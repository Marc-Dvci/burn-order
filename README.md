# Burn Order

[![CI](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/ci.yml)
[![Qodana](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/qodana.yml)
[![CodeQL](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml/badge.svg)](https://github.com/Marc-Dvci/burn-order/actions/workflows/codeql.yml)
[![Live demo](https://img.shields.io/badge/live%20demo-marc--dvci.github.io%2Fburn--order-4cc3ff)](https://marc-dvci.github.io/burn-order/?view=draft&game=2&slot=7&us=47351)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)

![Tests](https://img.shields.io/badge/tests-931-237ba2) ![Decision core coverage](https://img.shields.io/badge/line_coverage-98.35%25-237ba2)

[![Cloud9 can lock Yunara and Lulu to play through bot against FlyQuest](docs/adaptive-draft.png)](https://marc-dvci.github.io/burn-order/?view=draft&game=2&slot=7&us=47351)

## Call any game plan. The draft adapts.

**Burn Order helps League of Legends coaches change the game plan mid-draft and find the next pick or pair that fits all five players, every lock and the opponent's likely reply.**

I peaked Grandmaster in solo queue and Challenger in flex. When my top laner asks for a tank, I want to know what that frees up for everyone else.

| | |
|---|---|
| Try it | [Cloud9 vs FlyQuest, two picks open](https://marc-dvci.github.io/burn-order/?view=draft&game=2&slot=7&us=47351) · [Run locally](#run-it) |
| Track | Cloud9 x JetBrains, Category 2 · Macro Scouting & Draft Management |
| Built with | PyCharm, Junie, JetBrains Air, Qodana, Python, TypeScript, React and Web Workers |
| Plan changes | 2.9 ms to update the five and 27.4 ms for opponent replies at the 95th percentile across 28 fresh plans in [local Chromium](docs/adaptive-draft.md#reproduce-the-checks) |

## For judges

| Criterion | Where to look |
|---|---|
| Technological implementation | [JetBrains workflow](#jetbrains-tools), [lineup solver](src/core/lineup.ts), [direct enumeration check](tests/unit/adaptive.test.ts) and [reply worker](src/useReviews.ts) |
| Design | [Change plans on the same turn](#see-it-work), [phone view](docs/adaptive-mobile.png) and [keyboard, touch and accessibility checks](tests/browser/responsive.spec.ts) |
| Potential impact | [How closely teams follow the board](docs/METHODOLOGY.md#does-the-board-read-real-drafts) and [Cloud9’s past drafts](docs/METHODOLOGY.md#every-opening-listed) |
| Quality of the idea | [Player check-ins](src/core/checkin.ts), [observed pairings](src/core/partners.ts) and [opponent replies](src/core/turns.ts) shape a single call. |
| Presentation | [Open the recorded turn](https://marc-dvci.github.io/burn-order/?view=draft&game=2&slot=7&us=47351) and take the one-minute tour. |

[See it work](#see-it-work) · [The problem](#the-problem) · [What it does](#what-it-does) · [How it works](#how-it-works) · [JetBrains tools](#jetbrains-tools) · [Evidence](#evidence) · [Run it](#run-it)

## See it work

On 23 May 2026, FlyQuest opened Game 2 against Cloud9 Kia with Jarvan IV, and Cloud9 had two picks in a row. The app opens on that turn. Try three calls from the same position:

| Play through | How we win | Lock first | Projected bot lane | Legal lineups |
|---|---|---|---|---:|
| Bot carry | Front to back | Yunara + Lulu | Yunara + Lulu | 27,979 |
| Mid + jungle | Front to back | Pantheon + Taliyah | Yunara + Lulu | 12,089 |
| Mid + jungle | Catch | Pantheon + Taliyah | Senna + Nautilus | 6,138 |

When **Play through** moves from Bot carry to Mid + jungle, the first pair changes, because the bot lane will still be there two picks later. When **How we win** becomes Catch, the pair stays and a new bot lane comes in behind it. **Why?** gives the call that goes with it:

> Look for a catch with Nautilus. Follow up with Pantheon.

![Pantheon and Taliyah are first in the new order, with Senna and Nautilus projected for bot](docs/adaptive-pivot.png)

### What Cloud9 really locked

Cloud9 took Ashe and Seraphine on that turn, and won the game. The board says so, with the reason it ranks another pair first: Zven had played 3 stage games on Ashe and 11 on Yunara. **Open it** puts Cloud9's own pair on the same board, under the closest plan that allows it. Every recorded pick has the same line, for as long as your draft follows the real one.

![Ashe and Seraphine on the board, with the five they lead to and the replies to expect](docs/on-stage.png)

### More to try on that turn

- **A player's request.** Select Thanatos, choose Play a tank and confirm. K'Sante and Yunara move to the front, and all 27,979 lineups still qualify, because a wish changes the order and only a veto removes a champion.
- **A pair.** The Duo finder shows how often two champions were picked together in the year before: 715 times for Yunara and Lulu, 210 for Kalista and Renata Glasc. Pin a pair to plan around it.
- **A reply.** Select one of FlyQuest's likely answers to play both sides at once. Your locks stay, the rest of the five adapts, and one Undo takes the whole exchange back.
- **A pass.** Swipe a champion left when a player doesn't want it, and the next best five appears. Brief then shows what that five would leave for the later games.

## The problem

In Fearless Draft, a champion played once is gone for both teams until the series ends. So a coach has to answer two questions at the same time, with a timer running: who can play the new plan now, and what will those picks cost in the next game?

Much of that cost is the team's own doing. Across [277 GRID series](docs/plan-evaluation.json), a team's own earlier picks accounted for 53% of the decline in how many bans its plans could withstand. A list of the champions that are gone shows none of this, which is why Burn Order works both teams' pools out again after every action.

## What it does

**Draft** follows the tournament order. The coach sets who the team plays through and how it wants to win, or uses a template of the staff's own, and players check in on the same screen or by [phone](docs/adaptive-draft.md#check-in-links). Press <kbd>/</kbd> to record any champion by name. The draft log below the board holds practice mode and the forecast of the opponent.

**Plan** shows the champions each player has left and the fewest bans that close each game plan. Try a ban to see what it changes on both sides, file one plan per game, or let the app search for an order that protects the weakest game.

**Scout** answers two questions: what does this opponent repeat, and what changes in its drafts from Game 3 on? FlyQuest had banned Jarvan IV in 13 of 33 games, and drafted for the top side in 6 of 9 later games against 11 of 24 before. For covered LCS and LEC teams, GRID positions add the first 15 minutes on the map, by side.

**Brief** prints the call, the five and their jobs, the first objective and what remains for the rest of the series on one A4 page. A shared link carries the staff's plans and limits, while the players' requests stay in the coach's session.

Press <kbd>L</kbd> to open any of 6,866 recorded series with the pools and habits known that morning. Recent and upcoming matches come from Leaguepedia.

![Loading a historical series and opening Bilibili Gaming’s scouting report](docs/load-series.gif)

## How it works

![A change of plan goes through the lineup search, then the reply test, and comes back as the next pick](docs/how-it-works.png)

1. [Python](pipeline/drafts.py) packs 26,823 stage games into a 1 MB archive. The browser [rebuilds the roster and history](src/core/asof.ts) at the selected date. [Ranked timelines](pipeline/traits.py) supply role-specific traits.
2. The [solver](src/core/lineup.ts) filters the player pools, enforces recorded picks and counts assignments that cover every job. It ranks the surviving fives by requests, player experience, pairings and matchup history.
3. A [worker](src/turns.worker.ts) compares pick orders against likely responses. A separate [series simulation](src/core/simulate.ts) plays out 400 finishes to estimate future demand.
4. The [burn order](src/core/burn.ts) removes the proposed five from later games in the brief. The coach decides which actions to record.

[Every module and data file](docs/architecture.png) · [Methodology](docs/METHODOLOGY.md) · [Player setup and solver](docs/adaptive-draft.md) · [Data and licences](docs/DATA.md)

## JetBrains tools

| Tool | How I used it |
|---|---|
| PyCharm | It holds [17 run configurations](.run) for the data build, evaluations and app, and the [inspection profile](.idea/inspectionProfiles/BurnOrder.xml) that checks the pipeline. |
| Junie | It built the [ban search](src/core/openers.ts) and the [openings finder](src/core/openings.ts), each held to an answer it could not choose: [every possible set of bans](tests/unit/openers.property.test.ts) and [1,623 historical openings](tests/unit/openings.test.ts). It tested the [lineup search](tests/unit/lineup.property.test.ts) against a count of every lineup, on random pools. |
| JetBrains Air | I ran Junie in PyCharm to type the Python pipeline. The rebuilt data pack matched byte for byte. |
| Qodana | [The project profile](qodana.yaml) runs Python inspections on every push. |

[JetBrains workflow case study](AI_SHOWCASE.md)

## Evidence

| Claim | Implementation or result | Check |
|---|---|---|
| One decision, three plans | [Lineup search](src/core/lineup.ts) | [Opening sequence and locks](tests/browser/coherence.spec.ts) |
| Exact counts and top scores for 49 plan combinations | [Solver](src/core/lineup.ts) | [Independent enumeration](tests/unit/adaptive.test.ts) |
| Requests, pins and passes change the next call | [Live choice](src/useDraftChoice.ts) | [Browser scenarios](tests/browser/adaptive.spec.ts) |
| The picks shown as locked on stage are the recorded ones, on all 50 picks of the series | [On stage](src/core/stage.ts) | [Every slot of every game](tests/unit/stage.test.ts) |
| Later games use the projected five as burns | [Series planning](src/core/burn.ts) | [Burn order tests](tests/unit/burn.test.ts) |
| Updated lineup in 2.9 ms at p95 | [Measurement protocol](docs/adaptive-draft.md#reproduce-the-checks) | `node scripts/bench-draft.mjs` with a production preview |
| Top five contained the next pick in 48.3% of 7,600 major-league decisions, against 22.6% for popularity | [Forecast check](docs/forecast-check.json) | `python -m pipeline.asof` |
| Top five covered 19.24% of remaining current-game picks across 31 GRID series, against 16.12% for popularity | [All horizons and intervals](docs/METHODOLOGY.md#calibration-for-the-opening-draft) | [Calibration and cutoff tests](tests/unit/calibration.test.ts) |
| Across 28,453 team-games, teams played plans rated more than five bans deep 2.9 times as often as plans rated closed | [Board study](docs/board-check.json) | `python -m pipeline.board_check` |
| The weakest game in a suggested order took 3.6 bans to close on average, against 2.7 for choosing the strongest plan first | [380 matchups](docs/burn-check.json) | `npm run check:burn` |

GRID supplies the opening draft, sides, positions and results. Leaguepedia supplies historical rosters and champion pairs. The coach supplies player requests and chooses which branches to play.

The 931 checks include 755 unit tests, 62 browser tests and 114 Python tests. Run `npm run coverage` for the decision core coverage report.

## Run it

Use Node.js 24. The checkout includes the app data.

```sh
npm ci
npm run dev        # http://127.0.0.1:5173/
```

Or `docker compose up --build` and open `http://127.0.0.1:4173/`. Run the checks from the project root.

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

## Licence

The source uses the [MIT licence](LICENSE). GRID data is licensed for the hackathon. The repository ships derived aggregates. Leaguepedia draft and pool data use CC BY-SA 3.0. [Data sources and terms](docs/DATA.md).

Burn Order isn't endorsed by Riot Games and doesn't reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
