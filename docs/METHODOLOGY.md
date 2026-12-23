# Methodology

## How the draft adapts

A coach picks where to invest resources and how to win fights. Players can ask for specific champions, roles in a fight or pick timing. [The lineup solver](../src/core/lineup.ts) combines those requests with player pools, recorded locks, bans and Fearless restrictions.

At the opening decision, Cloud9 can field 27,979 qualifying lineups around a bot carry playing front to back. Switching to mid and jungle leaves 12,089. Asking the team to catch isolated targets leaves 6,138. The [browser test](../tests/browser/coherence.spec.ts) verifies the recommendations at each step. [Solver checks](../tests/unit/adaptive.test.ts) compare the counts and top scores with direct enumeration across 49 combinations.

[The staff guide](adaptive-draft.md) explains how player preferences, observed pairs and matchup evidence affect the ranking. The sections below cover opponent demand, scouting, the cost of bans and planning across games.

The Cloud9 vs FlyQuest replay uses a GRID data pack built for the morning of the match. The browser rebuilds other historical series from Leaguepedia drafts dated before each series. Riot ranked timelines supply champion traits.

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

The forecast uses matches played before Cloud9 Kia faced FlyQuest on 23 May 2026. Its top five included the recorded action for 55 of the 100 turns
(`tests/fixtures/parity.json`).

### Any team, any league, any day

GRID's feeds cover four leagues. For every other matchup `pipeline/asof.py` reads the same features, with the same
half-lives and shrinkage, from every draft on Leaguepedia, and rebuilds the memory for the day a series starts: only
games played before that day count, so a series from any league is forecast from what was known that morning.
The weights are fitted on a seeded sample of 2,600 Fearless series from July 2025 to June 2026, and every decision of
all 1,705 Fearless series from July to 9 December 2026 scores them ([forecast-check.json](forecast-check.json); 95%
intervals resample whole series 1,000 times).

| Held-out decisions, July to December 2026 | Decisions | Model top 5 | League meta top 5 | Scouting sheet top 5 | Gap over meta, points | Log loss (model / meta) |
|---|---:|---:|---:|---:|---:|---:|
| Picks, major leagues | 7,600 | 48.3% (46.9 to 49.6) | 22.6% | 24.4% | +24.3 to +27.0 | 3.13 / 4.01 |
| Bans, major leagues | 7,598 | 52.9% (51.6 to 54.1) | 38.1% | 36.0% | +13.3 to +16.2 | 3.09 / 3.68 |
| Picks, Games 3 to 5, major leagues | 2,220 | 48.3% (46.4 to 50.3) | 22.5% | 25.2% | +23.4 to +28.0 | 3.12 / 3.99 |
| Bans, Games 3 to 5, major leagues | 2,219 | 59.2% (56.8 to 61.4) | 39.8% | 39.2% | +16.7 to +21.9 | 3.00 / 3.62 |
| Picks, every league (68) | 39,470 | 44.3% (43.7 to 44.9) | 21.9% | 24.0% | +21.8 to +23.0 | 3.34 / 4.12 |
| Bans, every league (68) | 39,289 | 51.4% (50.8 to 52.0) | 31.3% | 31.3% | +19.4 to +20.9 | 3.19 / 3.92 |

League meta is each champion's recency-weighted rate over every league; the scouting sheet adds the region's and the
team's own habits to it. The major leagues are LCK, LPL, LEC, LCS, LTA and the international events.

`src/core/asof.ts` builds the same memory in the browser from the file the app ships, in well under a second. The fixture
`tests/fixtures/asof-parity.json` holds Python's ten likeliest champions and their chances at every decision of four series
(Worlds, LCK, LCS and LFL), and `tests/unit/drafts.test.ts` requires the browser to give the same chances to eight decimals.

**Strength.** Each team's chance in a game comes from results alone: an Elo rating per team on top of a rating per home
league, which moves only when teams of two leagues meet, and a logistic model of the blue side's wins on the rating gap.
Fitted on games before July 2026, it calls the winner of 61.9% of the 4,693 games after it (log loss 0.645 against 0.693 for a
coin), and 61.7% of the 1,270 between teams of two home leagues.

