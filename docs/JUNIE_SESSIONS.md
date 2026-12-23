# Junie on Burn Order, session by session

The short version is in [AI_SHOWCASE.md](../AI_SHOWCASE.md). This page keeps what each session was asked, what it found and how I checked it. The prompts are at the end.

## The setup

- **PyCharm 2026.3** holds the project: the module in [`.idea/`](../.idea), seventeen shared run configurations in
  [`.run/`](../.run) and the [inspection profile](../.idea/inspectionProfiles/BurnOrder.xml), which Qodana
  also runs in CI.
- **Junie** 26.11.4, signed in with my JetBrains account on JetBrains AI Ultimate.
- **[`.junie/AGENTS.md`](../.junie/AGENTS.md)** gives Junie the project's rules before every task. The Fearless
  rule in `src/core/series.ts` is the single source of truth. The TypeScript forecast must match the Python
  one to nine decimals. Generated data is never edited by hand. Every published number comes from a run.

Every session below started by reading those rules, and none of them touched the forecast, the data pack or
a published figure.

## Session 1: property-based tests of the Fearless rules

The existing tests checked the rules on hand-built drafts. I asked Junie for properties instead: play a random
legal best-of-3 or best-of-5 series from an empty state, choosing any champion still available at every slot,
and check the rules after every action.

Junie read the rules module and the existing tests, pinned fast-check 4.11.0, and wrote
[`tests/unit/fearless.property.test.ts`](../tests/unit/fearless.property.test.ts):

| Property | Runs |
|---|---|
| No champion is picked twice in a series or used twice in a game | 100 series |
| Every earlier pick is burned with its game number, and earlier bans are free again | 100 series |
| Every game has 20 actions in tournament order, with five picks and five bans per team | 100 series |
| The series ends exactly at a winning majority | 100 series |
| Undo returns exactly the previous state | 100 series |
| Every unavailable champion is refused at every slot | 100 series |
| Each shipped calibration stays inside (0, 1) and rises with the simulated share | 1,000 cases |

The six series properties share one seed, so each checks the same 100 generated series.

It found no counterexample. To make sure the properties catch a broken rule, I broke `series.ts` three ways:
Game 1 picks never burned, a series that runs past its majority, and an undo that drops the wrong action.
Each one turned a property red.

## Session 2: a review of the decision core

I asked Junie to review six core modules and the three views that call them, looking for Fearless rule errors,
probabilities outside [0, 1], randomness outside the seeded generator, and edge cases a coach can reach. It
was to edit nothing and list only findings it had confirmed. Junie traced the code paths, ran 24 temporary
vitest checks against the shipped data, deleted them, and reported 13 findings.

I reproduced the main ones on the shipped pack:

- A new practice series between the two showcase teams, the default in "New series", was treated as the
  recorded series: the event header, the "Play the real ban" button and the recorded games appeared.
- In four team-roles (Team Heretics, Disguised, Shifters and LYON), the advice and the Fearless ledger
  credited a former player rather than the current roster.
- In Game 5, 12 of 88 rows gave this game a higher chance than the rest of the series, which in the last game
  is the same event.
- Picks that could no longer happen, because the opponent had no pick left or no game was left, showed a
  small chance instead of zero.
- For two teams with no Games 3 to 5 in the data, the Scout view compared Game 1 against 0 of 0 games.
- Ban explanations named the banning team's player for a feature computed from the opponent's pool.

## Session 3: the fixes

I gave Junie eight changes to make, covering nine findings (the former-player finding appeared in both the
advice and the ledger), with a regression test for each, and named the files it must not touch: the
forecast, the simulation, the calibration, the data pack and the parity fixture. It changed five source files
and added nine tests. Four findings stay as they are, for reasons Junie's summary states: the delayed-ban
wording, two baseline priors that only the published evaluation uses, and a reach table the interface never
reads.

Before committing, I recorded the forecast at all 100 showcase slots and the advice for both teams at each
slot, 300 states, before and after the change. No forecast probability changed in 600 rows. The advice changed
only where the fixes say: the impossible chances at the last pick of Games 1 to 4, and the Game 5 rows.
Decision-core coverage rose from 98.7% to 99.2% of lines and from 83.5% to 88.2% of branches, and the 171 unit
tests and 9 browser tests pass.

## Session 4: Junie in Air, inside PyCharm

For the Python side I worked from PyCharm itself. Air, bundled with PyCharm 2026.3, lists every Junie session
on the project, the three above included, and runs new ones next to the code. I asked Junie to make the
pipeline pass mypy, strict on the five core modules, with annotations and renames only, and to add the check
to CI.

