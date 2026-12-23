# The champion that was already gone

In a Fearless series, a champion played once is gone for both teams. A coach files a game plan for each game ahead, and Burn Order says what
every draft keeps for later. In one order it said a draft was keeping Ambessa for a later game, when an earlier draft had already used her.

I hadn't seen it. Junie found it by generating two hundred random orders and checking what the page promised in each. The line now
checks each promise against the champions gone before it, and the same two hundred orders run on every push.

This page is the record of the JetBrains tools on Burn Order: what I asked for, what came back, and how I checked it.

| Session | Tool | Time | Cost | Result |
|---|---|---:|---:|---|
| Properties of the Fearless rules | Junie | 2.7 min | USD 0.09 | 7 properties, no counterexample |
| Review of the decision core | Junie | 16.0 min | USD 0.64 | 13 findings, each confirmed on the code or the data |
| Fixes, each with a test | Junie | 5.8 min | USD 0.16 | 9 findings fixed, 9 new tests, no forecast changed |
| [Types for the Python pipeline](docs/JUNIE_SESSIONS.md#session-4-junie-in-air-inside-pycharm) | Junie in JetBrains Air, inside PyCharm | 5.1 min | USD 0.17 | 55 errors to 0, data pack identical to the byte |
| Qodana's findings in the pipeline | Junie | 30.0 min | USD 0.59 | 14 fixed, none left |
| [The burn order and shared preps](docs/JUNIE_SESSIONS.md#session-6-properties-for-the-burn-order-shared-preps-and-the-library) | Junie | 11.1 min | USD 1.03 | 31 properties, 5 bugs fixed |
| Qodana's findings in the plan code | Junie | 3.8 min | USD 0.28 | 26 fixed, pipeline coverage 82% to 91% |
| [The ban search](docs/JUNIE_SESSIONS.md#session-8-the-ban-what-if) | Junie | 17.5 min | USD 1.77 | A new module with a brute-force check, 3 of 3 planted bugs caught |
| Reading Leaguepedia | Junie | 5.5 min | USD 0.22 | 6 properties, 3 of 3 planted bugs caught, 7 findings fixed |
| [The openings finder](docs/JUNIE_SESSIONS.md#session-10-the-openings-finder) | Junie | 8.0 min | USD 0.75 | A new module, equal to the study on all 1,623 cases |
| [Does it ever look ahead?](docs/JUNIE_SESSIONS.md#session-11-an-audit-that-looks-for-one-mistake) | Junie | 14.3 min | USD 1.05 | 3 bugs fixed, 3 of 3 planted bugs caught |
| [The draft engine](docs/JUNIE_SESSIONS.md#session-12-the-draft-engine) | Junie | 16.0 min | USD 1.20 | 11 tests, 5 of 5 planted bugs caught, 2 findings fixed |
| Inspections of the Python pipeline | PyCharm 2026.3 | | | Shadowed names and an undeclared type fixed |
| [Every push](qodana.yaml) | Qodana for Python | | | None left of the 40 findings above |
| **Twelve Junie sessions** | | **135.8 min** | **USD 7.95** | |

[Every session in detail](docs/JUNIE_SESSIONS.md), prompts included.

## The two pages that disagreed

The draft engine counts every legal lineup for a game plan, almost 28,000 on the opening turn, and answers in about three milliseconds. An answer
that fast deserves suspicion. So I asked Junie for a slow second version that tries every lineup one by one, on small random pools built to collide:
champions that play two roles, locks, vetoes, pinned players. Over 300 random drafts the two gave the same count and the same best score.

Then I asked what a coach would hit in the middle of a live draft. Junie locked a champion that can play two roles and compared the code behind two pages. The Draft
page still found lineups for a plan that the Plan page called closed, because the second page had put the champion in one role and never tried the other.

Both pages now read a locked champion in every role its players cover. The test goes through each such champion in Cloud9's pools and every game plan, and
the two pages have to agree.

## A search that had to beat brute force

Three bans, eight game plans, and one champion can hold up several of them. Which three hurt the most? I gave Junie the question as a specification: the types, the
tie-breaks, a time budget, and one test it could not argue with. On small pools, its answer had to equal the best of every possible set of bans.

It delivered [`openers.ts`](src/core/openers.ts) with that test and broke its own code three ways to show the test would notice. When I rewrote the plan engine
underneath it, the file went from 222 lines to 121 and Junie's tests passed unchanged. That is what they were for.

## The one mistake that makes every number better

Burn Order opens any series as it stood that morning. If a single later game leaked into the players' pools or the forecast, every figure on the page would
improve, and nobody would complain. So one session looked for nothing else: remove every later game, replace it with random ones, and the answers must not move.

They moved. A team whose first match came after that day was already listed among the teams known on it. Junie fixed that and two faults beside it, and the test
[runs on random draft files](tests/unit/asof.property.test.ts) since then.

## Inside PyCharm, through Air

For the Python side I worked from PyCharm. Air lists every Junie session on the project next to the code, and I ran one there: make the pipeline pass strict type
checks with annotations and renames only. It handed five modules to a subagent and took the rest itself. I read the changes in Air's review view, rebuilt the data
from the match files, and compared the two packs. Identical to the byte.

Qodana runs PyCharm's inspection profile on every push. Its first two visits left 40 findings, which became two more briefs.

## What worked

- Give the agent an answer it can't choose. Brute force, a study's own table, yesterday's data pack: each decided the question without me.
- Ask for the bug on purpose. Junie planted seventeen, and its tests caught all seventeen. A test that has never failed is only a hope.
- Keep review and repair apart. A session that may not edit anything reports more, and the next one gets a precise list.
- One file of rules, read first by every session: [`.junie/AGENTS.md`](.junie/AGENTS.md).
