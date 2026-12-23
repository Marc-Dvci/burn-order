# Call any game plan. The draft adapts.

[Return to Burn Order](../README.md) · [Open the two-pick turn](https://marc-dvci.github.io/burn-order/?view=draft&game=2&slot=7&us=47351)

FlyQuest has picked Jarvan IV. Cloud9 has two picks. Start with **Bot carry** and **Front to back** to see Yunara and Lulu. Set **Play through** to **Mid + jungle**. Pantheon and Taliyah move up. Set **How we win** to **Catch**. The first pair stays and the projected bot lane becomes Senna and Nautilus. Open **Why?** for the fight call. Nautilus looks for a catch and Pantheon follows up. **Brief** prints the same call.

The [browser test](../tests/browser/coherence.spec.ts) changes plans again after locking Pantheon and Taliyah and checks both names. Use **Open the recorded showcase** in the series dialog to return to the opening turn.

## Staff workflow

- **Check in** with each player before drafting. An unanswered role keeps its eligible pool. The text interpreter recognizes a small vocabulary, including melee, carry, tank, comfort, weak side, favorite names and late picks. Review the structured choices before confirming. “I don’t want to play Gnar, I can carry on Gwen” marks Gnar as a soft avoidance and Gwen as a favorite. A request to exclude multiple champions asks for clarification because each role has one veto. A tired player can choose comfort or ask for a tank. A tank matchup prompts a choice between playing one and waiting to see one. Check the remaining pool count and use **Confirm & next** to go straight to the next unanswered player.
- **Play through** sets resource priority. **How we win** sets the fight pattern or a complete saved template. The jobs under **Why?** show the tests. A top carry can require early lane pressure or just a damage threshold. Front to back asks for a protective support and a frontline. Split push needs one champion in the side lane and another to hold mid with the group. Both the style and the full template enforce that separation.
- **Plan settings** can require an AP build, save counterpick priority, name a preferred fallback and edit the first objective call. The staff can pin role assignments, select an alternative in a champion’s explanation or avoid the current projected matchup. A soft late-pick request yields when only the last slot remains. The coach chooses when to switch to a fallback.
- **Swipe left** on either portrait to skip that champion for this decision. **Replace** works from a role. Swipe right or press **Restore** to step back. The Swipe button accepts Left and Right Arrow. Skips last for the current decision. Pinning a champion or pair is a commitment for the projection. Locking records the action.
- **Test their reply** runs a branch with the displayed picks on both sides. Undo and Redo operate on the whole branch. Select the pro game count next to a duo to inspect just that pair, or clear the search to compare it with other lanes.
- **On stage** appears on a recorded turn, for as long as the draft on the board follows the real one. It names the picks the team locked, whether it won that game, and the stage games of each player on both options. **Open it** pins those picks and changes as little of the plan as it needs to: nothing if they fit, else the lane, else the way to win. **Back to my plan** restores everything.
- **Manual entry** or `/` opens the champion picker over the board. Type a name or alias and use the arrow keys to highlight a match. Enter records the highlighted legal pick or ban. A blocked match shows its reason. Escape returns to the board. An off-pool pick is allowed and can require a roster edit.
- **Compare plans** appears on your turn if the chosen plan no longer fits and a repair is available. Preview each legal five, its lineup count and any unmet preferences. Selecting a plan keeps all recorded actions. A projected role can still move when a flex pick fits multiple pools.
- **Brief** carries the projected five, jobs, composition and first objective rule. Passing on a champion updates the draft, its log and the printed five together. A different plan or position ends the pass. The brief prints the next lock or pair. Later templates are recalculated with those five champions burned if the coach plays that lineup. The brief names the champions who execute the selected strategy. Your first objective instruction takes priority over the suggested one. The board distinguishes historical samples, estimates, preferences and mandatory rules.

On a [phone](adaptive-mobile.png), switch between **Our five** and the opponent panel. The highlighted segments on the 20-action strip show the current turn. Select the strip to jump to the full log. The four sections below the desk expand independently. The log shows the recorded actions, practice controls, the current plan’s single-pick options and opponent demand. Clicking the current game tab preserves the draft. A different game tab replays the original history up to that game. Undo restores the previous position.

If the archive is slow on the opening draft, **Start with team pools** lets you work while it downloads. This temporarily omits duo and matchup data. Select **Use match history** to add it back. The current call stays in place until you apply the match history.

## Check-in links

Open a player and expand **Invite this player on another device**. A link contains a snapshot of one available role pool and a random capability. Only share it with its intended player. The link is encoded and readable by anyone holding it.

- The built-in Vite development and preview servers support a temporary in-memory mailbox. To test locally, use `npm run build` then `npm run preview`. Two tabs can act as player and coach. For different devices on a trusted network, bind preview to the computer’s LAN address and open that address on the coach computer before creating the invite. A loopback link works only on the same machine. The preview server is for local testing.
- Static hosting, including GitHub Pages and the nginx container, supports the same player form. The player copies a response code and the coach pastes it in the invite panel. A transport failure also offers this route.
- Each mailbox expires after 30 minutes. Separate random capabilities control reading and writing. The server validates the role-specific pool and increasing response versions. The coach must accept the response. The mailbox receives the structured choices. The original sentence stays on the player’s device. The game state rechecks current availability before any recommendation.
- If a reply arrives while you are editing, **Review reply** opens the player’s choices. **Keep current settings** restores your unfinished local edits, including text you have yet to interpret.
- Game-specific input lives in the running coach tab, separate from the persisted series and shared prep. Reloading clears those temporary choices. A new series starts fresh. The brief carries the resulting lineup. Player messages and preferences stay private to the check-in session.

## Decision procedure

1. The existing series rules remove bans, opposing locks and champions played in earlier games. Apply roster, reserve, player and matchup constraints per role. Every recorded own pick must appear once somewhere in the projected five. A flex pick can change roles until pinned.
2. [The solver](../src/core/lineup.ts) groups top, jungle with mid, and bot with support. It preserves exact multiplicity for equivalent partial assignments. Equivalence requires the same capped job counts, locked champions covered and champion conflicts with remaining roles. Pair terms are scored inside each group. The resulting count covers distinct legal role assignments. Only the best witness for each equivalent group needs to be retained.
3. Hard limits filter the candidates before scoring. The ranking prefers fulfilled player requests, then evaluates favorites, avoidance, log-scaled stage experience, duo evidence and observed role matchup outcomes. The weights and thresholds are coaching heuristics. The solver is exact for this objective. The score measures how well a lineup fits the selected plan and player requests.
4. [Pair counts](../src/core/partners.ts) use both sides of Leaguepedia drafts during the 365 days strictly before the data cutoff. For a given pair, expected games under independence equal left appearances times right appearances divided by total team drafts. The displayed lift is `(observed + 12) / (expected + 12)`. The bonus requires ten games, grows gradually to full weight at fifty and caps at 2.6. Matchups with fewer than fifteen observations contribute nothing. Larger samples use a capped team outcome adjustment shrunk toward 50%. Both pool patches and leagues. Opposing role assignments are estimates.
5. [Turn analysis](../src/core/turns.ts) first ranks role windows using pool scarcity, resource priority, pair evidence and requested timing. A worker compares those windows and a bounded set of other lineups against likely legal replies. The displayed denial deliberately targets the projected five and is counted separately. Before a ban phase the search checks closing sets up to two opposing bans. The current lock target stays selected while the worker runs. A stronger tested order can be selected explicitly. The visible branch recalculates matchup assignments after the projected opponent actions. The search focuses on the next decision and the following ban phase.
6. If no qualifying five exists, the desk checks empty roles, uncovered locks and conflicts between requirements. The suggested repairs are tested against the same position before presentation. Use staff edits to reflect scrim experience and changes in a player’s pool.

## Reading the evidence

- **Why?** reports each checked-in player's request and whether the projection meets it. For an unmet request, the solver tries again with that player's acceptable champions only. The explanation names a feasible alternative and the remaining trade-offs, or says that none fits.
- **Opponent demand** estimates how often a champion appears in later picks. Use the current game for a ban and the series for a pick. The [opening replay check](METHODOLOGY.md#calibration-for-the-opening-draft) gives the sample, coverage and intervals for each horizon. A denial test shows what a deliberate counterpick would change.
- **Series outlook** calculates a baseline from the current score, team strength and side.

## Reproduce the checks

Run `npm run coverage`, `npm run build`, `npm run test:browser` and `python -m pytest`. The [solver tests](../tests/unit/adaptive.test.ts) compare grouped counts and winning scores with direct enumeration across 49 combinations. The [browser checks](../tests/browser/adaptive.spec.ts) exercise player messages, cross-device review, swiping, paired pins, branches, recovery, accessibility and the ban that would remove the only eligible support. The [consistency checks](../tests/browser/coherence.spec.ts) follow a pass across views and verify that negative player requests require confirmation. The [responsive checks](../tests/browser/responsive.spec.ts) cover delayed downloads, keyboard entry, phone layouts, touch cancellation, pinned champions, incoming replies, plan previews and 80 rapid plan changes.

With a production preview running, use `node scripts/bench-draft.mjs`. Set `BASE_URL` to the preview address for a non-default port. Chromium alternates Bot carry and Mid + jungle on the opening position, discards 12 warm-ups and times 60 repeat changes. It then visits 28 fresh combinations of seven priorities and four fight patterns, changing one selection at a time. The first interval ends when the new plan appears in the DOM. The second ends when the matching reply list is ready. Both timers start after the initial load and end on DOM updates, before the next paint.

The [reply worker](../src/useReviews.ts) runs one simulation at a time and retains only the newest waiting request. It caches the 12 most recently used comparisons per draft board. Revisited positions can reuse both the comparison and the lineup computed for each visible response. A regression test holds back the thirteenth result while the coach returns to the oldest comparison. The reply panel must stay on the selected plan when the delayed result arrives.

The local production build measured the following in Chromium 159.0.8154.6 at 1366 × 768. These are measurements of one position on one machine.

| From plan selection to | Median | 95th percentile | Maximum |
|---|---:|---:|---:|
| Fresh plan, updated lineup | 1.7 ms | 2.9 ms | 3.6 ms |
| Fresh plan, opponent replies ready | 21.5 ms | 27.4 ms | 32.8 ms |
| Repeated plan, updated lineup | 1.8 ms | 2.1 ms | 2.7 ms |
| Repeated plan, opponent replies ready | 1.8 ms | 2.1 ms | 2.7 ms |

The layout audit used Chromium from 320 to 1366 CSS pixels across Draft, Scout, Plan and Brief, including a full 20-action log and populated simulation tables. Playwright emulated phone gestures.

In the recorded opening, the full eligibility and strategy checks admit 27,979 assignments. The product test verifies that a tank preference changes the proposed opening pair while this count stays fixed. The same test plays an opponent response, pivots to mid and jungle, then checks that the two recorded champions remain locked.