Junie handed the five strict modules to a subagent and fixed the rest itself: typed counters and
dictionaries in the pack builder, a loop variable renamed where one name held two types, NumPy arrays typed as
`NDArray`, and the memory protocol's fields made read-only properties. mypy went from 55 errors to none, and
the [CI pipeline job](../.github/workflows/ci.yml) now runs it. I read the changes in Air's Review Code view, then
rebuilt the data pack and the parity fixture from the GRID games: both are byte-identical to the committed
files.

## Session 5: Qodana's findings

Qodana's first run on the public repository reported 14 findings in the pipeline code: loosely typed sorted
lists, two comparisons PyCharm reads as always true, an optional import without a fallback name, and a protocol
the parity adapter did not visibly satisfy. I set Qodana's scope to the pipeline, with the reason for each
category it leaves out written in [`qodana.yaml`](../qodana.yaml), and gave Junie the 14 findings with the same
rule as before: no computation, constant or output may change.

Junie fixed them with annotations, casts and narrowing checks, then ran Qodana's own linter image
(`jetbrains/qodana-python-community:2026.3`) locally to confirm zero findings, with mypy, Ruff and pytest
passing. I rebuilt the data pack and the parity fixture once more: both are byte-identical.

## Session 6: properties for the burn order, shared preps and the library

The product pass of 11 December added the burn order (`src/core/burn.ts`), shared preps and the saved store
(`src/core/prep.ts`) and the merge of library teams and pool edits into the pack (`src/core/library.ts`). I
gave Junie the three modules with the same rules as before: write properties with a fixed seed, do not weaken a
failing one, fix a real bug with the smallest change and keep the property as its regression test, and change
no forecast probability and no number the README quotes. The prompt, shortened, is at the end of this page.