## 3. The series simulation

`src/core/simulate.ts` plays the rest of the series 400 times from the current slot. The forecast,
with each team's own habits and each player's pool, drafts for both teams. Each game's winner is drawn from team strength and side: Elo ratings over
every GRID game before the pack date, and a logistic model of blue-side wins on the rating gap
fitted on the pre-game ratings (`team_strength` in `pipeline/pack.py`). The next game's side and
draft order are drawn from what losers chose in 247 game changes of 2026 (red side 78%, first pick 58%).

The series outlook uses the score, team strength and side. The `fate` function sums the probabilities of every possible score to calculate each team's series win probability and the chance of reaching each later game.

From the finishes it reads, for each team and champion, the share in which the team picks it later
in this game and the share in which it picks it in this game or a later one. Each share is combined
with league meta when an earlier calibration is available. The [date check](../src/core/advice.ts) otherwise returns the raw simulation share.

**What they want** lists the opponent's champions with both estimates and one option per row.
The [live filter](../src/core/liveAdvice.ts) verifies each option against the current locks, player limits, pins and plan. A pass removes an option from the current decision. A champion can still appear in the opponent's forecast when taking or banning it would rule out the coach’s plan. These are individual alternatives, each evaluated from the same position.

- **Ban it** when a ban is our next action. The list is sorted by the chance in this game, because a ban lasts one game.
- **Ban now or take at slot n** when a ban is our next action and one of our players can take the
  champion at our next pick, slot n: a ban removes it for this game, a pick removes it for the series.
- **Next pick** identifies a champion in the proposed window. **In the five** marks another member of the projection. **Alternative pick** means the solver found a different legal five with that champion. These options require evidence for our player in an open role. The list sorts by estimated demand before the series ends because picks are burned for both teams. The estimate of our own later use has a separate calibration.
- **Ban it at slot n** when a pick comes before the next ban. **Expect it** appears after the last ban.

### Calibration on GRID's held-out series

`tests/eval/simulation.eval.ts` runs the browser code on 55 series from 1 May 2026 (the 58 above less the
three with a game whose draft GRID records only in part, since the check replays every game), each with the
latest monthly pack built before it started. At slots 1, 7, 13 and 17 of every game it simulates the
rest of the series 400 times, the number the app uses, and records for every team and legal champion
the simulated share, two priors and what the team then picked
([simulation-check.json](simulation-check.json)).

The priors are what a scouting sheet written before the game would say. Each spreads the picks the
team has left (in this game, or in this game and every game the series can still reach) over the
champions still legal:

- **league meta**: in proportion to the recency-weighted league pick rate;
- **team habit**: in proportion to the team's own recency-weighted picks.

### Calibration for the opening draft

The Cloud9 vs FlyQuest replay uses [coefficients fitted before 23 May](../src/data/calibration-showcase.json). The calibration has 24 GRID series with 59 games from 2 May through 22 May. The [check](showcase-check.json) covers all 31 remaining series with 103 games, including the showcase. The inputs are simulated demand and league popularity. Each series uses its own earlier monthly forecast. The cutoff controls the calibration step separately from the fit of those forecasts.

| Remaining picks covered by the five highest estimates | Combined | League popularity | 95% interval for difference in percentage points |
|---|---:|---:|---:|
| Current game | 19.24% | 16.12% | +1.00 to +5.11 |
| Rest of the series including the current game | 13.45% | 13.21% | −1.58 to +1.75 |
| Later games only | 12.03% | 11.41% | −1.44 to +2.57 |

At each checkpoint, count the remaining picks among the five highest estimates. Sum those hits across checkpoints and divide by the total number of remaining picks. Section 2 scores a single next action. The table above measures coverage over each longer horizon, with 95% intervals from 2,000 resamples of complete series.

With the licensed evaluation data, run `npm run check:simulation` to produce the per-series rows, then `npm run check:showcase` to [refit and score](../tests/eval/showcase.eval.ts). The latter checks the cached series split and reproduces the coefficients below before it writes either artifact. With the public checkout, `npm test` checks the saved report, date boundaries and runtime selection.

