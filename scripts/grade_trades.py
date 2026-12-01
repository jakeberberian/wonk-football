#!/usr/bin/env python3
"""Grade fantasy trades from public NFL box scores, scored with the league's rules.

usage: grade_trades.py trades.local.json stats_dir season graded.local.json
Also writes graded.local.sql, which updates the trades table.
Needs Python with numpy and pandas.
trades.json: [{id, date, status, sides:[{teamId, receives:["Name (POS, TEAM)", "Round 6 pick"]}]}]
stats_dir:   stats_player_week_<season>.csv, ..._<season-1>.csv and games.csv from nflverse-data releases
"""
import json, math, re, sys
import numpy as np, pandas as pd

# Settings chosen on 2025 data (each game predicted only from earlier ones).
HALF_LIFE, PRIOR_GAMES, LAST_YEAR_WEIGHT = 6, 4, 0.5
# Last starter at each position in a 12-team league with two flex spots.
DEMAND = {'QB': 12, 'RB': 34, 'WR': 36, 'TE': 14}
# A future pick, in the same "points a week over a free replacement" units. It
# pays off over PICK_WEEKS next season and counts at PICK_NEXT_YEAR of that.
PICK_TOP, PICK_FADE, PICK_NEXT_YEAR, PICK_WEEKS = 7.0, 4.0, 0.5, 16
LAST_FANTASY_WEEK = 17
# By the size of the gap in expected points: (below this, winner, loser).
GRADES = [(10, 'B', 'B'), (25, 'B+', 'B-'), (40, 'A-', 'C+'), (60, 'A', 'C'), (80, 'A+', 'D'), (math.inf, 'A+', 'F')]

def load(path):
    d = pd.read_csv(path, low_memory=False)
    d = d[(d.season_type == 'REG') & d.position.isin(list(DEMAND))]
    n = lambda c: d[c].fillna(0)
    pts = (n('passing_yards') / 25 + 4 * n('passing_tds') - n('passing_interceptions')
           + n('rushing_yards') / 10 + 6 * n('rushing_tds') + n('receptions') + n('receiving_yards') / 10
           + 6 * n('receiving_tds') + 6 * n('special_teams_tds') + 6 * n('fumble_recovery_tds')
           + 2 * (n('passing_2pt_conversions') + n('rushing_2pt_conversions') + n('receiving_2pt_conversions'))
           - 2 * (n('sack_fumbles_lost') + n('rushing_fumbles_lost') + n('receiving_fumbles_lost')))
    return d[['player_id', 'player_display_name', 'position', 'team', 'week']].assign(pts=pts)

def replacement(d, min_games):
    a = d.groupby(['player_id', 'position']).pts.agg(['mean', 'size']).reset_index()
    a = a[a['size'] >= min_games]
    return {p: float(a[a.position == p]['mean'].sort_values(ascending=False).iloc[n:n + 3].mean())
            for p, n in DEMAND.items()}

plain = lambda s: re.sub(r'\s+(Jr\.?|Sr\.?|II|III|IV)$', '', s).replace('.', '').replace("'", '').lower()

