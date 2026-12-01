# Wonk Football League: 2026 Playoff Machine

Pick the remaining games and see the standings, your path to the playoffs, the
brackets and just-for-fun betting lines for our 12-team league. Built with Next.js
(App Router), TypeScript and Tailwind CSS.

Team names, manager names, scores and trades live in a Supabase database, **not in
this repo**. The repo only ships a made-up sample league.

## How data gets to the site

| Piece | Where |
| --- | --- |
| Tables | `supabase/schema.sql`. Row level security is on, so public keys can't read them. |
| Read-only feed | `supabase/functions/league` |
| Host settings | `LEAGUE_DATA_URL` and `LEAGUE_DATA_KEY` in Vercel |

The site checks the database about once a minute, so **score updates need no
commit or redeploy**. Anyone who can open the website can see the names on it.

## Weekly updates

Edit rows in the Supabase Table Editor.

| When | Table | What to change |
| --- | --- | --- |
| During a week | `games` | `status` = `live`, `score_a`, `score_b`, `done_a`, `done_b` |
| Week is over | `games` | `status` = `final` and the final scores |
| Each update | `league_info` | `updated_label`, for example `"Week 13, Friday"` (keep the quotes) |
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
than a plain season average. The draft pick values and the letter cutoffs are
judgment calls, set at the top of the script.

## Betting odds

The Odds screen takes no bets. Prices include a large house edge: 113% on two-way
game lines (an even line is -130 / -130) and at least 140% on championship odds,
capped at +10,000. A market comes down when a side is above 97% implied, and game
prices close once a game is marked live.

## Run locally

Needs Node.js 20.9 or newer.

```bash
npm install
npm run dev
```

With no settings you get the sample league. To use the real one, put
`LEAGUE_DATA_URL` and `LEAGUE_DATA_KEY` in `.env.local` (ignored by Git).

## How the odds work

- **Actual scores only.** No Yahoo or other outside projections are used.
- **Team strength:** each team's scoring average, pulled toward the league average
  to account for luck and small samples (empirical Bayes). All weeks count equally.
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
- **Betting lines** don't know about injuries, byes, trades or lineup changes.
  See Betting odds below.

Walk-forward check on weeks 4 to 12 of this season (54 games): the favorite won
about 69% of the time and the stated score ranges were well calibrated. That is a
small sample.

## Share links

**Share** puts your picks and bracket picks in the link.