### July reference fit

For comparison the original study fits four logistic models on the 40 series that started before 1 July 2026 and scores them on the 15 series that started afterwards (44 games). The May showcase occurs inside this longer fitting window. The app only uses these coefficients for GRID data dated 1 July or later.

| Model | Inputs |
|---|---|
| League meta | the league meta prior |
| Scouting sheet | league meta and team habit |
| Simulation | the simulated share |
| Shown | the simulated share and league meta. July reference estimate from `src/core/calibration.ts` and `src/data/calibration.json` |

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

The July check resamples all 15 series with replacement 2,000 times. Keeping each series together preserves the relationship between picks. In the current game, the July reference estimates covered 18.9% of remaining picks against 16.6% for league popularity. The draft forecast includes team habits. A separate set of coefficients in `laterGames` estimates whether the team will want a champion in a later game.

The following table compares the July reference estimates with observed frequencies.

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

### The same check for every league

For Leaguepedia matches the app simulates with the section 2 forecast, rebuilt as of the series' morning. It uses raw simulation shares for dates before 1 September 2026. Starting on that date, it uses the Leaguepedia calibration. `npm run check:asof` (`tests/eval/asof.eval.ts`) runs the browser code on 600 Fearless series drawn with a fixed seed from
the file the repository ships, so anyone can repeat it: 200 from July and August 2026 fit the calibration, and 400 from
September to 9 December (1,201 games) check it ([simulation-check-asof.json](simulation-check-asof.json)). The forecast's weights
were fitted on series before July.

| Check set, 400 series | Pairs | Log loss: league meta | Scouting sheet | Simulation | Shown |
|---|---:|---:|---:|---:|---:|
| Their picks later in this game | 1,468,728 | 0.0897 | 0.0884 | 0.0828 | 0.0828 |
| Their picks before the series ends | 1,468,728 | 0.1772 | 0.1741 | 0.1677 | 0.1678 |
| A team's picks in a later game: what taking a champion costs us | 1,326,962 | 0.1354 | 0.1338 | 0.1284 | 0.1285 |

| Top five of a slot: share of the team's real picks they hold | League meta | Scouting sheet | Simulation | Shown | Shown minus meta, 95% interval |
|---|---:|---:|---:|---:|---:|
| Picks later in this game | 16.2% | 18.1% | 24.2% | 24.3% | +7.4 to +8.7 points |
| Picks before the series ends | 12.4% | 14.0% | 15.9% | 15.8% | +2.8 to +3.9 points |
| Picks in a later game | 10.0% | 11.1% | 13.0% | 12.8% | +2.2 to +3.5 points |

Over this larger and wider set the simulation beats popularity and the scouting sheet at all three horizons, most for
the game being drafted, and the chances shown are the ones that came true (ranges with 1,000 pairs or more):

| Chance shown | Range | Pairs | Predicted | Observed |
|---|---|---:|---:|---:|
| this game | 0% to 2% | 1,066,434 | 0.4% | 0.3% |
| this game | 2% to 5% | 170,835 | 3.3% | 3.2% |
| this game | 5% to 10% | 136,869 | 7.2% | 7.4% |
| this game | 10% to 20% | 83,401 | 13.5% | 14.0% |
| this game | 20% to 35% | 10,971 | 23.7% | 23.2% |
| before the series ends | 0% to 2% | 783,651 | 0.5% | 0.5% |
| before the series ends | 2% to 5% | 199,558 | 3.3% | 3.3% |
| before the series ends | 5% to 10% | 177,179 | 7.3% | 7.1% |
| before the series ends | 10% to 20% | 180,124 | 14.3% | 14.0% |
| before the series ends | 20% to 35% | 105,164 | 25.9% | 26.0% |
| before the series ends | 35% to 50% | 21,880 | 40.0% | 37.7% |
| before the series ends | 50% to 100% | 1,172 | 53.3% | 52.2% |
| in a later game | 0% to 2% | 795,797 | 0.5% | 0.5% |
| in a later game | 2% to 5% | 203,251 | 3.3% | 3.3% |
| in a later game | 5% to 10% | 153,440 | 7.2% | 7.1% |
| in a later game | 10% to 20% | 129,346 | 14.1% | 14.2% |
| in a later game | 20% to 35% | 42,760 | 24.7% | 23.6% |
| in a later game | 35% to 50% | 2,331 | 39.0% | 36.1% |

