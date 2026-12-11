# Methodology

Burn Order answers five questions a coaching staff asks before and during a Fearless series:

1. What does this opponent repeat in the draft?
2. How does their draft change in Games 3 to 5, when the champions played earlier are gone for both teams?
3. Given everything burned so far, what should we ban this game, and what should we take before they can?
4. Which of our game plans, and of theirs, survive Fearless, and how many bans does each take to close?
5. In what order should we spend our plans, when every pick we make burns a champion we might need later?

Every number comes from code over GRID's official match feeds. There is no language model in the product.

## 1. From feeds to games

`pipeline/grid.py` reads each GRID series feed once and keeps the ordered draft, positions and net
worth of all ten players every 5 seconds up to 15:00, kills, level-ups and objectives
([data page](DATA.md)). `pipeline/features.py` assigns roles from where each player stands in the
first eight minutes and computes the early-game facts an analyst notes from a VOD: the jungler's
first camp and start side, the first scuttle, the first epic monster, first blood and gold at 10:00
and 15:00. Every function is pure and tested on hand-built games (`tests/python/test_features.py`).

## 2. The forecast: one draft action at a time

`pipeline/forecast.py` scores every champion that is still legal at a slot (not banned or picked
this game, not burned by an earlier game of the series) and normalises the scores with a softmax: a
conditional logit. Each score is a weighted sum of a few named features:

| Feature | Picks | Bans |
|---|---|---|
| League meta: recency-weighted rate for this action, and for this phase of the draft | ✓ | ✓ |
| Regional meta (LCS, LEC, LCK, LTA) against the league | ✓ | ✓ |
| The team's own habit against its region | ✓ | ✓ |
| Player pool: the rostered player's recent games on the champion, in a role still open | own team | the opponent's player |
| Role fit: how well the champion fills a role still open | own team | the opponent |
| Pairs: lift of the champion next to the team's picks | synergy | partner of the opponent's picks |
| Answers: lift of the champion picked into the other side's picks | answer | answer to the team's own picks |
| Flex: the champion plays more than one role | ✓ | |
| Bans the team made earlier in this series (bans reset every game) | | ✓ |
| Player pool in Games 3 to 5 | ✓ | ✓ |

Counts decay with half-lives of 28 days (meta), 75 days (team habits, pairs) and 120 days (player
pools). The memory learns a series only after all its decisions are emitted, so no decision sees
its own series. Weights are fitted by maximum likelihood with L-BFGS and a small L2 penalty.

### Held-out evaluation

`pipeline/evaluate.py` fits on the 673 series that started before 20 April 2026 and scores every
decision of the 58 series that started on or after 1 May 2026 ([evaluation.json](evaluation.json)).

| 1,700 decisions each | Model top 5 | League meta top 5 | Model top 1 | Log loss (model / meta) |
|---|---:|---:|---:|---:|
| Picks | 46.2% | 24.8% | 17.2% | 3.27 / 3.94 |
| Bans | 54.5% | 42.1% | 20.2% | 3.14 / 3.59 |
| Picks in Games 3 to 5 (560) | 46.3% | 26.1% | 16.8% | 3.36 / 3.89 |

The per-decision probabilities are calibrated: on the held-out picks, the temperature that
minimises log loss is 1.0, and the mean top-1 probability (15.4%) sits close to the top-1 hit rate (17.2%).

The showcase series (Cloud9 Kia vs FlyQuest, 23 May 2026) is never in the forecast's training. With the pack the
app ships, the real action was in the top five for 55 of its 100 draft actions
(`tests/fixtures/parity.json`).

## 3. The series simulation

`src/core/simulate.ts` plays the rest of the series 400 times from the current slot. The forecast,
with each team's own habits and each player's pool, drafts for both teams. Each game's winner is drawn from team strength and side: Elo ratings over
every GRID game before the pack date, and a logistic model of blue-side wins on the rating gap
fitted on the pre-game ratings (`team_strength` in `pipeline/pack.py`). The next game's side and
draft order are drawn from what losers chose in 247 game changes of 2026 (red side 78%, first pick 58%).

From the finishes it reads, for each team and champion, the share in which the team picks it later
in this game and the share in which it picks it in this game or a later one. Each share is combined
with league meta and calibrated (below).

**What they want** lists the opponent's champions with both calibrated chances and one option:

- **Ban it** when a ban is our next action. The list is sorted by the chance in this game, because a ban lasts one game.
- **Ban now or take at slot n** when a ban is our next action and one of our players can take the
  champion at our next pick, slot n: a ban removes it for this game, a pick removes it for the series.
- **Take it** when our next action is a pick and one of our players has played the champion at least
  twice this season in a role we still need. The list is sorted by the chance before the series
  ends, because a pick is burned for both teams. The row also shows what taking it costs: the
  calibrated chance that we would have picked it ourselves in a later game (its own calibration,
  checked below).
- **Ban it at slot n** when the next ban of ours comes after a pick, and **Expect it** when we have no ban left in this game.

### Calibration on held-out series

`tests/eval/simulation.eval.ts` runs the browser code on 55 series from 1 May 2026, each with the
latest monthly pack built before it started. At slots 1, 7, 13 and 17 of every game it simulates the
rest of the series 400 times, the number the app uses, and records for every team and legal champion
the simulated share, two priors and what the team then picked
([simulation-check.json](simulation-check.json)).

The priors are what a scouting sheet written before the game would say. Each spreads the picks the
team has left (in this game, or in this game and every game the series can still reach) over the
champions still legal:

- **league meta**: in proportion to the recency-weighted league pick rate;
- **team habit**: in proportion to the team's own recency-weighted picks.

Four logistic models are fitted on the 40 series that started before 1 July 2026 and scored on the
15 series that started after (44 games). The 40 include the showcase series: its forecast and simulation
never saw it, and the three calibration coefficients per horizon were fitted on a window that contains it.

| Model | Inputs |
|---|---|
| League meta | the league meta prior |
| Scouting sheet | league meta and team habit |
| Simulation | the simulated share |
| Shown | the simulated share and league meta. This is what the app shows (`src/core/calibration.ts`, coefficients in `src/data/calibration.json`) |

| Check set, 15 series | Pairs | Log loss: league meta | Scouting sheet | Simulation | Shown |
|---|---:|---:|---:|---:|---:|
| Their picks later in this game | 48,240 | 0.0989 | 0.1018 | 0.1029 | 0.0980 |
| Their picks before the series ends | 48,240 | 0.1814 | 0.1877 | 0.1881 | 0.1816 |
| A team's picks in a later game: what taking a champion costs us | 40,080 | 0.1424 | 0.1467 | 0.1430 | 0.1413 |

| Top five of a slot: share of the team's real picks they hold | League meta | Scouting sheet | Simulation | Shown | Shown minus meta, 95% interval |
|---|---:|---:|---:|---:|---:|
| Picks later in this game | 16.6% | 16.3% | 16.4% | 18.9% | +0.3 to +4.4 points |
| Picks before the series ends | 13.8% | 13.5% | 12.0% | 13.2% | −1.9 to +0.6 points |
| Picks in a later game | 11.7% | 11.4% | 11.9% | 11.7% | −2.4 to +2.4 points |

The intervals resample the 15 check series with replacement 2,000 times, because picks inside one series
are not independent. For the rest of the current game, the chances the app shows have the lowest log loss of
the four, and their top five holds 18.9% of the team's real picks against
16.6% for league meta, a gap of +0.3 to +4.4 points. Before the series ends, and in later
games, they match league meta. A sheet that adds each team's own habit, as fitted on May and June, scores
worse than league meta alone on the series from July on, which is why the app leaves the team habit to the
forecast that drafts inside the simulation. The chance that we would play a champion in a later game has
its own calibration (`laterGames` in `src/data/calibration.json`).

The chances the app shows, against what happened on the check set:

| Chance shown | Range | Pairs | Predicted | Observed |
|---|---|---:|---:|---:|
| this game | 0.0% to 2.0% | 32,238 | 0.5% | 0.5% |
| this game | 2.0% to 5.0% | 6,895 | 3.2% | 3.8% |
| this game | 5.0% to 10.0% | 6,018 | 7.3% | 7.2% |
| this game | 10.0% to 20.0% | 3,047 | 12.6% | 12.0% |
| before the series ends | 0.0% to 2.0% | 23,522 | 0.6% | 0.6% |
| before the series ends | 2.0% to 5.0% | 6,947 | 3.2% | 4.1% |
| before the series ends | 5.0% to 10.0% | 4,930 | 7.4% | 5.7% |
| before the series ends | 10.0% to 20.0% | 8,875 | 14.6% | 13.1% |
| before the series ends | 20.0% to 35.0% | 3,715 | 24.9% | 24.1% |
| before the series ends | 35.0% to 50.0% | 251 | 37.8% | 35.5% |
| in a later game | 0.0% to 2.0% | 20,668 | 0.6% | 0.5% |
| in a later game | 2.0% to 5.0% | 6,295 | 3.4% | 3.2% |
| in a later game | 5.0% to 10.0% | 6,219 | 7.3% | 5.6% |
| in a later game | 10.0% to 20.0% | 5,779 | 13.8% | 12.5% |
| in a later game | 20.0% to 35.0% | 1,115 | 23.9% | 22.3% |