Junie wrote [`burn.property.test.ts`](../tests/unit/burn.property.test.ts) (200 random orders over the showcase
series, with and without the opponent's likely burns, and 1,000 share maps),
[`prep.property.test.ts`](../tests/unit/prep.property.test.ts) (19 properties of share links and the saved store,
200 runs each) and [`library.property.test.ts`](../tests/unit/library.property.test.ts) (10 properties, 1,000 runs).
What they found:

- **A stale "Keeps" line.** In Game 1 of the showcase with mid-jungle, topside, split and early filed, the strip
  said a draft kept Ambessa for a later game that an earlier filed draft had already spent her in. Junie now
  checks each kept game against the champions burned before it. I put the old line back: the property fails on
  the same counterexample, and passes with the fix.
- **Shared preps and the saved store trusted too much.** Shrunk cases included a null notes field, an outsider as
  first drafter, a plan whose test was `true`, `replay: false`, and a saved store with `preps: null`. Each is now
  rejected or dropped field by field, keeping the valid entries.
- **A renamed player kept the old name in the forecast's memory.** Fixed in the merge.

Junie also reported two things it left alone to keep forecast probabilities unchanged: a champion both added and
dropped in one edit stayed in the forecast's pool while the board dropped it, and the suggestion's score was
computed on unsteered drafts. Neither changes a shipped number, so I fixed both: drops now win in both places,
and the suggestion reports the score of the order as the strip shows it. I also gave a typed team's champions
one game each in the forecast's pools, since a team typed in has no stage games yet.

## Session 7: Qodana's findings in the plan code

The first push of the plan board and the burn order ran Qodana on the new Python code for the first time: 26
findings (names shadowed from an outer scope in the plan engine and the evaluation, three chained comparisons,
three loose types), and the pipeline's test coverage had fallen to 82%, under the CI floor of 85%, because the
new data readers had no tests. Junie fixed the findings with renames and annotations only and wrote tests for the
readers of Leaguepedia scoreboards and ranked games, on small files written in a temporary folder. Coverage is
91%. I regenerated the plan parity fixture and the league library afterwards: both are byte-identical.

## Session 8: the ban what-if

A coach has three bans in the opening phase and eight plans to worry about, and one champion can hold up
several of them. I gave Junie that question as a feature to build from a specification: the two functions and
their types, how sets are compared and how ties break, a time budget (the showcase's first game in under 1.5
seconds), and the tests that decide whether it is right. The main one is an oracle: on small random pools, the
search must give the same answer as trying every possible set of bans. Junie worked in its own Git worktree
while I rewrote the plan engine in the main one.

It wrote `src/core/openers.ts` and two test files: 25 tests, among them agreement with the board's own engine
for every plan of both teams in all five games, the oracle, "each extra ban lowers a plan by at most one", and
the same answer when the pools are shuffled. It then broke its own code three ways (ignoring picked champions,
dropping the weights, dropping the tie-break), and a test failed each time.

To meet the time budget on the engine it had, Junie added an index that counted every possible draft in one
pass. My rewrite of the engine then made the index unnecessary: I asked Junie to remove it, it compared both
versions on 100 random problems, kept part of it for speed and reported the timings. When the boards moved to
proven champions only, the pools became small enough to drop the rest, and I did that by hand. The file went
from 222 lines to 121 and Junie's 25 tests passed unchanged, which is what they were for.

## Session 9: properties and review of the Leaguepedia importer

Burn Order reads any series from Leaguepedia in the browser: a team's schedule, a match's drafts joined to its
scoreboards, and the ten players' pools as of the day. The example-based tests check it against recorded answers
and against GRID's official record of the showcase series. I asked Junie for properties instead, over inputs no
recording holds: any pick-and-ban row, any set of stage games, any schedule row, any page size, any refusal from a
busy server, any sequence of loaded series, and then for a review of the importer and of how the browser keeps
loaded series.

It wrote [`tests/unit/wiki.property.test.ts`](../tests/unit/wiki.property.test.ts): six properties with a fixed seed,
1,000 runs in all. The 20 actions of a draft follow the tournament order with each drafter's numbered bans and picks
and a missing ban kept in its slot; a pool sums only the player's games in the role, falls back on every role for a
player new to it, and ignores row order; a schedule row is played, live, coming or left out exactly at the
boundaries; every page arrives once and in order however often the server refuses it; the browser keeps the newest
series and only the teams something still uses; a shared record survives a link, and a damaged one is dropped. It
then broke the code three ways (the drafters' fields swapped, the fallback to every role removed, old series never
dropped) and a property failed each time; I repeated the first myself before keeping the file.

The review listed ten findings, and I fixed seven, each with a test. The line-ups of a coming match came from one
query shared by both teams, so a team that had not played for a while could be crowded out: each team now has its
own query. Two teams whose names make the same id would have merged: the second now gets a suffix. An answer the
client could not read was kept as "no rows" for ten minutes: it is now an error and never kept. A page size of zero
would have looped. A shared record could put both teams on one side, one load could carry the same team twice, and a
record id could be one a browser sorts as a number: all three are refused now. The other three change nothing a
coach sees: line-up ties are broken by game id, which within a match is the game number; the client may read one
page past its row cap; and the matchup key joins two ids that never contain its separator.

## Session 10: the openings finder

The study behind the headline counts, in Python, every draft that started with an established player on three proven
champions or fewer. I wanted a coach to read those drafts one by one, for any team, in the browser. I gave Junie the
rule as the study has it, the types and function names to write, a time budget (a team's list while the coach
waits, all of them in under three seconds) and the answer it had to reach: `tests/fixtures/openings.json`, the
study's own 1,623 openings in 942 series, with the champions left, the ones banned, what the player picked and who won.

Junie wrote [`src/core/openings.ts`](../src/core/openings.ts) and two test files in its own Git worktree. Its list equals the
study's on every row and every field. It also wrote an encoder that packs made-up games into the draft file's
format, and compares the finder with a slow, direct reading of the rule on them: substitutes, players swapping
roles, missing bans, drafts without an order, series that repeat a champion. Three mutations failed as they should;
I added a fourth (a window one day short) and six tests turned red.

Then I changed the question. A ban made after the player has picked takes nothing away, so "how many were banned"
became "which were still open when the player's turn to pick came". I changed the study, the finder and Junie's slow
reading separately, and the three agreed on the first run.

Its review note pointed at two real faults of mine in the neighbouring modules: a report built for an earlier day
could keep a season report from the data pack, and the comfort curve counted games of the series' own day. Both are fixed.

## Session 11: an audit that looks for one mistake

Every series in Burn Order is read as of its own morning: pools, habits, meta, strength and forecast count only games played
before that day. One look ahead would make every figure of the page wrong and better-looking. I asked Junie to prove, on
random draft files, that it never happens: the same answers when every later game is removed, and again when
those games are replaced by others; tallies equal to a slow recount; decayed counts equal to their formula; ratings that only
move points between teams and leagues; loaded series that replay to their recorded winners.

[`tests/unit/asof.property.test.ts`](../tests/unit/asof.property.test.ts) holds them, with the file encoder of session 10 moved to
its own module. The first property found a leak: a team whose first game comes after the day was still listed among the
teams known on it. The others found two faults in neighbouring code: a match present twice in a list stayed twice, and which
Leaguepedia team a name matches could depend on the order of the list. Junie fixed the three with the smallest
change each, and broke the code three ways (reading the day itself, dropping the one-year limit, taking the line-up of a later game):
a property failed each time.

## Session 12: the draft engine

The draft desk rests on a search that counts every legal five for a plan ([`lineup.ts`](../src/core/lineup.ts)) and on a reply test
([`turns.ts`](../src/core/turns.ts)). I asked Junie for properties of both, for what a coach would hit during a live draft, and for five
planted bugs. It worked in its own clone.

It wrote [`tests/unit/lineup.property.test.ts`](../tests/unit/lineup.property.test.ts): eleven tests, 300 random runs for each property, 1.4 seconds in all.

| Property | What it holds |
|---|---|
| Count and best score | Equal to a direct enumeration, with shared champions, locks, pins, pairs and a reference lineup |
| The best five | Legal, holds every lock, respects every pin and veto, meets every requirement |
| Removing a champion, adding a requirement | Never raises the count |
| A wish | Changes the order, never the count; a veto, a pin or a melee limit may lower it |
| The options shown | Part of the best five, not yet locked, one or two picks as the tournament order says |
| Replies | Only champions still available; a branch that works holds a legal five with our locks |
| Playing and undoing any legal sequence | Restores the same field and the same lineup |
| What was locked on stage | Equal to the record at every slot, gone after any action that differs |
| Invitations and answers of players | Never throw on any text, and come back as they were written |

The five planted bugs (a pair bonus counted twice, a lock left out, a banned champion kept, a requirement weakened, the second reply ignored) each turned a property red.

It reported two findings and left them to me. I fixed both, each with a test in [`tests/unit/flex.test.ts`](../tests/unit/flex.test.ts):

- **A flex pick could close a plan on the Plan page.** `board.ts` put a locked champion in its most natural role and stopped there, so a plan that needed the other
  role read as closed while the draft desk still fielded it. The page now reads the pick in every role its players cover and keeps the reading that leaves
  the plan most open. The test asks both pages about every such champion of Cloud9 and every plan.
- **A matchup the coach had ruled out was missed in the comparison of pick orders.** The reply test looked at the enemies already on the board, not at the one the tested
  reply brings. It now checks the matchup again after each reply.

## PyCharm's inspector and Qodana

PyCharm's command-line inspector ran the project's inspection profile over the Python pipeline. It found names shadowed
inside the role inference, an unused parameter in the parity adapter and a memory interface shared by two
classes without a declared type; the interface is now the `MemoryLike` protocol in
[`pipeline/forecast.py`](../pipeline/forecast.py). Run over the TypeScript app, it found six style rules that no
component used, and I removed them.

[Qodana](../.github/workflows/qodana.yml) runs JetBrains Qodana for Python with the same profile on every push.

## What I keep from this

- A specification with an oracle beats a description. Junie's search was rewritten twice after it was delivered,
  once by Junie and once by me, and the brute-force test decided each time whether the rewrite was right.
- The rules file comes first. Every session opened by reading it, and no session edited a file it marks as
  generated.
- Reviewing and fixing work best as separate sessions. A read-only review gave me findings to confirm on the
  data before any code changed, and the fix session then had a precise list and a list of files to leave alone.
- I check an agent's work with the product's own evidence: a mutation that must turn a test red, and a
  before-and-after record of every showcase state. Junie's summaries matched both each time.

<details>
<summary>The prompts, as sent</summary>

**Session 1.** Add property-based tests for the Fearless series rules in the TypeScript decision core, using
fast-check. Build an arbitrary that plays a whole best-of-3 or best-of-5 series from an empty state: at every
slot it picks any champion that is still legal from a pool of 200 names, records a random winner after each
full draft, and opens the next game with a random blue side and first drafter, until the series is over. Check,
with a fixed seed: no repeated champion; every earlier pick burned with its game number and earlier bans not;
20 actions per game in order with five picks and five bans per team; the series ends exactly at a winning
majority; undo returns the previous state; every unavailable champion is refused. Add one property for the
three shipped calibrations: strictly between 0 and 1 and non-decreasing in the simulated share. If a property
fails, do not weaken it: report the counterexample and fix the code only if it is a real bug.

**Session 2.** Review the TypeScript decision core for correctness bugs. Do not edit any file except the
report. Look for Fearless rule errors, probability errors, determinism, and edge cases a coach can reach from
the interface. For each finding give the file and line, the exact input that triggers it, what happens, what
should happen and a severity. Confirm each one by reading the code path end to end or with a temporary vitest
check, and list only confirmed findings.

**Session 3.** Fix the confirmed findings from your review: (1) a series is the recorded showcase only when it
was built from the recording; (2) prefer the rostered player for a role in the advice and the ledger; (3) a
chance is exactly 0 when the event cannot happen; (4) the series chance is at least this game's chance;
(5) in a flexible draft, fill missing roles with the most likely open ones; (6) no Games 3 to 5 shift without
Games 3 to 5; (7) ban explanations name the opponent's player; (8) the double space in "banned earlier this
series". One regression test each. Do not change the forecast, the simulation, the calibration, the data or the
parity fixture.

**Session 6.** Add property-based tests for the burn order, the shared-prep codec and the library merge, then
review those three modules. For random burn orders over the showcase series: no champion drafted in two filed
games or burned by the real games; every filed draft executes its plan; a filed game is never deeper than the
same plan with only the real burns; every cost points to a later game with fewer bans after than before; every
kept champion is outside the draft and needed later; with the opponent's likely burns given, no draft uses one.
Shares to likely burns: the rounded sum, in descending order. Share links round-trip and `asShared` never throws.
The merge never changes the pack it is given, and drops and adds land where they should. If a property fails, do
not weaken it: fix a real bug with the smallest change and keep the property. Change no forecast probability and
no number the README quotes. Run `npx tsc -b` and `npm test`.

**Session 9.** Write property-based tests for the Leaguepedia importer and review it. Properties, with a fixed seed:
`draftOf` lays any pick-and-ban row out in tournament order, with each drafter's numbered bans and picks and a
missing ban as `NO_BAN`; `championPool` sorts by games, holds at most `POOL_CAP`, never another player's champion,
sums the player's games in the role (or every role when there are none in it) and ignores row order; `matchOf`
gives null, played, live or coming exactly at the boundaries; `cargo` returns every row once and in order for any
row count and page size, and still does when the server refuses any page up to twice, calling `onWait` once per
refusal; `keepLoaded` keeps at most `RECORDS_KEPT` records, the newest, every team of a kept record and no loaded
team nothing uses, and never a typed team; a record survives a share link, and one damaged action or a short draft
makes `asShared` drop it. Change no existing file and add no dependency. Then try three mutations and confirm a
property fails for each, restore the code, and report anything wrong in the importer or the store without fixing it.

**Session 10.** Build the openings finder in `src/core/openings.ts`: `openingsIn` (one series), `openingsOf` (a team's own and
those across from it, newest first) and `allOpenings`. The rule, as the study has it: a hard Fearless series; a player is
established in a role with 15 stage games and five champions played twice in the 365 days before the series; what is left is
those champions less every earlier pick of the series by either team; a team-game counts with four established players, and
its thinnest is an opening with three left or fewer. Tests: equal to `tests/fixtures/openings.json` on every row and field; the
shares of `docs/dry-pools.json`; each opening in exactly one opposite list; on made-up draft files, equal to a direct, slow
implementation of the rule. A team's list in well under 100 ms. Change no existing file. Then three mutations, and report
anything wrong in the draft file's reader, the as-of memory or the report without fixing it.

**Session 11.** Audit the code that counts every pro draft as of a day, and prove with property tests that it never looks ahead.
Move the draft-file encoder to its own module. Properties: `basisFor`, `reportFor`, `playerAsOf`, `lineupAsOf` and `libraryFrom` give
the same answer when every game of the day and later is removed, and when those games are replaced; the report's tallies equal
a slow recount; the league, region, team and player counts equal their decay formula within 1e-9; ratings conserve points, and only a
game between two leagues moves the leagues'; a loaded series replays to its recorded winners; `merged` keeps each match once, newest first;
`twinOf` prefers an exact name whatever the order. When a property fails because the source is wrong, fix the source with the smallest change and
keep the property. Then three mutations, and report anything else.

**Session 12.** Review the new draft engine and write property tests for it. Properties, on small random fields built so that flex picks collide: `solve` agrees with a direct
enumeration on the count and the best score; the best five is legal, holds every lock, pin and veto and meets every requirement; removing a champion or adding a requirement
never raises the count; a wish changes the order, never the number; `optionsFor` stays inside the best five and the tournament order; `review` replies only with
available champions; undo restores the same field; `onStage` agrees with the record at every slot; invitations never throw and round-trip. If a property fails because the code is wrong,
fix the code with the smallest change and keep the property. Then look for what a coach would hit during a live draft: a flex pick locked before its role is known, a plan changed while
replies are being computed, a veto of the only champion of a role, a pool of one, Game 5 with forty champions gone. List only confirmed findings. Then plant five bugs, one at a time,
and restore the code. Change no number quoted in the README and no existing test.

</details>