## 4. The scouting report

Scout opens on three answers, each with its counts: the ban and the pick a team repeats most, the plan or the champions that
gain most between Games 1 and 2 and Games 3 to 5, and the player who runs dry most often (`src/core/digest.ts`). A plan makes the
headline only when its share moves by ten points or more, in three drafts or more, by at least one standard error for the number of
drafts; otherwise the champions that come out late do. For the showcase teams the counts are GRID's 2026 games; for
any other team `src/core/report.ts` makes the same tallies from every league's drafts over the year before the series.
Underneath:

- **What repeats**: each ban and pick as "n of N games", with first bans, first picks and record.
- **Games 3 to 5**: the share of picks taken from the player's five most-played champions, by game
  number, against every 2025-26 GRID series, and the champions whose share moves most between Game 1
  and Games 3 to 5. Series that last longer are not a random sample, so the reference fact compares
  the same players in the same series: in the 26 series that went to Game 5 before 23 May 2026, the
  share falls from 54% in Game 1 to 27% in Game 5.
- **The plans they run**: the share of the team's drafts that can execute each plan of section 7, in Games 1 and 2 and in Games
  3 to 5, against its league.
- **Openings**: every draft since July 2025 that started with a player one ban phase from empty (section 5).
- **First fifteen minutes** (LCS and LEC teams, from GRID's positions): per side, jungle start side and camp, first scuttle, first epic monster,
  first blood, gold at 15:00 and the jungler's position at 3:15 or the team's kills before 10:00 on a
  12 by 12 map grid. Each figure comes with its count.

## 5. Whose pool runs dry

Fearless empties one player at a time. `src/core/players.ts` counts, for each of the ten players and each
game, the **proven** champions still open: two or more stage games in the role in the 365 days before the
series, not burned by an earlier game, not banned or taken in this one, plus any pick the coach adds. A player with fewer
than three proven champions (a rookie, a role swap) keeps the whole pool, and one who is not established (fewer than 15
stage games in the role, or fewer than five proven champions) is never called dry: the same rule as the study below. The board's numbers for
games ahead are the middle of 400 simulated finishes of the series (section 3): half of them leave the player
at least that many.

When an established player of the other team is down to as many proven champions as you have bans, up to one
ban phase, the app says so first. In the showcase series that player is FlyQuest's support: Cryogen starts
the series with 8 proven champions and has 7, 5, 3 and 1 left when Games 2 to 5 begin.

### How often it happens, and what it is worth

`python -m pipeline.dry_pools` measures this on every complete Fearless series on Leaguepedia since July 2025,
all leagues: 5,770 series between the same two team names throughout, in which no champion is picked twice. That is the format the leagues play: of the
5,858 complete multi-game series since July 2025, 98.8% never repeat a champion, and all 1,027 in the major
leagues do so (`formats` in the results). It reads established players only (15 or more stage games in the role
and five or more proven champions before the series), in the 4,736 series where a team has at least four of them,
and takes the thinnest player of each team when the draft starts (`docs/dry-pools.json`). A team-game counts when
four of the five players who play it are established, so a substitution can add one from one game to the next.

| Teams with a player on three proven champions or fewer | Game 1 | Game 2 | Game 3 | Game 4 | Game 5 |
|---|---|---|---|---|---|
| All leagues | 0% (0 of 8,224) | 3% (250 of 8,230) | 15% (670 of 4,453) | 30% (411 of 1,372) | 50% (292 of 587) |
| LCK, LPL, LEC, LCS, LTA and international events | 0% (0 of 2,047) | 1% (14 of 2,047) | 4% (50 of 1,193) | 12% (41 of 351) | 24% (35 of 147) |

In Games 3 to 5 such a player has 2.47 proven champions left on average; the other team bans
0.44 of them, and all of them 6% of the time. Champions also go to picks, and a ban made after the player has picked
takes nothing away, so the same question is asked again at the moment that counts: in the 1,173 of these drafts whose order is
on record, at least one of the champions left was still open when that player's own pick was made 86% of the time
(`openAtPick`), and 84% in the major leagues (120 drafts): pools there are deeper, and the opening is just as rarely taken. The share
of thin players moves with the definition, as it must; the share with one still open stays
between 84% and 90% under each of seven definitions (one, two or three stage games to be proven; 10, 15 or 25
games and four, five or six proven champions to be established), all in `docs/dry-pools-sensitivity.json`
(`python -m pipeline.dry_pools --sensitivity`).

Does it matter? For these team-games in Games 2 to 5 (1,623, from 942 series), the player ends up on a
champion that is not proven 59% of the time. A logistic regression of the other team's win on the Elo
difference (from every Leaguepedia result since January 2025), the side and that fact gives +0.21 log-odds (95%
interval +0.02 to +0.41, resampling series): +5.3 points of win rate in an even game (+0.5 to +10.2).
The test, its sample and its controls were written down before it was first run, on real series, with team
strength and side accounted for. Under the seven definitions the effect runs from −0.1 points (three stage games to be
proven) to +9.8 (six proven champions to be established), and is between 3.9 and 5.8 under the other five. What it measures is where the player ends up. Openings closed outright are rare, 152 of the 1,375
drafts with one to three champions left and a known order, and the same regression on them gives +1.0 point (−7.9 to +9.8).

### Every opening, listed

`src/core/openings.ts` finds these drafts in the browser, from the file the app ships, by the study's rule. A test requires the
same 1,623 as the Python study on every field: the series and game, the player, the champions left, the ones the other team banned, the ones still
open at the player's pick, what the player ended up on and who won (`tests/fixtures/openings.json`). Scout lists a team's own and those across from it,
and each row opens its game on the board.

Cloud9's record, as of 9 December 2026: 44 Fearless series since July 2025, and 17 drafts in 8 of them against an opponent
this thin. In 16 of the 17 a proven champion was still open when that player's turn to pick came; the one closed was Leona, which
Cloud9 picked before 100 Thieves' Eyla could. Its own players were this thin at the start of 3 drafts.

### The bans to make

`src/core/openers.ts` answers the joint question of a ban phase. For any set of bans it recounts every plan of
the other team (section 7): the bans it still needs to close, and the share of its drafts that are gone. The
best three are found by trying every trio of the ten champions that hurt most alone; a set is better when it
takes more depth, each plan weighted by how often the team runs it at this stage of a series, then when it
removes more drafts. `tests/unit/openers.property.test.ts` compares the search with brute force over every set
on small pools. On a ban turn, `src/core/turns.ts` checks opponent pool depth, expected demand and the cost to the active five. The series log ranks safe bans by their effect on the opponent's plans. On a pick turn, `projectedPicks` in `src/core/moves.ts` lists the live five with the proposed locks first.

## 6. One model in two languages

The browser recomputes the forecast from the pack with the same features. `pipeline/parity.py`
writes Python's probabilities for all 100 showcase decisions, and `tests/unit/parity.test.ts`
requires the browser to give the same ranking and probabilities to nine decimal places. The forecast for
every other series has its own pair, `pipeline/asof.py` and `src/core/asof.ts` (section 2).

## 7. Game plans: what Fearless really burns

Each Fearless pick reduces the pool for both teams. The plan board measures how many bans would close a strategy such as protecting a carry or playing through mid and jungle.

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
| Time out of lane, 3:00 to 10:00 | Mid | 0.40 | 0.35 to 0.46 | 870 |
| Time out of lane, 3:00 to 10:00 | Support | 0.43 | 0.38 to 0.48 | 869 |
| Alone in an enemy side lane, 14:00 to 25:00 | Top | 0.25 | 0.20 to 0.29 | 870 |
| Share of the team's damage taken | Top / Jungle / Mid / Support / Bot | 0.73 / 0.57 / 0.71 / 0.66 / 0.48 | 0.44 to 0.76 | 4,349 |
| First legendary item (earlier is higher) | Top / Jungle / Mid / Bot | 0.29 / 0.29 / 0.18 / 0.21 | 0.11 to 0.35 | 3,480 |
| Jungler on the top half, 3:00 to 10:00 | Jungle | 0.03 | −0.05 to 0.11 | 870 |

The board reports jungle paths at team level.

### Open, closed, and the bans that close a plan

For one team at one moment, each role's candidates are the player's proven champions (two or more stage
games in the role in the year before, every league on Leaguepedia; the app can also count every stage pick, or
ask for three games) minus the champions burned by earlier games of the series, minus this game's bans and the
other team's picks, with the team's own picks fixed. A plan is open if one champion per role, all
different, meets every requirement. The number on the board is the fewest bans that close it: any
set that closes a plan removes a champion from every open draft, so `bansToClose` branches on the
champions of one open draft and deepens one ban at a time, bounded from above by the thinnest role or
requirement and from below by drafts that share no champion (each needs a ban of its own). It is exact: `tests/python/test_plans.py` checks it against brute force up to four bans on the shipped plans,
`tests/unit/plans.bruteforce.property.test.ts` up to five (the most the board answers) on coach-written plans, and
`tests/unit/plans.parity.test.ts` requires the browser to give Python's answer, closing set
included, on 300 problems.

### Fearless burns plans

Mean bans to close each plan (more than five counted as six, a closed plan as zero), by game of the
series, over 345 GRID series since July 2025 with every player's proven pool as of the series date; team-games:
Game 1: 649 · Game 2: 512 · Game 3: 308 · Game 4: 89 · Game 5: 32 (a team-game counts when every role still has a proven
champion). Drafts run: share of 1,230 and 456 team-games, every one with five known roles, whose five champions executed the plan.

| Plan | Game 1 | Game 2 | Game 3 | Game 4 | Game 5 | Run in Games 1-2 | Run in Games 3-5 |
|---|---|---|---|---|---|---|---|
| Mid-jungle | 4.0 | 3.4 | 2.8 | 2.2 | 1.6 | 22% | 23% |
| Topside | 4.8 | 4.1 | 3.2 | 2.8 | 2.0 | 50% | 35% |
| Front to back | 4.7 | 4.2 | 3.6 | 3.2 | 2.5 | 26% | 25% |
| Engage | 5.8 | 5.6 | 5.1 | 4.4 | 3.3 | 50% | 52% |
| Pick | 5.2 | 4.3 | 3.4 | 2.5 | 1.4 | 23% | 27% |
| Split | 3.3 | 3.0 | 2.7 | 2.4 | 1.9 | 12% | 17% |
| Poke | 5.2 | 4.6 | 3.8 | 3.1 | 2.3 | 20% | 17% |
| Early | 3.8 | 3.3 | 2.7 | 2.3 | 1.9 | 3% | 4% |
| **Plans needing 3+ bans (of 8)** | **7.2** | **6.6** | **5.4** | **4.3** | **2.6** | | |
| Plans already closed | 0% | 1% | 2% | 4% | 12% | | |

The table describes the teams that reached each game. Counting every champion with a single stage game, the plans
needing three or more bans go from 7.7 of 8 in Game 1 to 5.4 in Game 5 (`everyStagePick` in the same file).

### Does the board read real drafts?

`python -m pipeline.board_check` sets the board up for every team-game of every Fearless series on Leaguepedia
since July 2025, in every league, exactly as the app does when a draft starts: each player's proven pool as of the
series date, less the champions earlier games burned. It then asks two questions of the real drafts
([board-check.json](board-check.json); 28,453 team-games of 5,549 series, 227,624 plans).

| Bans to close when the draft starts | Closed | 1 | 2 | 3 | 4 | 5 | More than 5 |
|---|---:|---:|---:|---:|---:|---:|---:|
| Share of drafts that ran the plan | 12% | 21% | 24% | 26% | 28% | 29% | 36% |
| Plans | 14,525 | 31,905 | 39,002 | 39,471 | 32,826 | 25,022 | 44,873 |

A plan the board scores more than five bans deep is run 2.9 times as often as one it scores closed (95% interval
2.8 to 3.1, resampling series), the share rises with every ban of depth, and in each of the eight plans the closed
ones are the least played. For plans one to five bans deep: when the other team's bans and picks of that
game left no proven draft, the team ran the plan in 20% of games; when a proven draft survived, in 26% (gap 5.6
points, 4.9 to 6.4).

A deep plan is often also one the team likes, so a third check asks what the board adds to habit. A logistic model of "the
draft ran the plan" knows the plan, the phase of the series and how often the team's own drafts ran it over the year before
(shrunk to every team's rate by five drafts). Fitted on 20,017 team-games before July 2026, it is scored on the 8,436 after,
without and with the board's depth (`beyondHabit`):

| 8,436 team-games from July 2026 | Log loss |
|---|---:|
| The plan and the team's habit | 0.5523 |
| With the board's bans to close | 0.5504 (gain 0.0019, 95% interval 0.0015 to 0.0023) |

At the same habit, each ban of depth multiplies the odds of seeing the plan by 1.044 (1.038 to 1.051): 1.24 times from one ban
deep to more than five. So habit explains most of what a team plays, and the board adds what its pools still allow.

## 8. The burn order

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
  Taliyah from Game 2: mid-jungle 4 → 3"). The bans to close come from the same exact search as the
  board.
- **The suggestion.** Orders are scored by their weakest game's bans to close (more than five counts
  as six), then by the total, then by the drafts left (the sum of log10 of each game's draft count).
  The search walks the games depth-first, trying first the plans that thin most by the last game, so
  fragile plans are spent early and deep ones kept. It sets a bar on the weakest game, starting at the
  best it could reach without planned burns, and lowers it one ban at a time until orders are found,
  then once more, with 700 plan checks for each bar. The 30 best orders, and the order a staff gets by
  playing its deepest plan first, are then played forward exactly as the app shows them, with each draft
  steered, and the best of those is suggested. By default each plan is used once.

Tests: `tests/unit/burn.test.ts` checks that no champion is drafted twice, that a later game equals
the engine run on the thinned pools, the cost of each draft on the showcase, that the suggestion
fills every game ahead and is never weaker than a repeated single plan.

### Is the suggestion better than the obvious orders?

`npm run check:burn` (`tests/eval/burn.eval.ts`, the shipped pack only) plays four orders for every ordered
pair of the 20 GRID teams with pools: a best-of-5 from Game 1, the other team's likely burns from 120
simulated finishes, each order played forward by the same `burnOrder` (`docs/burn-check.json`).

| 380 matchups | Weakest game: mean bans to close | Total over five games | Games one or two bans close | Median drafts left in the weakest game |
|---|---|---|---|---|
| Suggested (each plan once) | **3.6** | 24.2 | 0.40 | 4,080 |
| Best plan now: each game files the deepest plan left | 2.7 | 22.4 | 0.62 | 2,754 |
| One plan: the deepest in Game 1, every game | 2.7 | 22.6 | 0.84 | 2,576 |
| Random order of five different plans (mean of five) | 1.9 | 18.5 | 1.25 | 3,073 |

Matchup by matchup, the suggested order's weakest game is deeper than "best plan now" in 253, equal
in 127 and never shallower: the search always weighs that order too, played forward the same way. Against
"one plan" (which may repeat a plan) it is deeper in 218, equal in 125 and shallower in 37. Spending the best
plan first is what a staff does without the tool, and it leaves the deciding games thinnest. The measure is
the board's bans to close, with the orders' drafts and the likely burns counted; real drafts follow those
numbers (section 7).

### Who burns a team's plans

`python -m pipeline.plan_eval --self-burn` measures, for every team-game from Game 2 on in the same
GRID series as section 7, each plan's depth with nothing burned, with only the team's own earlier
picks burned, with only the opponent's, and with both. The depth lost is split between the two
sides by the average of each side's effect added first and added second. A plan the team's pools
cannot run even with nothing burned is left out, which is why the cell counts below are not eight per
team-game.

| From Game 2, 277 series | Plan cells | Bans-to-close lost | Own picks' share | Pushed within one ban phase | Own picks alone did it | Opponent alone did it |
|---|---|---|---|---|---|---|
| Game 2 | 4,074 | 2,180 | 53% | 287 | 107 | 92 |
| Game 3 | 2,452 | 2,840 | 53% | 533 | 168 | 115 |
| Game 4 | 710 | 1,283 | 53% | 270 | 75 | 40 |
| Game 5 | 260 | 648 | 52% | 146 | 32 | 20 |
| **All** | **7,496** | **6,951** | **53%** (51.9% to 54.1%, 95%, resampling series) | **1,236** | **382** | **267** |

A team's own picks take a little more than half of what Fearless burns from its plans, about the same
share in every game (53% in Game 2, 52% in Game 5). That is the case for planning the order: half of the burning is a
decision the team makes itself. "Pushed within one ban phase" counts plans that needed 3 or more bans
with nothing burned and fewer than 3 with both teams' earlier picks burned; the last two columns count
those where one side's picks alone were enough to do it.

## 9. The league library and the coach's own data

The plan board needs only pools, traits and plans, so it works for any team with a pool. The league
library holds the 512 teams from 62 leagues with ten or more stage games in the year, each with the line-up of its latest
game. The browser counts it from the draft file (`libraryFrom` in `src/core/library.ts`), and a test requires the same teams,
line-ups and pools as `pipeline/library.py` builds from the scoreboards; a coach can also type a team in (five players and their champions) or edit any team's pools:
drop a champion a player will not play, add one being practised. The plans are editable too: hide a
measured plan, or write one from champion classes and measured traits; the editor shows how many
champions in the team's pools meet each need as it is written. Every edit flows into the board, the
burn order, the forecast's pool features and the Brief.

## 10. Any series, as of its own morning

`pipeline/drafts.py` packs every complete game on Leaguepedia from January 2025 to 9 December 2026 into
`public/data/drafts.bin`: 26,823 games, 22,586 of them with the order of the draft, at 57 bytes a game before compression and
1 MB after. `src/core/drafts.ts` reads it whole. When a series opens, everything the app says about it is counted again
from the games before its first day: both teams' pools, line-ups, habits and reports, the league and regional meta, the pairs of
champions, team strength and the forecast (`src/core/asof.ts`). No count includes a game played on that day or after it. 6,866
series with their drafts on record open this way, offline. A test loads the showcase series from the file and
from Leaguepedia's recorded answers and requires the same record, line-ups and pools.

### Matches played since

`src/core/wiki.ts` reads Leaguepedia's public Cargo API from the browser, with no server of ours in between. A
team's matches since the file was built come from the match schedule: played, live (a score but no winner) and coming. A
played or live series loads in two requests. The first joins the match's scoreboards to the pick-and-ban table:
every player-game with its champion and role, each game's blue side (the scoreboard's Team1), the team that drafted
first (the pick-and-ban table's Team1, which differs under 2026's First Selection), the winner, the patch and the
20 actions in order. The second asks Leaguepedia to count, per player, role and champion, the ten players' stage
games in the 365 days before the series began: the pools of section 7 by the league library's rule (`championPool`,
the twin of `champion_pool` in `pipeline/library.py`). A coming match reads each team's latest line-up and its
pools as of the day, also in two requests. Answers are reused for ten minutes, and a request Leaguepedia refuses
for load waits 2, 5, 10, 20 then 30 seconds before the next try.

The loaded series becomes a record in the showcase's shape, so every view replays it the same way: the game tabs,
"Play the real ban", the boards as of each game. A finished series opens before its last game; a live one opens on
the game about to be drafted, with the games so far burned. `tests/unit/wiki.test.ts` loads the showcase series
from Leaguepedia's recorded answers and requires GRID's official record: all 100 draft actions with their teams,
the sides, the first drafters and the winners of the five games, and for every player each pool count the data
pipeline computed for the same day.