def main(trades_path, stats_dir, season, out_path):
    season = int(season)
    now = load(f'{stats_dir}/stats_player_week_{season}.csv')
    last = load(f'{stats_dir}/stats_player_week_{season - 1}.csv')
    games = pd.read_csv(f'{stats_dir}/games.csv', low_memory=False)
    games = games[(games.season == season) & (games.game_type == 'REG')]
    date_of = {(t, r.week): r.gameday for r in games.itertuples() for t in (r.home_team, r.away_team)}
    sunday = games[games.weekday == 'Sunday'].groupby('week').gameday.max()
    through = int(now.week.max())
    rep = replacement(now, 6)
    last_avg = last.groupby('player_id').pts.agg(['mean', 'size'])
    now = now.assign(key=now.player_display_name.map(plain))

    def player(text, trade_date):
        name, pos, nfl = re.match(r'(.+) \((\w+), (\w+)\)$', text).groups()
        rows = now[(now.key == plain(name)) & (now.position == pos)]
        if rows.player_id.nunique() > 1:
            rows = rows[rows.player_id.isin(rows[rows.team == nfl].player_id)]
        if rows.player_id.nunique() > 1:
            raise SystemExit(f'More than one player matches {text}')
        rows = rows.sort_values('week')
        out = {'name': name, 'pos': pos, 'nfl': nfl, 'games': len(rows), 'ppg': None, 'value': 0.0,
               'sinceGames': 0, 'sincePoints': 0.0}
        if rows.empty:
            out['note'] = 'No stats yet this season'
            return out
        pid, hist = rows.player_id.iloc[0], rows.pts.to_numpy()
        weight = 0.5 ** (np.arange(len(hist))[::-1] / HALF_LIFE)
        recent = float(weight @ hist / weight.sum())
        n_eff = float(weight.sum() ** 2 / (weight ** 2).sum())
        prior = rep[pos]
        if pid in last_avg.index and last_avg.loc[pid, 'size'] >= 6:
            prior = LAST_YEAR_WEIGHT * float(last_avg.loc[pid, 'mean']) + (1 - LAST_YEAR_WEIGHT) * rep[pos]
        rating = (n_eff * recent + PRIOR_GAMES * prior) / (n_eff + PRIOR_GAMES)
        # How often he has been on the field: his team's last 6 games, leaning toward healthy.
        team = rows.team.iloc[-1]
        team_weeks = sorted(w for (t, w) in date_of if t == team and w <= through)[-6:]
        played = len(set(team_weeks) & set(rows.week))
        available = (played + 1.8) / (len(team_weeks) + 2)
        since = rows[[date_of.get((r.team, r.week), '') > trade_date for r in rows.itertuples()]]
        out.update(ppg=round(float(hist.mean()), 1), rating=round(rating, 1),
                   value=round(max(0.0, rating - rep[pos]) * available, 2),
                   sinceGames=len(since), sincePoints=round(float(since.pts.sum()), 2))
        if played <= len(team_weeks) - 3:
            out['note'] = f'Played {played} of last {len(team_weeks)}'
        return out

    pick_value = lambda r: PICK_TOP * math.exp(-(r - 1) / PICK_FADE)
    results = []
    for trade in json.load(open(trades_path)):
        sides = []
        for s in trade['sides']:
            players = [player(x, trade['date']) for x in s['receives'] if not x.startswith('Round ')]
            picks = [int(re.match(r'Round (\d+) pick', x).group(1)) for x in s['receives'] if x.startswith('Round ')]
            sides.append({'teamId': s['teamId'], 'receives': s['receives'], 'players': players,
                          'playerValue': sum(p['value'] for p in players), 'pickValue': sum(map(pick_value, picks))})
        assert len(sides) == 2, 'two-team trades only'
        # Players only count for the weeks left when the trade was made.
        weeks_left = sum(1 for w, day in sunday.items() if w <= LAST_FANTASY_WEEK and day > trade['date'])
        for me, them in (sides, sides[::-1]):
            d_players = (me['playerValue'] - them['playerValue']) * weeks_left
            d_picks = (me['pickValue'] - them['pickValue']) * PICK_WEEKS * PICK_NEXT_YEAR
            total = round(d_players + d_picks)
            me['edge'] = {'players': round(d_players), 'picks': round(d_picks), 'total': total}
            winner, loser = next((w, l) for limit, w, l in GRADES if abs(total) < limit)
            me['grade'] = winner if total >= 0 else loser
        for s in sides:
            del s['playerValue'], s['pickValue']
            s['throughWeek'] = through
        results.append({**trade, 'sides': sides})
    json.dump(results, open(out_path, 'w'), indent=1)
    quote = lambda s: "'" + s.replace("'", "''") + "'"
    with open(re.sub(r'\.json$', '', out_path) + '.sql', 'w') as sql:
        for t in results:
            sql.write(f"update public.trades set sides = {quote(json.dumps(t['sides']))}::jsonb where id = {quote(t['id'])};\n")
    print('replacement points a game:', {k: round(v, 1) for k, v in rep.items()}, '| through week', through)
    return results

if __name__ == '__main__':
    for t in main(*sys.argv[1:]):
        print(f"\n{t['date']} {t['status']}")
        for s in t['sides']:
            print(f"  {s['teamId']} {s['grade']:3} edge {s['edge']}")
            for p in s['players']:
                print(f"      gets {p['name']:20} ppg={p['ppg']} rating={p.get('rating')} value={p['value']:5} since: {p['sincePoints']} in {p['sinceGames']}  {p.get('note','')}")
            print('      picks:', [x for x in s['receives'] if x.startswith('Round')])
