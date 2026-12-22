# Wonk Football League: 2026 Playoff Machine

Pick the remaining games and see the standings, your path to the playoffs, the
brackets for our 12-team league, plus a play-money sportsbook in pre-production.
Built with Next.js (App Router), TypeScript and Tailwind CSS.

Team names, manager names, scores and trades live in a Supabase database, **not in
this repo**. The repo only ships a made-up sample league.

## How data gets to the site

| Piece | Where |
| --- | --- |
| Tables | `supabase/schema.sql`. Row level security is on, so public keys can't read them. |
| Read-only feed | `supabase/functions/league` |
| Sportsbook | `supabase/book.sql` and `supabase/functions/book` |
| Host settings | `LEAGUE_DATA_URL` and `LEAGUE_DATA_KEY` in Vercel |

The site checks the database about once a minute, so **score updates need no
commit or redeploy**. Anyone who can open the website can see the names on it.

## Weekly updates

Edit rows in the Supabase Table Editor.

| When | Table | What to change |
| --- | --- | --- |
| During a week | `games` | `status` = `live`, `score_a`, `score_b`, `done_a`, `done_b` |
| Week is over | `games` | `status` = `final` and the final scores |
| Each update | `league_info` | `updated_label`, for example `"Through Week 13"` (keep the quotes) |
| After a trade | `trades` | Add a row, then rerun the trade grades |

`done_a` and `done_b` are how many of each side's 10 starters have finished
playing (0 to 10). A score alone can't say how much of a lineup is left.

### Playoff weeks (15 to 17)

Add a `games` row for each real matchup and set `slot`, so the site matches it to
the bracket. A slot is the bracket (`playoff` or `consolation`), a dash, then:

| Slot | Week | Matchup |
| --- | --- | --- |
| `q1` | 15 | 4th seed vs 5th |
| `q2` | 15 | 3rd seed vs 6th |
| `s1` | 16 | 1st seed vs winner of `q1` |
| `s2` | 16 | 2nd seed vs winner of `q2` |
| `fifth` | 16 | Losers of `q1` and `q2` |
| `final` | 17 | Winners of `s1` and `s2` |
| `third` | 17 | Losers of `s1` and `s2` |

The consolation bracket seeds 7th to 12th the same way. Its `fifth` game is the
11th place game, and its `final` decides the consolation winner.

## Week-end playbook

Run this once a week's games are final (Monday night or Tuesday). Steps 1 to 3 are the
only database edits. The rest of the site moves on by itself.

1. **Final scores.** In `games`, set `status` = `final`, the two scores, and `done_a` and
   `done_b` = 10 for that week's games.
2. **Label.** In `league_info`, set `updated_label` to `"Through Week N"` (keep the quotes).
3. **Next week's games (playoffs only).** Run `supabase/advance_week.sql` in the SQL editor
   after changing the 16 on its second line to the week you are creating (16, then 17). It
   builds the matchups from the results, ties going to the better seed, and adds only games
   that are missing. Check the list it returns against Yahoo.
4. **Rosters, Wednesday after waivers.** Do the weekly roster update above.
5. **Post the lines.** Sportsbook, Book, Lines, Post. Betting closes Thursday 8:15 PM ET
   (`book_weeks`). Re-post after the roster update if you posted earlier.
6. **Spot check.** Book, Leaders: the week's bets are settled and nothing is left open that
   should have settled. Playoffs, Challenge: the new points look right.

What moves on by itself once step 1 is done:

- Bets settle from the scores, and the leaderboard and balances follow.
- The bracket challenge scores each round. Picks are hidden until the lock, then shown.
- The bracket marks finished games as final and locks them. The picks and sim tools only fill
  games still to play, and the odds and rooting guide count only what is left.
- The Playoffs page opens on the first week with a game still to play, and matchup scouting
  lists only games still to play.
- The sportsbook prices the next week that has games to play.
- Markets that would repeat another price drop off the board once four teams are left.
- One result, one price: a champion, consolation or last-place pick takes its game's moneyline,
  and two semifinal winners on the parlay slip become the exact title matchup bet.