The same file scores every single draft action of all 55 series with the browser code and the monthly packs:

| 1,620 decisions each | Forecast top 1 | Top 3 | Top 5 (95% interval) | League meta top 5 | Gap in points, 95% interval |
|---|---:|---:|---:|---:|---:|
| Picks | 14.4% | 31.1% | 43.3% (40.8% to 45.5%) | 21.6% | +19.1 to +24.1 |
| Bans | 18.5% | 39.6% | 51.5% (48.7% to 54.2%) | 39.9% | +9.2 to +13.9 |
| Picks, Games 3 to 5 (520) | 13.5% | 31.5% | 44.6% (40.2% to 48.8%) | 24.2% | +17.0 to +23.8 |
| Bans, Games 3 to 5 (520) | 20.0% | 40.0% | 51.5% (47.4% to 56.3%) | 37.5% | +10.8 to +17.6 |

Intervals resample the 55 series (38 for Games 3 to 5) 2,000 times.

## 4. The scouting report

The Scout view reads season aggregates from the pack:

- **What repeats**: each ban and pick as "n of N games", with first bans, first picks and record.
- **Games 3 to 5**: the share of picks taken from the player's five most-played champions, by game
  number, against every 2025-26 GRID series, and the champions whose share moves most between Game 1
  and Games 3 to 5. Series that last longer are not a random sample, so the reference fact compares
  the same players in the same series: in the 26 series that went to Game 5 before 23 May 2026, the
  share falls from 54% in Game 1 to 27% in Game 5.
- **First fifteen minutes**: per side, jungle start side and camp, first scuttle, first epic monster,
  first blood, gold at 15:00 and the jungler's position at 3:15 or the team's kills before 10:00 on a
  12 by 12 map grid. These are descriptive with counts. On held-out 2026 games, team-specific jungle
  positions at 3:15 predicted no better than the league norm, so the map reports what happened.

## 5. One model in two languages

The browser recomputes the forecast from the pack with the same features. `pipeline/parity.py`
writes Python's probabilities for all 100 showcase decisions, and `tests/unit/parity.test.ts`
requires the browser to give the same ranking and probabilities to nine decimal places.

## 6. Game plans: what Fearless really burns

A coach drafts a plan, not a list of champions: play through mid and jungle, protect the carry, pick
and catch. Fearless removes champions, and the plan board measures what that does to each plan of
each team, game by game.

### Plans as role requirements

`src/data/plans.json` defines eight plans. Each is two or three requirements such as "a mid who
roams" or "two engagers in top, jungle or support", each naming the roles that can meet it, how many
champions must, and a test on the champion's traits or classes. Every requirement says where its
evidence comes from: **checked on pro games**, **solo queue** or **champion class**. Choices that
belong to the team rather than to a champion, such as where the jungler paths, are shown as team
choices and never computed.

### Traits from solo queue, checked on pro games

`pipeline/traits.py` reads ranked games of Challenger and Grandmaster players in Korea, North America
and Europe West and of the 2026 pros' accounts, with their minute-by-minute timelines, and turns each
into one row per player (see `docs/DATA.md`). A champion's trait in a role is the mean over its games,
shrunk towards the role average by 40 games, then ranked from 0 to 100 among champion-roles with 40
games or more.

Solo queue never sees a pro game, so every 2026 GRID game checks it. Pearson r between the
champion's solo-queue percentile and what the same champion did in pro games (positions every five
seconds, box scores), with 95% intervals from resampling whole series
(`docs/plan-evaluation.json`, `traitsCarryToPro`). A pro player-game is one player in one game, so a role has two per game:

| Trait | Role | r | 95% interval | Pro player-games |
|---|---|---|---|---|
| Time out of lane, 3:00 to 10:00 | Mid | 0.40 | 0.34 to 0.46 | 870 |
| Time out of lane, 3:00 to 10:00 | Support | 0.44 | 0.39 to 0.49 | 869 |
| Alone in an enemy side lane, 14:00 to 25:00 | Top | 0.25 | 0.21 to 0.30 | 870 |
| Share of the team's damage taken | Top / Jungle / Mid / Support / Bot | 0.73 / 0.57 / 0.70 / 0.66 / 0.49 | 0.45 to 0.76 | 4,348 |
| First legendary item (earlier is higher) | Top / Jungle / Mid / Bot | 0.30 / 0.30 / 0.18 / 0.23 | 0.11 to 0.36 | 3,479 |
| Jungler on the top half, 3:00 to 10:00 | Jungle | 0.04 | −0.03 to 0.12 | 870 |

Jungle pathing does not follow the champion, so the board leaves it to the team.

### Open, closed, and the bans that close a plan

For one team at one moment, each role's candidates are the player's pool (stage games in the year
before, every league on Leaguepedia, and three or more ranked games in the role in the 60 days
before) minus the champions burned by earlier games of the series, minus this game's bans and the
other team's picks, with the team's own picks fixed. A plan is open if one champion per role, all
different, meets every requirement. The number on the board is the fewest bans that close it: any
set that closes a plan removes a champion from every open draft, so `bansToClose` branches on the
champions of one open draft and deepens one ban at a time, bounded by the thinnest role or
requirement. It is exact: `tests/python/test_plans.py` checks it against brute force, and
`tests/unit/plans.parity.test.ts` requires the browser to give Python's answer, closing set
included, on 300 problems.

### Fearless burns plans

Mean bans to close each plan (more than five counted as six, a closed plan as zero), by game of the
series, over 345 GRID series since July 2025 with every player's pool found; team-games: Game 1: 649 · Game 2: 512 · Game 3: 308 · Game 4: 89 · Game 5: 33.
Drafts run: share of 1230 and 456 team-games whose five champions executed the plan.

| Plan | Game 1 | Game 2 | Game 3 | Game 4 | Game 5 | Run in Games 1-2 | Run in Games 3-5 |
|---|---|---|---|---|---|---|---|
| Mid-jungle | 5.1 | 4.5 | 3.9 | 3.3 | 2.5 | 14% | 15% |
| Topside | 4.7 | 4.5 | 4.0 | 3.7 | 3.1 | 22% | 25% |
| Front to back | 5.0 | 4.7 | 4.0 | 3.8 | 3.1 | 17% | 18% |
| Engage | 5.9 | 5.9 | 5.8 | 5.5 | 4.7 | 49% | 52% |
| Pick | 5.1 | 4.4 | 3.7 | 3.0 | 2.0 | 18% | 20% |
| Split | 4.5 | 4.3 | 4.0 | 3.7 | 2.9 | 14% | 20% |
| Poke | 5.7 | 5.5 | 4.9 | 4.4 | 3.6 | 15% | 17% |
| Early | 5.4 | 5.2 | 4.8 | 4.3 | 3.8 | 5% | 7% |
| **Plans needing 3+ bans (of 8)** | **7.5** | **7.4** | **6.8** | **6.3** | **5.0** | | |

Plans built on one role thin fastest, because one player's pool carries them. Games that reach
Game 5 are not a random sample of series, so the table describes what Fearless did to these teams,
not a causal effect of game number.

## 7. The burn order

Under hard Fearless a team's own picks burn too: the five champions that execute Game 2's plan are
gone for Games 3 to 5. The burn order (`src/core/burn.ts`) plays a filed order forward from the
first game still ahead.

- **Each game's draft.** The most comfortable draft that executes the game's plan (stage games plus
  a tenth of solo-queue games), once the earlier filed drafts are burned. A champion a later filed
  plan leans on is steered away from: for every requirement of a later plan, each champion that can
  meet it costs the requirement's count over the number of champions that can (at most one), summed
  over every requirement of every later filed plan, times six stage games of comfort. A sole carrier
  of one later need costs six games of comfort; a champion that carries three later needs alone, 18.
- **The other team's burns.** The 400 simulated finishes of the series give, for each later game,
  the share of simulations in which the other team had picked each champion. The burn order counts
  the likeliest of those as burned, as many as the team picks on average by then.
