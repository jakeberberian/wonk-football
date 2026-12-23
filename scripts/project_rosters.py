#!/usr/bin/env python3
"""Week-by-week team projections from current rosters.

usage: project_rosters.py rosters.local.txt league.local.json stats_dir season first_week as_of outlook.local.json
rosters.local.txt  Yahoo's "Starting Rosters" page, copied and pasted as text
league.local.json  the data feed (only team names and ids are read)
stats_dir          stats_player_week_<season>.csv, ..._<season-1>.csv and games.csv from nflverse-data releases
first_week         the week the pasted injury tags are about
Writes outlook.local.json and outlook.local.sql (team ids and numbers only), plus outlook.local.roster.sql: the roster
store for the commissioner's Rosters page, with player names and each player's expected points by week. Keep that one private.

Each player is rated from box scores with this league's scoring (recent games
count more, pulled toward last season). Each week the best legal lineup is built:
byes score nothing, injury tags set the chance a player suits up, and an empty or
weak spot is filled by a free agent. Where NFL betting lines are posted, ratings
move with the team's implied score. On 2025 and 2026 games that adjustment cut
errors a little (under 1% for players and kickers, 3 to 4% for defenses).
"""
import collections, csv, json, math, re, sys

HALF_LIFE=6; LAST_YEAR_WEIGHT=0.5
DEMAND={'QB':12,'RB':34,'WR':36,'TE':14,'K':12,'DEF':12}
def f(r,c):
    v=r.get(c) or ''
    return float(v) if v not in ('','NA') else 0.0
def offense(r):
    return (f(r,'passing_yards')/25+4*f(r,'passing_tds')-f(r,'passing_interceptions')
      +f(r,'rushing_yards')/10+6*f(r,'rushing_tds')+f(r,'receptions')+f(r,'receiving_yards')/10
      +6*f(r,'receiving_tds')+6*f(r,'special_teams_tds')+6*f(r,'fumble_recovery_tds')
      +2*(f(r,'passing_2pt_conversions')+f(r,'rushing_2pt_conversions')+f(r,'receiving_2pt_conversions'))
      -2*(f(r,'sack_fumbles_lost')+f(r,'rushing_fumbles_lost')+f(r,'receiving_fumbles_lost')))
def kicking(r):
    return (3*(f(r,'fg_made_0_19')+f(r,'fg_made_20_29')+f(r,'fg_made_30_39'))+4*f(r,'fg_made_40_49')
            +5*(f(r,'fg_made_50_59')+f(r,'fg_made_60_'))+f(r,'pat_made'))
def pa_points(a):
    return 10 if a==0 else 7 if a<=6 else 4 if a<=13 else 1 if a<=20 else 0 if a<=27 else -1 if a<=34 else -4
SCHED={}  # (season, week, team) -> schedule and betting line
D=None

def read_schedule(folder, season):
    global D
    D=folder
    years={str(y) for y in (season-1,season)}
    for r in csv.DictReader(open(f'{D}/games.csv')):
        if r['game_type']!='REG' or r['season'] not in years: continue
        s,w=int(r['season']),int(r['week'])
        sp=float(r['spread_line']) if r['spread_line'] not in ('','NA') else None
        tl=float(r['total_line']) if r['total_line'] not in ('','NA') else None
        for team,opp,theirs,sign in ((r['home_team'],r['away_team'],r['away_score'],1),(r['away_team'],r['home_team'],r['home_score'],-1)):
            SCHED[s,w,team]={'opp':opp,'allowed':None if theirs in ('','NA') else float(theirs),
              'implied':None if sp is None or tl is None else tl/2+sign*sp/2,
              'opp_implied':None if sp is None or tl is None else tl/2-sign*sp/2}