- The Wonk Bracket winner market is priced from the locked challenge entries when the banker's
  page builds the board. Nothing to enter. It settles after the 14th bracket game is final:
  most points, then the closest guess at the title game's total; an exact tie for first is a push.

Still manual: the roster update (step 4), posting lines (step 5), and a note to the league.

## Trade grades

`scripts/grade_trades.py` scores every traded player from public NFL box scores
using this league's scoring, then grades each side.

1. From the [nflverse-data releases](https://github.com/nflverse/nflverse-data/releases),
   download `stats_player_week_<season>.csv`, the same file for last season, and
   `games.csv` into one folder.
2. Save the `trades` table as `trades.local.json` (files named `*.local.*` stay
   out of Git).
3. Run `python3 scripts/grade_trades.py trades.local.json <folder> 2026 graded.local.json`.
4. Run the `graded.local.sql` it writes against the database.

A player's rating weights recent games (6-game half-life) and leans on last
season and the position's free-replacement level (worth 4 games). Those settings
were chosen on 2025 data, where they predicted the next game only slightly better
than a plain season average.

Each side's total is in expected fantasy points. A player counts for the fantasy
weeks left after the trade date. A draft pick counts for a full season next year
at half value. Within 10 points is B and B; 25 or more gets A- or better, 60 or more A+, and a loss by 80 or more is an F. The
pick values, the half-value discount and the letter cutoffs are judgment calls,
set at the top of the script.

## Wonk Sportsbook

Play money only. It replaces the Odds tab and shows on the live site. Set
`SHOW_ODDS` to false in `src/app/page.tsx` to hide it again (previews always
show it). **Previews use the same database as the live site**, so anything
placed on a preview is real.

Setup: run `supabase/book.sql` once, deploy `supabase/functions/book` with JWT
verification on, and keep `LEAGUE_DATA_URL` and `LEAGUE_DATA_KEY` set for the
environment. The site finds the `book` function next to the `league` one.

Weekly routine for the commissioner:

1. Enter last week's final scores and the next matchups, update rosters, then
   wait a minute.
2. Sign in on the Sportsbook tab and tap **Post Week N lines**.
3. Betting closes at the Thursday kickoff (`book_weeks` table), or as soon as any
   game row changes. If injury news moves a line first, re-post.

Rules the database enforces:

- Everyone starts with $1,000. A name and 4-digit PIN signs in. The first visit
  creates the PIN. Five wrong tries lock the name for an hour.
- $250 per game or champion pick, $100 on each other pick.
- Parlays: 2 to 5 game lines from different matchups, $100 a week in total. The house margin grows with each leg (20% at two, 50% at five).
- In your own game you can only bet your team to win (no spread, margin, total or team total, because your lineup moves them). Elsewhere, no betting against your own team (yourself to have the week's lowest score, finish last or lose the mile). Every other bet is open, including futures on this week's opponent.
- Head to head: any two teams playing that week, either to outscore the other (a tie refunds). You can back your own team to outscore another, never to be outscored. Highest-scoring loser: your own team can't be picked.
- Standings bets settle on the final regular-season table (record, then points): win totals (a tie is half a win), over or under a place in the standings, exact place, and best record (a tie at the top pays every team in it). Your own team can't be bet to win fewer, finish worse, or finish 7th or lower.
- Others see a week's bets after it closes. The commissioner sees them as they come in.

Guests can look at the lines, build slips and parlays, and see the Leaders tab,
but can't place a bet. Phones are shown how to add the site to the Home Screen
once.

Price movement (`book_live_lines` in `supabase/book.sql`) is worked out on every
read from the money on each side, so it is current to the last bet:

- Money on a two-way line moves the number first, in half points on spreads and
  totals (up to 3), then the price covers the rest. About 6% of chance at $500
  of net handle is the most it moves a two-way line. A one-way line (futures,
  props) only gets shorter, up to 5% at $250.
- A bet keeps the number and price it was placed at. Taking an old price or
  number shows the "lines have changed" message.
- Weekly lines start over each week. A future keeps its handle until it settles.
- Tune it under `league_info` key `book`, field `move`: `capTwoWay`, `fullTwoWay`,
  `capOneWay`, `fullOneWay`, `capPoints`, `pointValue`. Set the caps to 0 to
  turn it off.
- Every change is kept in `book_odds_log`.

Risk rules (`book_priced_lines`) sit on top of the movement and are checked
again on every bet, so they hold even if two people bet at once:

- Each pool of money (a game's moneyline, the champion market, a week's top
  scorer) has a limit on what one outcome can cost the book: $5,000 on game
  lines and the champion, $2,500 on everything else. Long shots get little room,
  and a bet over the room left is refused with the amount that is left.
- From half of the limit, the heavy side's price shortens on its own, up to 10%
  of chance at the limit. At 90% of the limit the line goes down. It comes back
  when bets come off, or when someone cashes out.
- Heavy one-sided money in a few minutes ($300 net in 10) takes the whole pool
  down until the window passes.
- All open parlays together can cost up to $10,000 if they all hit.
- The commissioner can take a pool down by hand, keep a line up past the
  automatic rules, or turn the rules off, from the Liabilities menu.
- Tune it under `league_info` key `book`, field `risk`: `maxLiability`,
  `maxPropLiability`, `shortenFrom`, `maxShorten`, `dangerAt`, `velocityStake`,
  `velocityMinutes`, `maxParlayLiability`, `hold`, `release`, `enabled`.

Cash out sells an open game or weekly bet back before betting closes. The offer is
the stake times how much likelier the bet is now than when it was taken (a spread
or total moved in the bettor's favour counts too), less a margin that can't be set
under 20%, and never more than 80% of what a win would return. It opens five
minutes after a bet, is refused if the amount on screen has changed, works once
per bet, and a cashed-out bet still counts toward its limit. Season-long bets can
only be cashed out on lines the commissioner lists, to get out from under a price
that has gone short. Everything is kept on the bet (`cashed_out`, `cashout_value`,
`cashout_margin`) and in the odds log. Tune it under `league_info` key `book`,
field `cashout`: `enabled`, `margin`, `minAgeMinutes`, `futures`.

More bets on each game (a "More bets" row on every game card): team totals, alternate
spreads (3 and 6 points either side of the line), alternate totals (5 and 10 points
either side), and winning margin (under 10, 10 to 25, 25 or more; a tie is a
refund). Weekly: all points scored, the lowest score, the closest game, and how many
underdogs win (an underdog is a team with a plus spread on the posted board). They
are priced from the same simulation as the main lines, so they need no extra
modelling. They have their own $100-per-game limit apart from the spread, total and
moneyline, share risk pools as in `book_risk_group`, can be sold back, and can't go in
parlays. The same own-team rule applies. A board can now hold up to 900 lines.

Weekly boost token: each team gets one boosted bet a week. It is a switch in the bet
slip ("Use my boost"), good on one bet up to `maxStake` (default $25) on a game line,
extra or weekly prop, at a profit that is `pct`% bigger (default 25). The commissioner
turns it on and sets it in Book, Lines (`league_info` key `book`, field `boost`:
`enabled`, `pct`, `maxStake`; `boostset` action). It starts off. Lines get a `boostPrice`
from `book_priced_lines`, on top of the risk rules; the regular `price` is unchanged, so
a boost never reads as a price move. Only lines at +1000 or shorter qualify, and not
suspended or season-long ones. A boosted bet is stored at the boosted price with
`book_bets.boosted` set; a cancelled bet frees the token. It can't go in a parlay or be
sold back, and it still counts toward the normal game limit and the own-game rule.

Commissioner only: the Book tab (called Bet Manager inside), all in one place, with four sections.
Overview (what the open bets could cost and how the book is doing, with charts),
Lines (post or re-post the week's lines with a plain-text list of what would move,
plus the Bet of the Week and the risk-rule and sell-back switches), Bets (By line: worst case, who has the
money, take down and buy back; Every bet: cards in team names with person and status
filters and a CSV download; Line moves: every price move) and People (sign-ins and
PIN resets). The database has the same rows as `book_bet_fact` and `book_leg_fact`. Prices are kept as American and decimal.

Pricing lives in `src/lib/odds.ts`:

- The house edge is smallest at 50/50 and grows toward long shots, with a bigger
  curve for props and a bigger one again for futures. Even spreads, totals and
  moneylines are -120. An even yes-or-no prop is -170.
- Nothing pays longer than +2500, except futures, which go up to +10000. A future whose true price is longer than +10000 isn’t offered. Parlays stop at +2500.
- A parlay keeps a margin off the multiplied payout: 20% with two legs, 30% with
  three, plus 5 points each time the payout doubles past 4x, up to 50%. So long
  shots pay the least of their fair price. `supabase/book.sql` repeats this math,
  so change both together.

To cancel a mistake, set `voided` to true on the row in `book_bets`. To reset the
commissioner's PIN, delete that row in `book_accounts`.

## Weekly roster update

Projections count who each team has, who is on a bye and who is hurt. Redo this
each week after waivers:

1. In Yahoo, copy the whole **Starting Rosters** page into a file such as
   `rosters.local.txt` (files named `*.local.*` stay out of Git).
2. Save the league feed as `league.local.json`, and download
   `stats_player_week_<season>.csv`, the same file for last season,
   `stats_team_week_<season>.csv` and `games.csv` from the
   [nflverse-data releases](https://github.com/nflverse/nflverse-data/releases)
   into one folder.
3. Run `python3 scripts/project_rosters.py rosters.local.txt league.local.json <folder> 2026 <week> <today> outlook.local.json`,
   where `<week>` is the week the injury tags are about.
4. Run the `outlook.local.sql` it writes against the database.

Skip it and the site keeps using the last upload. With no upload at all,
projections use season scoring only. Future weeks differ only where a bye, an
injury tag or a posted game total says so.

## Visitor counts

Vercel Web Analytics, with no cookies. Turn it on once under **Analytics** in the
Vercel project, then redeploy. Each screen is counted as its own page (for
example `/path/t01`), and picks are not sent.

## Run locally

Needs Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

With no settings you get the sample league. To use the real one, put
`LEAGUE_DATA_URL` and `LEAGUE_DATA_KEY` in `.env.local` (ignored by Git).

## How projections work

- **No Yahoo or other fantasy projections.** Inputs are league scores, public NFL
  box scores, NFL schedules and posted NFL game totals.
- **Team strength:** half from the team's scoring average, pulled toward the league
  average to account for luck and small samples (empirical Bayes), and half from
  what its current roster projects to score. The 50/50 split and the injury
  chances are judgment calls, set at the top of `scripts/project_rosters.py`.
- **Weekly randomness:** standard deviation of 23 points, set in
  `DEFAULT_SETTINGS` in `src/lib/simulator.ts`.
- **Live games:** the score so far and the number of finished starters update both
  the rest of the game and the estimate of how the team is playing tonight.
- **Season odds:** 15,000 simulated seasons, including the playoffs. Points For
  breaks tied records.
- **Picked standings:** actual points plus expected points for games not played
  yet. A picked game uses the expected scores given that result.
- **Clinched and eliminated** badges check every remaining win/loss combination.
- **Brackets** work out all paths exactly for the seeds on screen.

Walk-forward check of the score-only half on weeks 4 to 12 of this season (54
games): the favorite won about 69% of the time and the stated score ranges were
well calibrated. That is a small sample. The roster half hasn't been checked the
same way, because past lineups aren't saved.

## Share links

Every tab and sub-tab has its own address, such as `#bracket/consolation/16` or
`#league/trades`, so refreshing and going back keep your place. **Copy link to
this path** on My Path gives a link to one team's path (`#path/t01`). Opening it
doesn't change the team the reader has saved. **Share** copies the current screen.
Links also carry any picks and bracket picks.