- **What each draft costs.** For every filed game, the later games are played forward again without
  its draft burned; a later game that is deeper without it lists the champions it lost ("Takes
  Taliyah from Game 2: mid-jungle 5 → 4"). The bans to close come from the same exact search as the
  board.
- **The suggestion.** Orders are scored by their weakest game's bans to close (more than five counts
  as six), then by the total, then by the drafts left (the sum of log10 of each game's draft count).
  The search fixes a bar, starting at the best the weakest game could reach without planned burns,
  and walks the games depth-first, trying first the plans that thin most by the last game, so
  fragile plans are spent early and deep ones kept; each bar gets 500 plan checks. By default each
  plan is used once.

Tests: `tests/unit/burn.test.ts` checks that no champion is drafted twice, that a later game equals
the engine run on the thinned pools, the cost of each draft on the showcase, that the suggestion
fills every game ahead and is never weaker than a repeated single plan.

### Is the suggestion better than the obvious orders?

`npm run check:burn` (`tests/eval/burn.eval.ts`, the shipped pack only) plays four orders for every ordered
pair of the 20 GRID teams with pools: a best-of-5 from Game 1, the other team's likely burns from 120
simulated finishes, each order played forward by the same `burnOrder` (`docs/burn-check.json`).

| 380 matchups | Weakest game: mean bans to close | Total over five games | Games one ban phase closes | Median drafts left in the weakest game |
|---|---|---|---|---|
| Suggested (each plan once) | **5.5** | 29.3 | 0.00 | 36,135 |
| Best plan now: each game files the deepest plan left | 4.3 | 27.5 | 0.03 | 22,608 |
| One plan: the deepest in Game 1, every game | 4.8 | 28.0 | 0.15 | 30,510 |
| Random order of five different plans (mean of five) | 3.0 | 24.2 | 0.37 | 41,815 |

Matchup by matchup, the suggested order's weakest game is deeper than "best plan now" in 285, equal
in 92 and shallower in 3; against "one plan" (which may repeat a plan) deeper in 145, equal in 187
and shallower in 48. Spending the best plan first is what a staff does without the tool, and it
leaves the deciding games thinnest. The measure is the board's own (bans to close with the orders' drafts
and the likely burns counted), so this shows the search does what it claims; it is not a check against
match results.

### Who burns a team's plans

`python -m pipeline.plan_eval --self-burn` measures, for every team-game from Game 2 on in the same
GRID series as section 6, each plan's depth with nothing burned, with only the team's own earlier
picks burned, with only the opponent's, and with both. The depth lost is split between the two
sides by the average of each side's effect added first and added second. A plan the team's pools
cannot run even with nothing burned is left out, which is why the cell counts below are not eight per
team-game.

| From Game 2, 277 series | Plan cells | Bans-to-close lost | Own picks' share | Pushed within one ban phase | Own picks alone did it | Opponent alone did it |
|---|---|---|---|---|---|---|
| Game 2 | 4,072 | 1,423 | 51% | 101 | 42 | 37 |
| Game 3 | 2,450 | 2,015 | 52% | 215 | 55 | 45 |
| Game 4 | 709 | 923 | 54% | 130 | 34 | 26 |
| Game 5 | 259 | 505 | 54% | 84 | 21 | 16 |
| **All** | **7,490** | **4,866** | **52%** (50.8% to 53.3%, 95%, resampling series) | **530** | **152** | **124** |

A team's own picks take a little more than half of what Fearless burns from its plans, and slightly
more as the series goes on. That is the case for planning the order: half of the burning is a
decision the team makes itself. "Pushed within one ban phase" counts plans that needed 3 or more bans
with nothing burned and fewer than 3 with both teams' earlier picks burned; the last two columns count
those where one side's picks alone were enough to do it.

## 8. The league library and the coach's own data

The plan board needs only pools, traits and plans, so it works for any team with a pool. The league
library (`pipeline/library.py`, [Data](DATA.md#plans-pools-and-solo-queue)) holds 512 teams from 62
leagues; a coach can also type a team in (five players and their champions) or edit any team's pools:
drop a champion a player will not play, add one being practised. The plans are editable too: hide a
measured plan, or write one from champion classes and measured traits; the editor shows how many
champions in the team's pools meet each need as it is written. Every edit flows into the board, the
burn order, the forecast's pool features and the Brief.