def load(season):
    """-> {player_key: {'name','pos','weeks':{week:(pts,team)}}}; DEF keyed by team code."""
    out={}; dfn=collections.defaultdict(float); teams=set()
    for r in csv.DictReader(open(f'{D}/stats_player_week_{season}.csv')):
        if r['season_type']!='REG': continue
        w=int(r['week']); t=r['team']; teams.add((w,t))
        dfn[w,t]+=(f(r,'def_sacks')+2*f(r,'def_interceptions')+2*f(r,'fumble_recovery_opp')+6*f(r,'def_tds')
                   +6*f(r,'special_teams_tds')+2*f(r,'def_safeties')+2*(f(r,'def_fg_blocks')+f(r,'def_punt_blocks')+f(r,'def_pat_blocks')))
        pos=r['position']
        if pos=='FB': pos='RB'
        if pos not in ('QB','RB','WR','TE','K'): continue
        p=out.setdefault(r['player_id'],{'name':r['player_display_name'],'pos':pos,'weeks':{}})
        p['weeks'][w]=(kicking(r) if pos=='K' else offense(r), t)
    for (w,t) in teams:
        a=SCHED[season,w,t]['allowed']
        p=out.setdefault('DEF:'+t,{'name':t,'pos':'DEF','weeks':{}})
        p['weeks'][w]=(dfn[w,t]+pa_points(a), t)
    return out
def replacement(data, min_games=6):
    out={}
    for pos,n in DEMAND.items():
        m=sorted((sum(v[0] for v in p['weeks'].values())/len(p['weeks']) for p in data.values() if p['pos']==pos and len(p['weeks'])>=min_games),reverse=True)
        out[pos]=sum(m[n:n+3])/len(m[n:n+3]) if m[n:n+3] else sum(m[-3:])/3
    return out
def rating(pid, pos, hist, last, rep, prior_games):
    """hist: list of points in week order (this season, before the week being predicted)."""
    prior=rep[pos]
    lp=last.get(pid)
    if lp and len(lp['weeks'])>=6:
        avg=sum(v[0] for v in lp['weeks'].values())/len(lp['weeks'])
        prior=LAST_YEAR_WEIGHT*avg+(1-LAST_YEAR_WEIGHT)*rep[pos]
    if not hist: return prior
    wt=[0.5**((len(hist)-1-i)/HALF_LIFE) for i in range(len(hist))]
    recent=sum(a*b for a,b in zip(wt,hist))/sum(wt)
    n=sum(wt)**2/sum(a*a for a in wt)
    return (n*recent+prior_games*prior)/(n+prior_games)


K_VEGAS=0.5; DEF_SLOPE=0.35; PRIOR={'QB':4,'RB':4,'WR':4,'TE':4,'K':16,'DEF':16}
WEIGHT_HISTORY=0  # rosters only: a walk-forward test over this season's games scored best with no weight on past scores
CODE={'LAR':'LA'}
# Chance a tagged player suits up, by weeks ahead: (this week, next week, later). A judgment call.
PLAY={'':(1,1,1),'Q':(.75,.95,1),'D':(.15,.7,.9),'O':(0,.5,.7),'IR':(0,0,.15),'IR-R':(0,.25,.5)}
TYPICAL={'':1,'Q':1,'D':1,'O':.8,'IR':.1,'IR-R':.5}


def parse_rosters(text, league):
    norm=lambda s: s.replace('\u2019',"'").strip()
    teams={norm(t['name']):t['id'] for t in league['teams']}
    L=[norm(x) for x in text.split('\n')]
    slots={'QB','RB','WR','TE','W/R/T','K','DEF','BN','IR'}
    out={}; cur=None; i=0
    while i<len(L):
        s=L[i]
        if s in teams: cur=teams[s]; out[cur]=[]; i+=1; continue
        if cur and s in slots and i+4<len(L):
            name,meta,where=L[i+1],L[i+2],L[i+3]
            if not meta.startswith(name): raise SystemExit(f'Could not read the roster near {name}')
            tag=re.sub(r'(No new player Notes|New Player Note|Player Note|Video Forecast)','',meta[len(name):])
            tag=re.sub(r'[^A-Z-]','',tag)
            nfl,pos=[x.strip() for x in where.split(' - ')]
            out[cur].append({'slot':s,'name':name,'nfl':nfl.upper(),'pos':re.sub(r'[^A-Z]','',pos),'tag':tag}); i+=5; continue
        i+=1
    if len(out)!=len(teams): raise SystemExit(f'Found {len(out)} of {len(teams)} rosters')
    return out

def main(rosters_path, league_path, folder, season, first, as_of, out_path):
    season=int(season); first=int(first)
    read_schedule(folder, season)
    WEEKS=range(first,18)
    if rosters_path.endswith('.json'):
        rosters=json.load(open(rosters_path, encoding='utf-8'))  # already read once: {team: [{slot, name, nfl, pos, tag}]}
    else:
        rosters=parse_rosters(open(rosters_path, encoding='utf-8').read(), json.load(open(league_path)))
    plain=lambda s: re.sub(r'\s+(Jr\.?|Sr\.?|II|III|IV)$','',s).replace('.','').replace("'",'').replace('\u2019','').lower()
    data={s:load(s) for s in (season-1,season)}
    rep=replacement(data[season-1])
    through=max(w for p in data[season].values() for w in p['weeks'])
    index=collections.defaultdict(list)
    for year in (season,season-1):
        for pid,p in data[year].items():
            if p['pos']!='DEF' and (pid,p) not in index[plain(p['name']),p['pos']]:
                if not any(pid==q for q,_ in index[plain(p['name']),p['pos']]): index[plain(p['name']),p['pos']].append((pid,p))

    def info(pid,pos,team):
        now=data[season].get(pid); weeks=sorted(now['weeks']) if now else []
        hist=[now['weeks'][w][0] for w in weeks]
        r=rating(pid,pos,hist,data[season-1],rep,PRIOR[pos])
        last=data[season-1].get(pid)
        if not hist and not (last and len(last['weeks'])>=6): r=0.5*rep[pos]
        past=[SCHED[season,w,now['weeks'][w][1]] for w in weeks] if now else []
        return {'rating':r,'games':len(hist),'past':past,'recent':sum(1 for w in weeks if w>through-4)}

    unmatched=[]
    def find(p):
        team=CODE.get(p['nfl'],p['nfl'])
        if p['pos']=='DEF': return 'DEF:'+team
        c=index.get((plain(p['name']),p['pos']),[])
        if len(c)>1:
            same=[(i,q) for i,q in c if q['weeks'] and q['weeks'][max(q['weeks'])][1]==team]
            c=same or c
        if len(c)>1: raise SystemExit(f'ambiguous {p}')
        if not c: unmatched.append((p['name'],p['pos'],p['nfl'])); return 'NEW:'+p['name']
        return c[0][0]

    def points(pid,pos,team,week,inf):
        """Expected points if he plays: None on a bye."""
        g=SCHED.get((season,week,team))
        if g is None: return None
        r=inf['rating']
        past=[x for x in inf['past'] if x['implied']]
        if g['implied'] and past:
            if pos=='DEF': r-=DEF_SLOPE*(g['opp_implied']-sum(x['opp_implied'] for x in past)/len(past))
            else: r*=(g['implied']/(sum(x['implied'] for x in past)/len(past)))**K_VEGAS
        return r

    def lineup(cands, floor):
        """cands: [(ev,pos,name)], floor: waiver pickup value by position."""
        pool=sorted(cands,reverse=True); total=0; used=[]
        def take(eligible, fallback):
            nonlocal total
            for i,(ev,pos,name) in enumerate(pool):
                if pos in eligible and ev>fallback:
                    pool.pop(i); total+=ev; used.append((name,pos,round(ev,1))); return
            total+=fallback; used.append(('waiver pickup','/'.join(eligible),round(fallback,1)))
        for pos,n in (('QB',1),('RB',2),('WR',2),('TE',1)):
            for _ in range(n): take((pos,),floor[pos])
        for _ in range(2): take(('RB','WR','TE'),max(floor['RB'],floor['WR'],floor['TE']))
        for pos in ('K','DEF'): take((pos,),floor[pos])
        return total, used

    ids={t:[(find(p),p) for p in v] for t,v in rosters.items()}
    taken={i for v in ids.values() for i,_ in v}
    def floors(week, free):
        out={}
        for pos in DEMAND:
            v=sorted((s for pid,q,team,inf in free if q==pos and (s:=points(pid,q,team,week,inf)) is not None),reverse=True)
            out[pos]=v[2]   # third best free agent: rivals get the first two
        return out
    # NFL team for free agents: where he last played.
    free=[(pid,p['pos'],p['weeks'][max(p['weeks'])][1]) for pid,p in data[season].items() if pid not in taken]
    free=[(pid,pos,team,info(pid,pos,team)) for pid,pos,team in free]
    free=[x for x in free if x[3]['recent']>=2]
    FLOOR={w:floors(w, free) for w in WEEKS}
    typical_floor={p:sum(FLOOR[w][p] for w in WEEKS)/len(WEEKS) for p in DEMAND}

    result={}
    for t,v in ids.items():
        infos=[(pid,p,CODE.get(p['nfl'],p['nfl']),info(pid,p['pos'],CODE.get(p['nfl'],p['nfl']))) for pid,p in v]
        cands=[]
        for pid,p,team,inf in infos:
            pr=TYPICAL[p['tag']]; fl=typical_floor[p['pos']]
            cands.append((fl+pr*(inf['rating']-fl),p['pos'],p['name']))
        typical,_=lineup(cands,typical_floor)
        weeks={}
        per_player=[{} for _ in infos]
        for w in WEEKS:
            cands=[]; missing=[]
            for i,(pid,p,team,inf) in enumerate(infos):
                val=points(pid,p['pos'],team,w,inf)
                pr=0 if val is None else PLAY[p['tag']][min(w-first,2)]
                fl=FLOOR[w][p['pos']]
                ev=fl+pr*((val or 0)-fl) if val is not None else 0
                per_player[i][w]=round(ev,1)
                cands.append((ev,p['pos'],p['name']))
                if pr<1 and inf['rating']>=rep[p['pos']] and p['pos'] not in ('K','DEF'):
                    missing.append((round(inf['rating'],1),p['name'],'bye' if val is None else p['tag']))
            total,used=lineup(cands,FLOOR[w])
            weeks[w]={'total':total,'lineup':used,'missing':sorted(missing,reverse=True)}
        result[t]={'typical':typical,'weeks':weeks,'players':[(p,per_player[i]) for i,(pid,p,team,inf) in enumerate(infos)]}

    mean_typ=sum(r['typical'] for r in result.values())/12
    outlook={'asOf':as_of,'statsThroughWeek':through,'historyWeight':WEIGHT_HISTORY,
      'teams':{t:{'roster':round(r['typical']-mean_typ,2),
                  'weeks':{str(w):round(r['weeks'][w]['total']-r['typical'],2) for w in WEEKS}} for t,r in sorted(result.items())}}
    json.dump(outlook,open(out_path,'w'),separators=(',',':'))
    quoted=json.dumps(outlook,separators=(',',':')).replace("'", "''")
    with open(re.sub(r'\.json$','',out_path)+'.sql','w') as sql:
        sql.write("insert into public.league_info (key, value) values ('roster_outlook', '"+quoted+"'::jsonb)\n"
                  "on conflict (key) do update set value = excluded.value;\n")
    # The roster store for the commissioner's page: every player with the points he is expected to score each week.
    q=lambda x: "'"+str(x).replace("'","''")+"'"
    base=re.sub(r'\.json$','',out_path)
    meta={'asOf':as_of,'weeks':list(WEEKS),
          'floors':{str(w):{pos:round(v,2) for pos,v in FLOOR[w].items()} for w in WEEKS},
          'typical':{t:round(r['typical'],3) for t,r in result.items()}}
    rows=[]
    for t,r in sorted(result.items()):
        for n,(p,evs) in enumerate(r['players']):
            rows.append("(%s,%s,%s,%s,%s,%s::jsonb,%d)"%(q(t),q(p['name']),q(p['pos']),q(p['nfl']),q(p['tag']),q(json.dumps({str(w):v for w,v in evs.items()},separators=(',',':'))),n))
    with open(base+'.roster.sql','w') as sql:
        sql.write("delete from public.roster_players where team_id in (%s);\n"%','.join(q(t) for t in result))
        sql.write("insert into public.roster_players (team_id, name, pos, nfl, tag, weeks, sort) values\n"+",\n".join(rows)+";\n")
        sql.write("insert into public.league_info (key, value) values ('roster_meta', %s::jsonb)\non conflict (key) do update set value = excluded.value;\n"%q(json.dumps(meta,separators=(',',':'))))
    if unmatched: print('No NFL stats found for:', ', '.join(n for n,_,_ in unmatched))
    return outlook, result

if __name__=='__main__':
    main(*sys.argv[1:])
