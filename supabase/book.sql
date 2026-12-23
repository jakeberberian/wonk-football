-- The sportsbook: play money only. Structure and settings, no league data.
--
-- Every rule that matters is enforced here, not in the browser:
--   * prices come from a board the commissioner posted, never from the bettor
--   * betting stops at the week's first kickoff, or as soon as any game changes
--   * balances, stake limits and own-team rules are checked inside one lock
--   * results are worked out from the final scores each time they're read
-- The tables are closed to public keys. Only the `book` Edge Function (service
-- role) may call book_api().

create extension if not exists pgcrypto with schema extensions;

-- First NFL kickoff of each week (public schedule). Betting closes then.
create table public.book_weeks (
  week int primary key check (week between 1 and 17),
  closes_at timestamptz not null
);

insert into public.book_weeks (week, closes_at) values
  (13, '2026-12-03 20:15 America/New_York'),
  (14, '2026-12-10 20:15 America/New_York'),
  (15, '2026-12-17 20:15 America/New_York'),
  (16, '2026-12-24 20:15 America/New_York'),
  (17, '2026-12-31 20:15 America/New_York');

create table public.book_accounts (
  team_id text primary key references public.teams (id),
  pin_hash text not null,
  failed int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  last_seen_at timestamptz,
  logins int not null default 0
);

-- A signed-in device. Only a hash of its token is kept.
create table public.book_sessions (
  token_hash text primary key,
  team_id text not null references public.book_accounts (team_id) on delete cascade,
  created_at timestamptz not null default now()
);

-- A posted set of prices.
create table public.book_boards (
  id bigint generated always as identity primary key,
  week int not null references public.book_weeks (week),
  game_ids text[] not null,
  -- Fingerprint of every game when posted. Any change closes the board.
  stamp text not null,
  lines jsonb not null,
  posted_at timestamptz not null default now()
);

create table public.book_bets (
  id bigint generated always as identity primary key,
  team_id text not null references public.teams (id),
  board_id bigint not null references public.book_boards (id),
  week int not null,
  market text not null,
  game_id text references public.games (id),
  pick text not null,
  line numeric(6, 2),
  price int not null check (abs(price) between 100 and 10000),
  stake int not null check (stake > 0),
  -- A parlay's game legs, each at the price it was taken. Null on single bets.
  legs jsonb,
  -- Other people see a bet once its board has closed.
  closes_at timestamptz not null,
  -- For the commissioner to cancel an obvious pricing mistake.
  voided boolean not null default false,
  placed_at timestamptz not null default now()
);

create index book_bets_team_idx on public.book_bets (team_id);
create index book_bets_board_idx on public.book_bets (board_id);
create index book_bets_game_idx on public.book_bets (game_id);
create index book_sessions_team_idx on public.book_sessions (team_id);
create index book_boards_week_idx on public.book_boards (week);

alter table public.book_weeks enable row level security;
alter table public.book_accounts enable row level security;
alter table public.book_sessions enable row level security;
alter table public.book_boards enable row level security;
alter table public.book_bets enable row level security;
revoke all on public.book_weeks, public.book_accounts, public.book_sessions, public.book_boards, public.book_bets
  from anon, authenticated;

insert into public.league_info (key, value) values
  ('book', '{"commissioner": "t01", "bankroll": 1000, "maxStake": 250, "maxPropStake": 250, "maxFutureStake": 250, "maxParlayStake": 250}')
on conflict (key) do nothing;

create or replace function public.book_stamp() returns text
language sql stable set search_path = public as $$
  select md5(coalesce(string_agg(
    concat_ws('|', id, week, team_a, team_b, status, score_a, score_b, slot), ';' order by id), ''))
  from games;
$$;

create or replace function public.book_next_week() returns int
language sql stable set search_path = public as $$
  select min(week) from games where status <> 'final';
$$;

-- Seeds from finished regular-season games: record, then total points.
create or replace function public.book_standings()
returns table (team text, place int, wins int, half_wins int, points numeric)
language sql stable set search_path = public as $$
  select t.team,
         (row_number() over (order by sum(t.half_wins) desc, sum(t.pts) desc, t.team))::int,
         (count(*) filter (where t.half_wins = 2))::int,
         sum(t.half_wins)::int,
         sum(t.pts)
  from (
    select team_a as team,
           case when status = 'final' then score_a else 0 end as pts,
           case when status <> 'final' then 0 when score_a > score_b then 2 when score_a = score_b then 1 else 0 end
             as half_wins
    from games where week <= 14
    union all
    select team_b,
           case when status = 'final' then score_b else 0 end,
           case when status <> 'final' then 0 when score_b > score_a then 2 when score_a = score_b then 1 else 0 end
    from games where week <= 14
  ) t
  group by t.team;
$$;

-- A game line against the final score: 'open', 'won', 'lost' or 'void'. An
-- alternate spread or total is graded like the main one, from its own number.
-- A team total is one team's score. A margin is how far the winner won by:
-- under 10, 10 to 25, or 25 or more (a tie pays nobody).
create or replace function public.book_game_result(p_game text, p_market text, p_pick text, p_line numeric)
returns text
language plpgsql stable set search_path = public as $$
declare
  g games;
  mine numeric;
  other numeric;
  kind text := p_market;
  pick text := p_pick;
  team text := split_part(p_pick, '|', 1);
  way text := split_part(p_pick, '|', 2);
begin
  select * into g from games where id = p_game;
  if not found or g.status <> 'final' then return 'open'; end if;
  if kind = 'alt_spread' then
    kind := 'spread';
    pick := team;
  elsif kind = 'alt_total' then
    kind := 'total';
    pick := team;
  end if;
  if kind = 'team_total' then
    mine := case when team = g.team_a then g.score_a when team = g.team_b then g.score_b end;
    if mine is null or mine = p_line then return 'void'; end if;
    return case when (mine > p_line) = (way = 'over') then 'won' else 'lost' end;
  end if;
  if kind = 'margin' then
    if team = g.team_a then mine := g.score_a - g.score_b;
    elsif team = g.team_b then mine := g.score_b - g.score_a;
    else return 'void';
    end if;
    if mine = 0 then return 'void'; end if;
    if mine < 0 then return 'lost'; end if;
    return case when way = (case when mine < 10 then 'under10' when mine < 25 then '10to25' else '25plus' end)
                then 'won' else 'lost' end;
  end if;
  if kind = 'total' then
    if g.score_a + g.score_b = p_line then return 'void'; end if;
    return case when (g.score_a + g.score_b > p_line) = (pick = 'over') then 'won' else 'lost' end;
  end if;
  if pick = g.team_a then mine := g.score_a; other := g.score_b;
  elsif pick = g.team_b then mine := g.score_b; other := g.score_a;
  else return 'void';
  end if;
  mine := mine + coalesce(p_line, 0);
  if mine = other then return 'void'; end if;
  return case when mine > other then 'won' else 'lost' end;
end;
$$;

-- What $1 returns at a price, stake included.
create or replace function public.book_decimal(price int) returns numeric
language sql immutable as $$
  select case when price > 0 then 1 + price / 100.0 else 1 + 100.0 / -price end;
$$;

-- The same price as decimal odds: what $1 returns, stake included. It makes
-- exposure easy to read, so it is kept next to every American price.
alter table public.book_bets
  add column if not exists decimal_price numeric(9, 4) generated always as (public.book_decimal(price)) stored;

-- A bet that used the weekly boost token, at the boosted price. It can't be sold back.
alter table public.book_bets add column if not exists boosted boolean not null default false;

-- A free parlay: the stake is the house's. A win pays the profit only, a loss costs nothing.
alter table public.book_bets add column if not exists free boolean not null default false;
create or replace function public.book_cost(b public.book_bets) returns numeric
language sql immutable set search_path = public as $$ select case when b.free then 0 else b.stake end $$;

-- A bet the bettor sold back to the book before the games. What it paid, what it
-- was worth before the margin, and the margin taken, so any cash out can be audited.
alter table public.book_bets
  add column if not exists cashed_out numeric(10, 2) check (cashed_out is null or cashed_out >= 0),
  add column if not exists cashed_at timestamptz,
  add column if not exists cashout_value numeric(10, 2),
  add column if not exists cashout_margin numeric(5, 4);

-- The price of a parlay, or null if it isn't allowed. Same rules as parlayPrice()
-- in src/lib/odds.ts: two to five legs, the legs' payouts multiplied, then the
-- book keeps a margin of the multiplied payout: 20% with two legs, 30% with
-- three, 40% with four, 50% with five, and 5 points more each time the payout
-- doubles past 4x, up to 65%.
-- Rounded toward the house,
-- +2500 at the longest.
create or replace function public.book_parlay_price(prices int[]) returns int
language plpgsql immutable as $$
declare
  legs int := array_length(prices, 1);
  product double precision := 1;
  best double precision := 0;
  p int;
  margin double precision;
  paid double precision;
  raw double precision;
  size double precision;
  step int;
  result int;
begin
  if legs is null or legs < 2 or legs > 5 then return null; end if;
  foreach p in array prices loop
    product := product * public.book_decimal(p)::double precision;
    best := greatest(best, public.book_decimal(p)::double precision);
  end loop;
  margin := least(0.65, case legs when 2 then 0.20 when 3 then 0.30 when 4 then 0.40 else 0.50 end + 0.05 * greatest(0, ln(product / 4) / ln(2::double precision)));
  paid := product * (1 - margin);
  if paid <= 1 then return null; end if;
  raw := case when paid >= 2 then (paid - 1) * 100 else -100 / (paid - 1) end;
  size := abs(raw);
  step := case when size < 200 then 5 when size < 500 then 10 when size < 1000 then 25 when size < 5000 then 100 else 500 end;
  result := case when raw > 0 then floor(size / step + 0.000001) * step else -ceil(size / step - 0.000001) * step end;
  result := least(2500, greatest(-10000, result));
  if result = -100 then result := 100; end if;
  return case when public.book_decimal(result) > best + 0.000000001 then result end;
end;
$$;

-- 'open', 'won', 'lost', 'void' (stake returned) or 'cashed' (sold back early).
-- True once the regular season is over and the team can no longer reach its bracket's title game: it missed the
-- bracket (playoffs are places 1-6, consolation 7-12) or it has lost a bracket game before the final.
create or replace function public.book_team_out(t text, bracket text) returns boolean
language sql stable set search_path = public as $$
  select coalesce(
    (select count(*) from games where week <= 14 and status = 'final') = 84
    and (
      not exists (select 1 from book_standings() s
                  where s.team = t and s.place between case bracket when 'playoff' then 1 else 7 end
                                                   and case bracket when 'playoff' then 6 else 12 end)
      or exists (select 1 from games x
                 where x.status = 'final' and x.score_a <> x.score_b
                   and x.slot like bracket || '-%' and x.slot <> bracket || '-final'
                   and t = case when x.score_a < x.score_b then x.team_a else x.team_b end)),
    false);
$$;

-- The mile is the loser of the consolation fifth-place game, so only a consolation team that lost its first game
-- (places 9-12) can be in it. Out once the season is over and the team has a bye or has won that first game.
create or replace function public.book_mile_out(t text) returns boolean
language sql stable set search_path = public as $$
  select coalesce(
    (select count(*) from games where week <= 14 and status = 'final') = 84
    and (
      not exists (select 1 from book_standings() s where s.team = t and s.place between 9 and 12)
      or exists (select 1 from games x
                 where x.status = 'final' and x.score_a <> x.score_b and x.slot like 'consolation-q%'
                   and t = case when x.score_a > x.score_b then x.team_a else x.team_b end)),
    false);
$$;

-- Who wins the bracket challenge, as a bet's result: 'open' until all 14 bracket games are final, then won for
-- the entry with the most points (the closest guess at the title game's total splits a tie), void for an
-- entry level with the winner on both, and lost for everyone else. Points are the same as src/lib/challenge.ts.
create or replace function public.book_bracket_winner_result(p_team text) returns text
language plpgsql stable set search_path = public as $$
declare
  total numeric;
  mine bigint;
  leaders bigint;
begin
  if (select count(*) from games where slot is not null and status = 'final' and score_a <> score_b) < 14 then
    return 'open';
  end if;
  select score_a + score_b into total from games where slot = 'playoff-final';
  with w as (
    select slot, case when score_a > score_b then team_a else team_b end as team
    from games where slot is not null and status = 'final' and score_a <> score_b
  ), s as (
    select e.team_id, abs(e.tiebreak - total) as miss,
           coalesce(sum(case split_part(w.slot, '-', 2)
                          when 'q1' then 1 when 'q2' then 1 when 's1' then 2 when 's2' then 2
                          when 'fifth' then 1 when 'final' then 4 else 2 end)
                    filter (where e.picks ->> w.slot = w.team), 0) as pts
    from challenge_entries e cross join w group by e.team_id, e.tiebreak
  ), r as (
    select team_id, rank() over (order by pts desc, miss asc) as place from s
  )
  select (select place from r where team_id = p_team), (select count(*) from r where place = 1) into mine, leaders;
  if mine is null then return 'void'; end if;
  if mine > 1 then return 'lost'; end if;
  return case when leaders > 1 then 'void' else 'won' end;
end;
$$;

create or replace function public.book_result(b public.book_bets) returns text
language plpgsql stable set search_path = public as $$
declare
  g games;
  ids text[];
  pending int;
  mine numeric;
  best numeric;
  worst numeric;
  happened boolean;
  winner text;
  seed int;
  slot_name text;
begin
  if b.voided then return 'void'; end if;
  if b.cashed_out is not null then return 'cashed'; end if;

  if b.market in ('moneyline', 'spread', 'total', 'team_total', 'alt_spread', 'alt_total', 'margin') then
    return book_game_result(b.game_id, b.market, b.pick, b.line);
  end if;

  -- One losing leg loses it. Refunded legs drop out.
  if b.market = 'parlay' then
    return (
      select case
        when count(*) filter (where r = 'lost') > 0 then 'lost'
        when count(*) filter (where r = 'open') > 0 then 'open'
        when count(*) filter (where r = 'won') = 0 then 'void'
        else 'won' end
      from (
        select book_game_result(e ->> 'gameId', e ->> 'market', e ->> 'pick', (e ->> 'line')::numeric) as r
        from jsonb_array_elements(b.legs) e
      ) x);
  end if;

  if b.market in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high',
                  'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser') then
    select game_ids into ids from book_boards where id = b.board_id;
    select count(*) filter (where status <> 'final') into pending from games where id = any (ids);
    if pending > 0 then return 'open'; end if;
    -- Head to head: the first team outscores the second. A tie is a push, and so is a team that didn't play.
    if b.market = 'h2h' then
      select max(s.pts) filter (where s.t = split_part(b.pick, '|', 1))
           - max(s.pts) filter (where s.t = split_part(b.pick, '|', 2)) into mine
        from games x cross join lateral (values (x.team_a, x.score_a), (x.team_b, x.score_b)) s (t, pts)
        where x.id = any (ids);
      if mine is null or mine = 0 then return 'void'; end if;
      return case when mine > 0 then 'won' else 'lost' end;
    end if;
    -- The highest score among the teams that lost. A tie for it pays every team in the tie.
    if b.market = 'best_loser' then
      select case when x.team_a = b.pick and x.score_a < x.score_b then x.score_a
                  when x.team_b = b.pick and x.score_b < x.score_a then x.score_b end into mine
        from games x where x.id = any (ids) and b.pick in (x.team_a, x.team_b);
      if not found then return 'void'; end if;
      if mine is null then return 'lost'; end if;
      return case when mine = (select max(least(x.score_a, x.score_b)) from games x
                               where x.id = any (ids) and x.score_a <> x.score_b) then 'won' else 'lost' end;
    end if;
    select max(s.pts), min(s.pts) into best, worst
      from games x cross join lateral (values (x.score_a), (x.score_b)) s (pts)
      where x.id = any (ids);
    if b.market = 'best_score' then
      if best = b.line then return 'void'; end if;
      return case when (best > b.line) = (split_part(b.pick, '|', 1) = 'over') then 'won' else 'lost' end;
    end if;
    -- Over or under on a number for the whole week: all the points, the lowest score,
    -- the smallest margin, or how many posted underdogs (a plus spread) won.
    if b.market in ('week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets') then
      mine := case b.market
        when 'week_points' then (select sum(x.score_a + x.score_b) from games x where x.id = any (ids))
        when 'lowest_score' then worst
        when 'closest_game' then (select min(abs(x.score_a - x.score_b)) from games x where x.id = any (ids))
        when 'biggest_margin' then (select max(abs(x.score_a - x.score_b)) from games x where x.id = any (ids))
        when 'highest_game' then (select max(x.score_a + x.score_b) from games x where x.id = any (ids))
        when 'high_scores' then (select count(*) from games x cross join lateral (values (x.score_a), (x.score_b)) s (pts)
                                 where x.id = any (ids) and s.pts >= 150)
        when 'low_games' then (select min(x.score_a + x.score_b) from games x where x.id = any (ids))
        when 'blowouts' then (select count(*) from games x where x.id = any (ids) and abs(x.score_a - x.score_b) >= 30)
        else (select count(*) from games x, book_boards bd
              where bd.id = b.board_id and x.id = any (ids)
                and exists (select 1 from jsonb_array_elements(bd.lines) e
                            where e ->> 'market' = 'spread' and e ->> 'gameId' = x.id and (e ->> 'line')::numeric > 0
                              and ((e ->> 'pick' = x.team_a and x.score_a > x.score_b)
                                or (e ->> 'pick' = x.team_b and x.score_b > x.score_a))))
        end;
      if mine = b.line then return 'void'; end if;
      return case when (mine > b.line) = (split_part(b.pick, '|', 1) = 'over') then 'won' else 'lost' end;
    end if;
    if b.market in ('nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high') then
      if b.market = 'nailbiter' then
        happened := exists (select 1 from games where id = any (ids) and abs(score_a - score_b) < 5);
      elsif b.market = 'semis_close' then
        -- Both playoff semifinals decided by under 10. A week without the pair has nothing to settle: void.
        if (select count(*) from games where id = any (ids) and slot in ('playoff-s1', 'playoff-s2')) <> 2 then return 'void'; end if;
        happened := not exists (select 1 from games where id = any (ids) and slot in ('playoff-s1', 'playoff-s2')
                                and abs(score_a - score_b) >= 10);
      elsif b.market = 'two_hundred' then
        happened := best >= 200;
      elsif b.market = 'loses_150' then
        happened := exists (select 1 from games where id = any (ids)
                            and least(score_a, score_b) >= 150 and score_a <> score_b);
      else
        happened := best > b.line;
      end if;
      return case when happened = (b.pick = 'yes') then 'won' else 'lost' end;
    end if;
    select case when x.team_a = b.pick then x.score_a else x.score_b end into mine
      from games x where x.id = any (ids) and b.pick in (x.team_a, x.team_b);
    if mine is null then return 'void'; end if;
    return case when mine = (case when b.market = 'top_scorer' then best else worst end) then 'won' else 'lost' end;
  end if;

  -- Yes as soon as it happens. No only once the season is over.
  if b.market = 'season_high' then
    if exists (select 1 from games where week >= b.week and status = 'final'
               and greatest(score_a, score_b) > b.line) then
      return case when b.pick = 'yes' then 'won' else 'lost' end;
    end if;
    if exists (select 1 from games where slot = 'playoff-final' and status = 'final')
       and not exists (select 1 from games where week = 17 and status <> 'final') then
      return case when b.pick = 'no' then 'won' else 'lost' end;
    end if;
    return 'open';
  end if;

  -- Decided when all 84 regular-season games are final.
  if b.market in ('playoffs', 'bye', 'top_seed', 'points_leader', 'cut_on_points', 'eight_wins_out',
                  'season_wins', 'season_rank', 'season_finish', 'record_leader') then
    if (select count(*) from games where week <= 14 and status = 'final') < 84 then return 'open'; end if;
    -- Standings bets: wins (a tie is half a win), place in the standings, exact place, best record.
    if b.market in ('season_wins', 'season_rank') then
      select case when b.market = 'season_wins' then s.half_wins / 2.0 else s.place end into mine
        from book_standings() s where s.team = split_part(b.pick, '|', 1);
      if mine is null or mine = b.line then return 'void'; end if;
      return case when (mine > b.line) = (split_part(b.pick, '|', 2) = 'over') then 'won' else 'lost' end;
    end if;
    if b.market = 'season_finish' then
      select s.place into seed from book_standings() s where s.team = split_part(b.pick, '|', 1);
      return case when seed = split_part(b.pick, '|', 2)::int then 'won' else 'lost' end;
    end if;
    if b.market = 'record_leader' then
      happened := (select s.half_wins from book_standings() s where s.team = b.pick)
                = (select max(s.half_wins) from book_standings() s);
      return case when happened then 'won' else 'lost' end;
    end if;
    if b.market = 'cut_on_points' then
      happened := (select half_wins from book_standings() where place = 6)
                = (select half_wins from book_standings() where place = 7);
      return case when happened = (b.pick = 'yes') then 'won' else 'lost' end;
    end if;
    if b.market = 'eight_wins_out' then
      happened := (select half_wins from book_standings() where place = 7) >= 16;
      return case when happened = (b.pick = 'yes') then 'won' else 'lost' end;
    end if;
    if b.market = 'points_leader' then
      happened := b.pick = (select s.team from book_standings() s order by s.points desc, s.team limit 1);
    else
      select s.place into seed from book_standings() s where s.team = b.pick;
      happened := seed <= case b.market when 'top_seed' then 1 when 'bye' then 2 else 6 end;
    end if;
    return case when happened then 'won' else 'lost' end;
  end if;

  -- A pick that is already out of its bracket loses now, not when the title game is played.
  if b.market in ('champion', 'final', 'matchup', 'consolation', 'mile') then
    if b.market in ('champion', 'final') and book_team_out(b.pick, 'playoff') then return 'lost'; end if;
    if b.market = 'matchup' and (book_team_out(split_part(b.pick, '|', 1), 'playoff')
                              or book_team_out(split_part(b.pick, '|', 2), 'playoff')) then return 'lost'; end if;
    if b.market = 'consolation' and book_team_out(b.pick, 'consolation') then return 'lost'; end if;
    if b.market = 'mile' and book_mile_out(b.pick) then return 'lost'; end if;
  end if;

  -- Decided once the title game matchup is entered.
  if b.market in ('final', 'matchup', 'no_bye_final') then
    select * into g from games where slot = 'playoff-final';
    if not found then return 'open'; end if;
    if b.market = 'final' then
      return case when b.pick in (g.team_a, g.team_b) then 'won' else 'lost' end;
    end if;
    if b.market = 'matchup' then
      return case when split_part(b.pick, '|', 1) in (g.team_a, g.team_b)
                   and split_part(b.pick, '|', 2) in (g.team_a, g.team_b) then 'won' else 'lost' end;
    end if;
    happened := not exists (select 1 from book_standings() s where s.place <= 2 and s.team in (g.team_a, g.team_b));
    return case when happened = (b.pick = 'yes') then 'won' else 'lost' end;
  end if;

  if b.market = 'bracket_winner' then return public.book_bracket_winner_result(b.pick); end if;

  -- Decided once every bracket game is final. Each team's place in the standings against where it ends up:
  -- the champion is 1st, the title game loser 2nd, third place 3rd and 4th, and so on down to 11th and 12th.
  if b.market = 'biggest_mover' then
    if (select count(*) from games where status = 'final' and score_a <> score_b
        and slot in ('playoff-final', 'playoff-third', 'playoff-fifth', 'consolation-final', 'consolation-third',
                     'consolation-fifth')) < 6 then
      return 'open';
    end if;
    return (
      with r as (
        select case when x.score_a > x.score_b then x.team_a else x.team_b end as w,
               case when x.score_a > x.score_b then x.team_b else x.team_a end as l,
               case x.slot when 'playoff-final' then 1 when 'playoff-third' then 3 when 'playoff-fifth' then 5
                           when 'consolation-final' then 7 when 'consolation-third' then 9 else 11 end as p
        from games x
        where x.slot in ('playoff-final', 'playoff-third', 'playoff-fifth', 'consolation-final', 'consolation-third',
                         'consolation-fifth')
      ), fin as (
        select team, min(place) as place from (select w as team, p as place from r union all select l, p + 1 from r) u
        group by team
      ), gap as (
        select f.team, abs(f.place - s.place) as d from fin f join book_standings() s on s.team = f.team
      )
      select case when (select d from gap where team = b.pick) = (select max(d) from gap) then 'won' else 'lost' end);
  end if;

  slot_name := case b.market
    when 'champion' then 'playoff-final'
    when 'top_seed_title' then 'playoff-final'
    when 'low_seed_title' then 'playoff-final'
    when 'consolation' then 'consolation-final'
    when 'mile' then 'consolation-fifth'
  end;
  select * into g from games where slot = slot_name;
  if not found or g.status <> 'final' or g.score_a = g.score_b then return 'open'; end if;
  winner := case when g.score_a > g.score_b then g.team_a else g.team_b end;
  if b.market in ('top_seed_title', 'low_seed_title') then
    select s.place into seed from book_standings() s where s.team = winner;
    happened := case when b.market = 'top_seed_title' then seed = 1 else seed in (5, 6) end;
    return case when happened = (b.pick = 'yes') then 'won' else 'lost' end;
  end if;
  if b.market = 'mile' then
    return case when b.pick = (case when g.score_a < g.score_b then g.team_a else g.team_b end) then 'won' else 'lost' end;
  end if;
  return case when b.pick = winner then 'won' else 'lost' end;
end;
$$;

-- What a winning bet returns, stake included.
create or replace function public.book_return(stake int, price int) returns numeric
language sql immutable as $$
  select round(stake + case when price > 0 then stake * price / 100.0 else stake * 100.0 / -price end, 2);
$$;

-- The price a winning bet is paid at. If a parlay leg was refunded, the other
-- legs are priced again (one leg left pays its own price), never above the
-- price taken.
create or replace function public.book_settle_price(b public.book_bets) returns int
language plpgsql stable set search_path = public as $$
declare
  live int[];
  again int;
begin
  if b.market <> 'parlay' then return b.price; end if;
  select array_agg((e ->> 'price')::int) into live
    from jsonb_array_elements(b.legs) e
    where book_game_result(e ->> 'gameId', e ->> 'market', e ->> 'pick', (e ->> 'line')::numeric) <> 'void';
  if coalesce(array_length(live, 1), 0) in (0, jsonb_array_length(b.legs)) then return b.price; end if;
  if array_length(live, 1) = 1 then
    again := live[1];
  else
    again := coalesce(book_parlay_price(live),
                      (select p from unnest(live) p order by book_decimal(p) desc limit 1));
  end if;
  return case when book_decimal(again) < book_decimal(b.price) then again else b.price end;
end;
$$;

-- Every bet with its result and what it has paid back so far.
create or replace function public.book_ledger()
returns table (bet public.book_bets, result text, paid numeric)
language sql stable set search_path = public as $$
  select b, r.result,
         case r.result when 'won' then book_return(b.stake, book_settle_price(b)) - case when b.free then b.stake else 0 end
                       when 'void' then book_cost(b)
                       when 'cashed' then b.cashed_out else 0 end
  from book_bets b cross join lateral (select book_result(b) as result) r;
$$;

create or replace function public.book_bet_json(b public.book_bets, result text, paid numeric) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'teamId', b.team_id, 'week', b.week, 'market', b.market, 'gameId', b.game_id,
    'pick', b.pick, 'line', b.line, 'price', b.price, 'stake', b.stake, 'placedAt', b.placed_at,
    'result', result, 'paid', paid, 'returns', public.book_return(b.stake, b.price),
    'cashedAt', b.cashed_at, 'boosted', b.boosted, 'free', b.free,
    'legs', (
      select jsonb_agg(e.leg || jsonb_build_object('result', public.book_game_result(
               e.leg ->> 'gameId', e.leg ->> 'market', e.leg ->> 'pick', (e.leg ->> 'line')::numeric))
             order by e.n)
      from jsonb_array_elements(b.legs) with ordinality as e (leg, n)));
$$;

-- Saves a board after checking that it's well formed and priced from today's scores.
create or replace function public.book_post(p_week int, p_finals int, p_points numeric, p_lines jsonb)
returns jsonb
language plpgsql set search_path = public as $$
declare
  cutoff timestamptz;
  ids text[];
  expected int;
  entry jsonb;
  m text;
  pick text;
  gid text;
  price numeric;
  line numeric;
  g games;
  seen text[] := '{}';
  new_id bigint;
begin
  if p_week is distinct from book_next_week() then
    return jsonb_build_object('error', 'Lines can only be posted for the next unplayed week.');
  end if;
  select closes_at into cutoff from book_weeks where week = p_week;
  if cutoff is null or now() >= cutoff then
    return jsonb_build_object('error', 'Betting for this week has already closed.');
  end if;
  if exists (select 1 from games where week = p_week and status = 'final') then
    return jsonb_build_object('error', 'This week has already started.');
  end if;
  if p_finals is distinct from (select count(*)::int from games where status = 'final')
     or p_points is distinct from (select coalesce(sum(score_a + score_b), 0) from games where status = 'final') then
    return jsonb_build_object('error', 'Scores changed since this page loaded. Refresh in a minute and try again.');
  end if;
  select array_agg(id order by id) into ids from games where week = p_week;
  expected := case when p_week <= 14 then 6 when p_week = 16 then 6 else 4 end;
  if coalesce(array_length(ids, 1), 0) <> expected then
    return jsonb_build_object('error', format('Week %s needs all %s matchups entered first.', p_week, expected));
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 900 then
    return jsonb_build_object('error', 'The lines are missing or malformed.');
  end if;

  for entry in select * from jsonb_array_elements(p_lines) loop
    m := entry ->> 'market';
    pick := entry ->> 'pick';
    gid := entry ->> 'gameId';
    price := (entry ->> 'price')::numeric;
    line := (entry ->> 'line')::numeric;
    if m is null or pick is null or price is null or price <> trunc(price) or abs(price) not between 100 and 10000
       or price > 2500 + 7500 * (m = any (array['champion', 'final', 'matchup', 'playoffs', 'top_seed', 'bye',
                                                'points_leader', 'consolation', 'mile', 'season_wins', 'season_rank',
                                                'season_finish', 'record_leader', 'biggest_mover', 'bracket_winner']))::int
       or entry ->> 'key' is distinct from concat(m, ':', coalesce(gid, ''), ':', pick)
       or (entry ->> 'key') = any (seen) then
      return jsonb_build_object('error', 'A line is malformed.');
    end if;
    seen := seen || (entry ->> 'key');
    if m in ('moneyline', 'spread', 'total') then
      select * into g from games where id = gid and week = p_week;
      if not found
         or (m = 'total' and pick not in ('over', 'under'))
         or (m <> 'total' and pick not in (g.team_a, g.team_b))
         or (m <> 'moneyline' and (line is null or abs(line - trunc(line)) <> 0.5))
         or (m = 'moneyline' and line is not null) then
        return jsonb_build_object('error', 'A game line is malformed.');
      end if;
    elsif m in ('team_total', 'alt_spread', 'alt_total', 'margin') then
      select * into g from games where id = gid and week = p_week;
      if not found or pick !~ '^[^|]+[|][^|]+$' and not (m = 'team_total' and pick ~ '^[^|]+[|](over|under)[|]-?[0-9]+([.][0-9]+)?$')
         or (m = 'team_total' and split_part(pick, '|', 3) <> ''
             and case when split_part(pick, '|', 3) ~ '^-?[0-9]+([.][0-9]+)?$'
                      then split_part(pick, '|', 3)::numeric is distinct from line else true end)
         or (m <> 'margin' and (line is null or abs(line - trunc(line)) <> 0.5))
         or (m = 'margin' and line is not null)
         or (m in ('team_total', 'alt_spread', 'margin') and split_part(pick, '|', 1) not in (g.team_a, g.team_b))
         or (m = 'team_total' and split_part(pick, '|', 2) not in ('over', 'under'))
         or (m = 'alt_total' and split_part(pick, '|', 1) not in ('over', 'under'))
         or (m in ('alt_spread', 'alt_total') and split_part(pick, '|', 2) !~ '^-?[0-9]+([.][0-9]+)?$')
         or (m in ('alt_spread', 'alt_total') and split_part(pick, '|', 2)::numeric is distinct from line)
         or (m = 'margin' and split_part(pick, '|', 2) not in ('under10', '10to25', '25plus')) then
        return jsonb_build_object('error', 'A game extra line is malformed.');
      end if;
    elsif m in ('champion', 'final', 'playoffs', 'top_seed', 'bye', 'points_leader', 'consolation', 'mile',
                'top_scorer', 'low_scorer', 'best_loser', 'record_leader', 'biggest_mover', 'bracket_winner') then
      if gid is not null or line is not null or not exists (select 1 from teams where id = pick)
         or (m = 'bracket_winner' and not exists (select 1 from challenge_entries where team_id = pick)) then
        return jsonb_build_object('error', 'A team line is malformed.');
      end if;
    elsif m = 'matchup' then
      if gid is not null or line is not null or pick !~ '^[^|]+[|][^|]+$'
         or split_part(pick, '|', 1) >= split_part(pick, '|', 2)
         or (select count(*) from teams where id in (split_part(pick, '|', 1), split_part(pick, '|', 2))) <> 2 then
        return jsonb_build_object('error', 'A matchup line is malformed.');
      end if;
    elsif m = 'h2h' then
      if gid is not null or line is not null or pick !~ '^[^|]+[|][^|]+$'
         or split_part(pick, '|', 1) = split_part(pick, '|', 2)
         or (select count(distinct v.t) from games x cross join lateral (values (x.team_a), (x.team_b)) v (t)
             where x.id = any (ids) and v.t in (split_part(pick, '|', 1), split_part(pick, '|', 2))) <> 2 then
        return jsonb_build_object('error', 'A head-to-head line is malformed.');
      end if;
    elsif m in ('season_wins', 'season_rank') then
      if gid is not null or line is null or abs(line - trunc(line)) <> 0.5
         or pick !~ '^[^|]+[|](over|under)$'
         or not exists (select 1 from teams where id = split_part(pick, '|', 1)) then
        return jsonb_build_object('error', 'A standings line is malformed.');
      end if;
    elsif m = 'season_finish' then
      if gid is not null or line is not null or pick !~ '^[^|]+[|]([1-9]|1[0-2])$'
         or not exists (select 1 from teams where id = split_part(pick, '|', 1)) then
        return jsonb_build_object('error', 'An exact-finish line is malformed.');
      end if;
    elsif m in ('best_score', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets') then
      if gid is not null or line is null or abs(line - trunc(line)) <> 0.5
         or not (pick in ('over', 'under')
                 or (m in ('best_score', 'week_points', 'lowest_score') and pick ~ '^(over|under)[|]-?[0-9]+([.][0-9]+)?$'
                     and case when split_part(pick, '|', 2) ~ '^-?[0-9]+([.][0-9]+)?$'
                              then split_part(pick, '|', 2)::numeric = line else false end)) then
        return jsonb_build_object('error', 'A weekly line is malformed.');
      end if;
    elsif m in ('week_high', 'season_high') then
      if gid is not null or pick not in ('yes', 'no')
         or line is distinct from (select max(greatest(score_a, score_b)) from games where status = 'final') then
        return jsonb_build_object('error', 'A record line doesn''t match the season high.');
      end if;
    elsif m in ('nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'cut_on_points', 'eight_wins_out', 'top_seed_title',
                'low_seed_title', 'no_bye_final') then
      if gid is not null or line is not null or pick not in ('yes', 'no') then
        return jsonb_build_object('error', 'A yes-or-no line is malformed.');
      end if;
    else
      return jsonb_build_object('error', 'Unknown market.');
    end if;
  end loop;

  insert into book_boards (week, game_ids, stamp, lines)
  values (p_week, ids, book_stamp(), p_lines)
  returning id into new_id;
  return jsonb_build_object('ok', true, 'boardId', new_id);
end;
$$;

create or replace function public.book_new_session(p_team text) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  token text := encode(gen_random_bytes(24), 'hex');
begin
  insert into book_sessions (token_hash, team_id) values (encode(digest(token, 'sha256'), 'hex'), p_team);
  update book_accounts set last_login_at = now(), last_seen_at = now(), logins = logins + 1 where team_id = p_team;
  return jsonb_build_object('ok', true, 'token', token);
end;
$$;

-- Prices as they stand now: the posted price, moved toward where the money is.
-- A two-sided market (a game line, or a yes/no or over/under pair) moves both
-- sides by how lopsided the handle is. Every other line gets shorter as money
-- comes in on it. The limits live in the book settings under "move".
-- Prices as they stand now. Betting moves the lines only until the first game of the week
-- starts. From then on the model leads, so a game under way keeps its posted number and price.
-- Money on one side moves that side's number first, in half points, then its price. Computed on every read, so it is current to the
-- last bet. A bet keeps the number and price it was placed at. Tunable under
-- league_info 'book' -> 'move'; a cap of 0 turns that part off.
create or replace function public.book_live_lines(p_lines jsonb, p_week int) returns jsonb
language sql stable set search_path = public, extensions as $$
  with cfg as materialized (
    select
      case when exists (select 1 from games where week = p_week and status <> 'upcoming') then 0
           else coalesce((select (value -> 'move' ->> 'capTwoWay')::numeric from league_info where key = 'book'), 0.06) end as cap2,
      coalesce((select (value -> 'move' ->> 'fullTwoWay')::numeric from league_info where key = 'book'), 500) as full2,
      case when exists (select 1 from games where week = p_week and status <> 'upcoming') then 0
           else coalesce((select (value -> 'move' ->> 'capOneWay')::numeric from league_info where key = 'book'), 0.05) end as cap1,
      coalesce((select (value -> 'move' ->> 'fullOneWay')::numeric from league_info where key = 'book'), 250) as full1,
      case when exists (select 1 from games where week = p_week and status <> 'upcoming') then 0
           else coalesce((select (value -> 'move' ->> 'capPoints')::numeric from league_info where key = 'book'), 3) end as cappts,
      coalesce((select (value -> 'move' ->> 'pointValue')::numeric from league_info where key = 'book'), 0.012) as pv
  ),
  l as (
    select e, o, e ->> 'market' as m, e ->> 'gameId' as g, e ->> 'pick' as pk,
      (e ->> 'line')::numeric as ln, (e ->> 'price')::numeric as price
    from jsonb_array_elements(p_lines) with ordinality t(e, o)
  ),
  -- Open money only. A weekly market starts over each week and a future keeps
  -- its handle until it settles.
  h as (
    select l.o, coalesce(sum(b.stake), 0) as stake
    from l left join book_bets b
      on not b.voided and b.legs is null and b.market = l.m
      and b.game_id is not distinct from l.g and b.pick = l.pk
      and (l.m in ('spread', 'total') or b.line is not distinct from l.ln)
      and (b.week = p_week or b.market not in ('moneyline', 'spread', 'total', 'top_scorer', 'low_scorer',
                                               'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high',
                                               'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points',
                                               'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser'))
      and public.book_result(b) = 'open'
    group by l.o
  ),
  j as (
    select l.*, h.stake,
      count(*) over (partition by l.m, l.g) as n,
      sum(h.stake) over (partition by l.m, l.g) as total,
      case when l.price < 0 then -l.price / (-l.price + 100) else 100 / (l.price + 100) end as ip
    from l join h using (o)
  ),
  mv as (
    select j.*, cfg.cappts, cfg.pv,
      case
        when n = 2 and (m in ('moneyline', 'spread', 'total') or pk in ('yes', 'no', 'over', 'under'))
          then cfg.cap2 * (stake - (total - stake)) / greatest(total, cfg.full2)
        else cfg.cap1 * least(1, stake / cfg.full1)
      end as move
    from j cross join cfg
  ),
  pts as (
    select mv.*,
      sign(move) as s,
      case when m in ('spread', 'total') and n = 2 and ln is not null
        then least(cappts, floor(abs(move) / (pv * 0.5)) * 0.5) else 0 end as d
    from mv
  ),
  np as (
    select pts.*,
      move - sign(move) * d * pv as rest,
      case when m = 'total' and pk = 'under' then ln - s * d
           when m = 'total' then ln + s * d
           when m = 'spread' then ln - s * d
           else ln end as newline
    from pts
  ),
  nip as (
    select np.*,
      case when rest >= 0 then least(ip + rest, greatest(ip, 0.95))
           else greatest(ip + rest, least(ip, 0.0385)) end as q
    from np
  ),
  pr as (
    select nip.*,
      case when abs(rest) < 0.005 then price
           when q >= 0.5 then -greatest(100, round(100 * q / (1 - q) / 5) * 5)
           else least(10000, greatest(100, round(100 * (1 - q) / q / 5) * 5)) end as newprice
    from nip
  )
  select coalesce(jsonb_agg(
    case when newprice <> price or newline is distinct from ln
      then (case when newline is distinct from ln
                 then jsonb_set(jsonb_set(e, '{line}', to_jsonb(newline)), '{openLine}', to_jsonb(ln))
                 else e end)
           || (case when newprice <> price
                    then jsonb_build_object('price', newprice::int, 'open', price::int)
                    else '{}'::jsonb end)
      else e end
    order by o), '[]'::jsonb)
  from pr;
$$;

-- What the book will pay today to buy a bet back, or why it won't. p_lines are the
-- live lines of the latest board (null when betting is closed) and p_settings is
-- league_info 'book'. The worth of a bet is its stake times how much likelier it
-- is now than when it was taken: each leg's chance at today's price over its chance
-- at the price it was taken at, with a spread or total moved by its number at the
-- same value as the price movement. The margin comes off that, never under 20%, and
-- the offer can never top what a win would pay less the margin. Season-long bets
-- (futures and specials) only get one when the commissioner has listed that line.
-- The standard normal curve's cumulative chance (Abramowitz and Stegun 7.1.26, error under 1.5e-7).
create or replace function public.book_norm_cdf(x numeric) returns numeric
language sql immutable as $$
  with t as (select 1.0 / (1.0 + 0.3275911 * abs(x) / sqrt(2.0)) as t)
  select case when x >= 0 then 0.5 * (1.0 + e) else 0.5 * (1.0 - e) end
  from (
    select 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
                 * exp(-(x * x) / 2.0) as e
    from t
  ) q;
$$;

create or replace function public.book_cashout_offer(b public.book_bets, p_lines jsonb, p_settings jsonb, p_week int)
returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  cfg jsonb := coalesce(p_settings -> 'cashout', '{}'::jsonb);
  -- 20% before the week's first kickoff, 25% once any game of the week has started.
  margin numeric := case
    when exists (select 1 from games where week = p_week and status <> 'upcoming')
      then greatest(coalesce((cfg ->> 'liveMargin')::numeric, 0.25), 0.20)
    else greatest(coalesce((cfg ->> 'margin')::numeric, 0.20), 0.20) end;
  pv numeric := coalesce((p_settings -> 'move' ->> 'pointValue')::numeric, 0.012);
  wait numeric := coalesce((cfg ->> 'minAgeMinutes')::numeric, 5);
  weekly constant text[] := array['moneyline', 'spread', 'total', 'top_scorer', 'low_scorer', 'best_score',
                                  'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'team_total', 'alt_spread',
                                  'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h',
                                  'best_loser'];
  positions jsonb;
  pos jsonb;
  cur jsonb;
  k text;
  mk text;
  ratio numeric := 1;
  ip_then numeric;
  ip_now numeric;
  pts numeric;
  value numeric;
  offer numeric;
  ceiling numeric;
  bid bigint;
  gm record;
  fair_now numeric;
  p_model numeric := 1;
  model_ok boolean := true;
  seasonal boolean := false;
begin
  if coalesce((cfg ->> 'enabled')::boolean, true) is not true then
    return jsonb_build_object('reason', 'Cash out is off right now.');
  end if;
  if b.voided or b.cashed_out is not null or book_result(b) <> 'open' then
    return null;
  end if;
  if b.boosted then
    return jsonb_build_object('reason', 'A boosted bet can''t be sold back.');
  end if;
  -- p_lines is only given while a board is open, so a bet taken on an earlier board can still be sold back.
  if p_lines is null then
    return jsonb_build_object('reason', 'Betting is closed, so there is no price to sell at.');
  end if;
  if now() < b.placed_at + make_interval(secs => wait * 60) then
    return jsonb_build_object('reason', format('Cash out opens %s minutes after a bet.', wait::text));
  end if;

  -- The latest board's model note, when it has one: a bet is worth its payout times the model's chance.
  select max(id) into bid from book_boards where week = p_week;
  positions := case when b.legs is not null then b.legs
    else jsonb_build_array(jsonb_build_object('market', b.market, 'gameId', b.game_id, 'pick', b.pick,
                                              'line', b.line, 'price', b.price)) end;
  for pos in select * from jsonb_array_elements(positions) loop
    mk := pos ->> 'market';
    k := concat(mk, ':', coalesce(pos ->> 'gameId', ''), ':', pos ->> 'pick');
    if mk <> all (weekly) then
      -- Season-long: all of them when the commissioner has the switch on, otherwise only the lines listed.
      if not (coalesce((cfg ->> 'futuresAll')::boolean, false) or coalesce((cfg -> 'futures') @> to_jsonb(k), false)) then
        return jsonb_build_object('reason', 'Season-long bets can''t be cashed out.');
      end if;
      seasonal := true;
    elsif b.week is distinct from p_week then
      return jsonb_build_object('reason', 'That week is over.');
    end if;
    if mk in ('moneyline', 'spread', 'total', 'team_total', 'alt_spread', 'alt_total', 'margin') and
       book_game_result(pos ->> 'gameId', mk, pos ->> 'pick', (pos ->> 'line')::numeric) <> 'open' then
      return jsonb_build_object('reason', 'A game in this bet is already decided.');
    end if;
    select e into cur from jsonb_array_elements(p_lines) e where e ->> 'key' = k;
    if cur is null then
      return jsonb_build_object('reason', 'That line is off the board.');
    end if;
    pts := 0;
    if mk in ('spread', 'total', 'best_score') then
      if (pos ->> 'line') is null or (cur ->> 'line') is null then
        return jsonb_build_object('reason', 'That line is off the board.');
      end if;
      -- Points the number we hold is better than today's, in the bettor's favour.
      pts := case when mk = 'spread' or split_part(pos ->> 'pick', '|', 1) = 'under' then (pos ->> 'line')::numeric - (cur ->> 'line')::numeric
                  else (cur ->> 'line')::numeric - (pos ->> 'line')::numeric end;
    elsif (pos ->> 'line')::numeric is distinct from (cur ->> 'line')::numeric then
      return jsonb_build_object('reason', 'That line has changed.');
    end if;
    ip_then := case when (pos ->> 'price')::numeric < 0 then -(pos ->> 'price')::numeric / (100 - (pos ->> 'price')::numeric)
                    else 100 / ((pos ->> 'price')::numeric + 100) end;
    ip_now := case when (cur ->> 'price')::numeric < 0 then -(cur ->> 'price')::numeric / (100 - (cur ->> 'price')::numeric)
                   else 100 / ((cur ->> 'price')::numeric + 100) end;
    ip_now := least(0.99, greatest(0.01, ip_now + pts * pv));
    ratio := ratio * ip_now / ip_then;

    fair_now := null;
    if bid is not null then
      if mk in ('spread', 'total') then
        select m.margin, m.total, m.sd, g.team_a into gm
        from book_board_games m join games g on g.id = m.game_id
        where m.board_id = bid and m.game_id = pos ->> 'gameId';
        if found and gm.sd > 0 and (pos ->> 'line') is not null then
          fair_now := case
            when mk = 'spread' then
              public.book_norm_cdf((case when pos ->> 'pick' = gm.team_a then gm.margin else -gm.margin end
                                    + (pos ->> 'line')::numeric) / gm.sd)
            when split_part(pos ->> 'pick', '|', 1) = 'over' then public.book_norm_cdf((gm.total - (pos ->> 'line')::numeric) / gm.sd)
            else 1 - public.book_norm_cdf((gm.total - (pos ->> 'line')::numeric) / gm.sd) end;
        end if;
      else
        select m.fair into fair_now from book_board_model m
        where m.board_id = bid and m.key = k and m.line is not distinct from (pos ->> 'line')::numeric;
      end if;
    end if;
    if fair_now is null then
      model_ok := false;
    else
      p_model := p_model * least(0.999, greatest(0.001, fair_now));
    end if;
  end loop;

  -- A season-long bet is only bought back at the model's number, never the rougher fallback.
  if seasonal and not model_ok then
    return jsonb_build_object('reason', 'There is no price on this one right now.');
  end if;

  -- Worth what a win pays times the model's chance of it. A bet on a board with no model note falls back
  -- to its stake times how much likelier it is now than when it was taken.
  value := case when model_ok then round(book_return(b.stake, b.price) * p_model, 2) else round(b.stake * ratio, 2) end;
  ceiling := floor(book_return(b.stake, b.price) * (1 - margin) * 100) / 100;
  offer := least(floor(value * (1 - margin) * 100) / 100, ceiling);
  if offer < 1 then
    return jsonb_build_object('reason', 'The offer would be under $1.');
  end if;
  return jsonb_build_object('offer', offer, 'value', value, 'margin', margin);
end;
$$;

-- Which bets share one pool of money. Within a pool exactly one outcome pays, so
-- a pick that wins costs the book what it pays less everything staked in the pool.
-- Playoffs, bye and title-game bets can all pay at once, so each team stands alone.
create or replace function public.book_risk_group(m text, g text, pk text, ln numeric) returns text
language sql immutable as $$
  select case
    when m in ('moneyline', 'spread', 'total', 'margin') then m || ':' || coalesce(g, '')
    -- Each alternate number stands alone. Over and under on one team's total share a pool.
    when m in ('alt_spread', 'alt_total') then m || ':' || coalesce(g, '') || ':' || pk
    when m = 'team_total' then m || ':' || coalesce(g, '') || ':' || split_part(pk, '|', 1)
    -- A weekly over/under: each number is its own pool, over and under together.
    when m in ('best_score', 'week_points', 'lowest_score') then m || ':' || coalesce(ln::text, '')
    when m in ('playoffs', 'bye', 'final') then m || ':' || pk
    -- Either order of two teams is one pool, and everything on one team's standing is one.
    when m = 'h2h' then m || ':' || least(split_part(pk, '|', 1), split_part(pk, '|', 2))
                         || '|' || greatest(split_part(pk, '|', 1), split_part(pk, '|', 2))
    when m in ('season_wins', 'season_rank', 'season_finish') then m || ':' || split_part(pk, '|', 1)
    when m = 'season_high' then m || ':' || coalesce(ln::text, '')
    else m end;
$$;

-- The board as it should be bet on right now, before any boost: today's prices from book_live_lines,
-- then the risk rules, so a line the book is getting hurt on is shortened, capped
-- and, when it gets too much, taken down without anyone having to be watching.
--   room       the most more that can be bet on a line before its worst case passes the
--              limit (only shown when it is under the usual limit)
--   shortened  once a line's worst case passes a share of the limit, its price shortens
--              on its own, up to a set amount at the limit
--   suspended  off the board: at the limit; heavy one-way money inside a few minutes
--              (it comes back by itself); or held by the commissioner
-- Tunable under league_info 'book' -> 'risk'; enabled false turns it all off.
create or replace function public.book_risk_lines(p_lines jsonb, p_week int) returns jsonb
language plpgsql stable set search_path = public, extensions as $$
declare
  live jsonb := book_live_lines(p_lines, p_week);
  settings jsonb;
  rk jsonb;
begin
  select value into settings from league_info where key = 'book';
  rk := coalesce(settings -> 'risk', '{}'::jsonb);
  if coalesce((rk ->> 'enabled')::boolean, true) is not true then
    return live;
  end if;
  return (
    with cfg as (
      select
        coalesce((rk ->> 'maxLiability')::numeric, 5000) as cap_core,
        coalesce((rk ->> 'maxPropLiability')::numeric, 2500) as cap_prop,
        coalesce((rk ->> 'shortenFrom')::numeric, 0.5) as sfrom,
        coalesce((rk ->> 'maxShorten')::numeric, 0.10) as smax,
        coalesce((rk ->> 'dangerAt')::numeric, 0.9) as danger,
        coalesce((rk ->> 'velocityStake')::numeric, 300) as vel,
        make_interval(mins => coalesce((rk ->> 'velocityMinutes')::int, 10)) as win,
        coalesce((settings ->> 'maxStake')::numeric, 250) as stake_core,
        coalesce((settings ->> 'maxPropStake')::numeric, 250) as stake_prop,
        coalesce((settings ->> 'maxFutureStake')::numeric, 250) as stake_fut
    ),
    ob as (
      select b.market as m, b.pick as pk, b.stake, book_return(b.stake, b.price) as ret, b.placed_at,
             book_risk_group(b.market, b.game_id, b.pick, b.line) as gk
      from book_bets b
      where not b.voided and b.legs is null and b.cashed_out is null
        and (b.week = p_week or b.market not in ('moneyline', 'spread', 'total', 'top_scorer', 'low_scorer',
                                                 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high',
                                                 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points',
                                                 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser'))
        and book_result(b) = 'open'
    ),
    gh as (
      select gk, sum(stake) as h from ob group by gk
    ),
    pp as (
      select ob.gk, ob.pk, sum(stake) as s, sum(ret) as r,
             sum(stake) filter (where placed_at > now() - (select win from cfg)) as ws
      from ob group by ob.gk, ob.pk
    ),
    -- Money in the last few minutes on one pick, less the money on the rest of its pool.
    hot as (
      select pp.gk, max(coalesce(pp.ws, 0) - (coalesce((select sum(x.ws) from pp x where x.gk = pp.gk), 0) - coalesce(pp.ws, 0))) as net
      from pp group by pp.gk
    ),
    l as (
      select e, o, e ->> 'key' as k, e ->> 'market' as m, e ->> 'pick' as pk,
             (e ->> 'price')::numeric as price,
             book_risk_group(e ->> 'market', e ->> 'gameId', e ->> 'pick', (e ->> 'line')::numeric) as gk
      from jsonb_array_elements(live) with ordinality t(e, o)
    ),
    x as (
      select l.*, cfg.*,
        (l.m in ('moneyline', 'spread', 'total', 'champion')) as core,
        coalesce(pp.r, 0) - case when l.m in ('playoffs', 'bye', 'final') then coalesce(pp.s, 0) else coalesce(gh.h, 0) end as liab,
        book_decimal(l.price::int) as dec,
        coalesce(hot.net, 0) as hot_net
      from l cross join cfg
      left join pp on pp.gk = l.gk and pp.pk = l.pk
      left join gh on gh.gk = l.gk
      left join hot on hot.gk = l.gk
    ),
    y as (
      select x.*,
        case when core then cap_core else cap_prop end as cap,
        case when m in ('moneyline', 'spread', 'total') then stake_core
             when m in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser') then stake_prop
             else stake_fut end as stake_cap
      from x
    ),
    z as (
      select y.*,
        greatest(0, floor((cap - liab) / greatest(dec - 1, 0.01))) as room,
        smax * greatest(0, least(1, (liab / cap - sfrom) / (1 - sfrom))) as extra,
        case when price < 0 then -price / (100 - price) else 100 / (price + 100) end as ip,
        -- Held by line, by game (everything in that game), or 'week' (the weekly props).
        (coalesce((rk -> 'hold') @> to_jsonb(k), false)
         or coalesce((rk -> 'holdGames') @> to_jsonb(e ->> 'gameId'), false)
         or (coalesce((rk -> 'holdGames') @> '"week"'::jsonb, false) and (e ->> 'gameId') is null
             and m in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150',
                       'week_high', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser'))) as held,
        coalesce((rk -> 'release') @> to_jsonb(k), false) as released
      from y
    ),
    w as (
      select z.*,
        case when extra >= 0.005 then least(ip + extra, 0.95) end as q
      from z
    ),
    v as (
      select w.*,
        case when q is null then price
             when q >= 0.5 then -greatest(100, round(100 * q / (1 - q) / 5) * 5)
             else least(10000, greatest(100, round(100 * (1 - q) / q / 5) * 5)) end as newprice,
        case
          when held then 'The commissioner has this one down.'
          when floor((cap - liab) / greatest(dec - 1, 0.01)) < 1 then 'This line is full. It comes back if bets come off.'
          when not released and liab / cap >= danger then 'Too much action on this line. It is down for now.'
          when not released and hot_net >= vel then 'Heavy one-sided action. Down for a few minutes.'
        end as why
      from w
    )
    select coalesce(jsonb_agg(
      e
      || case when newprice <> price and q is not null and newprice::int <> price::int
              then jsonb_build_object('price', newprice::int, 'open', coalesce((e ->> 'open')::int, price::int))
              else '{}'::jsonb end
      || case when room < stake_cap then jsonb_build_object('room', room) else '{}'::jsonb end
      || case when why is not null then jsonb_build_object('suspended', true, 'why', why) else '{}'::jsonb end
      order by o), '[]'::jsonb)
    from v);
end;
$$;

-- A price made better by a boost: the profit is a share bigger. Even money at the
-- shortest, rounded to a tidy number.
create or replace function public.book_boost_price(price int, pct numeric) returns int
language plpgsql immutable as $$
declare
  profit numeric := (public.book_decimal(price) - 1) * (1 + pct / 100);
  result int;
begin
  result := case when profit >= 1 then (round(profit * 100 / 5) * 5)::int else -(round(100 / profit / 5) * 5)::int end;
  return case when result between -100 and 100 then 100 else least(result, 2500) end;
end;
$$;

-- The board as bettors see it: the risk-checked prices, and on each line a boost can be
-- used on, the price it would pay. The boost is a token: one bet a week, up to a small
-- stake, at a better price. The commissioner turns it on, in league_info 'book' ->
-- 'boost' {enabled, pct, maxStake}. Long shots (past +1000), suspended lines and
-- season-long markets don't get one.
create or replace function public.book_priced_lines(p_lines jsonb, p_week int) returns jsonb
language sql stable set search_path = public, extensions as $$
  with cfg as (
    select coalesce((value -> 'boost' ->> 'enabled')::boolean, false) as on_,
           coalesce((value -> 'boost' ->> 'pct')::numeric, 25) as pct,
           least(100, coalesce((value -> 'boost' ->> 'maxStake')::numeric, 25)) as max_stake
    from (select 1) d left join league_info on key = 'book'
  )
  select coalesce(jsonb_agg(
    case when cfg.on_ and (e ->> 'suspended') is null and (e ->> 'price')::int <= 1000
           and (e ->> 'market') in ('moneyline', 'spread', 'total', 'team_total', 'alt_spread', 'alt_total', 'margin',
             'top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150',
             'week_high', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser')
      then e || jsonb_build_object(
        'boostPrice', public.book_boost_price((e ->> 'price')::int, cfg.pct),
        'boostPct', cfg.pct, 'boostMax', cfg.max_stake)
      else e end order by o), '[]'::jsonb)
  from jsonb_array_elements(public.book_risk_lines(p_lines, p_week)) with ordinality t (e, o)
  cross join cfg;
$$;

-- Every change to a price or number, so there is a record of how they moved.
create table if not exists public.book_odds_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  board_id bigint not null references public.book_boards (id),
  week int not null,
  key text not null,
  market text not null,
  game_id text,
  pick text not null,
  line numeric(6, 2),
  price int not null,
  decimal_price numeric(9, 4) generated always as (public.book_decimal(price)) stored,
  posted_line numeric(6, 2),
  posted_price int not null,
  posted_decimal numeric(9, 4) generated always as (public.book_decimal(posted_price)) stored,
  reason text not null
);
create index if not exists book_odds_log_board_idx on public.book_odds_log (board_id, key, id);
alter table public.book_odds_log enable row level security;
revoke all on public.book_odds_log from anon, authenticated;

create or replace function public.book_log_odds(p_board bigint, p_reason text) returns void
language plpgsql set search_path = public, extensions as $$
begin
  insert into book_odds_log (board_id, week, key, market, game_id, pick, line, price, posted_line, posted_price, reason)
  select b.id, b.week, e ->> 'key', e ->> 'market', e ->> 'gameId', e ->> 'pick',
         (e ->> 'line')::numeric, (e ->> 'price')::int,
         coalesce((e ->> 'openLine')::numeric, (e ->> 'line')::numeric),
         coalesce((e ->> 'open')::int, (e ->> 'price')::int), p_reason
  from book_boards b, jsonb_array_elements(book_priced_lines(b.lines, b.week)) e
  where b.id = p_board
    and not exists (
      select 1 from book_odds_log x
      where x.id = (select max(y.id) from book_odds_log y where y.board_id = b.id and y.key = e ->> 'key')
        and x.price = (e ->> 'price')::int and x.line is not distinct from (e ->> 'line')::numeric);
end;
$$;

create or replace function public.book_log_board() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  perform book_log_odds(new.id, 'posted');
  return new;
end;
$$;

create or replace function public.book_log_bet() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  perform book_log_odds(new.board_id, case when tg_op = 'INSERT' and new.market = 'parlay' then 'parlay'
                                           when tg_op = 'INSERT' then 'bet'
                                           when new.cashed_out is not null then 'cashout' else 'void' end);
  return new;
end;
$$;

-- One row per bet, for analysis. Parlays also have a row per leg below. Read it
-- from the Supabase dashboard or download it from the commissioner menu.
create or replace view public.book_bet_fact with (security_invoker = true) as
select
  (l.bet).id as bet_id,
  (l.bet).placed_at,
  (l.bet).closes_at,
  (l.bet).week,
  (l.bet).board_id,
  (l.bet).team_id,
  t.manager,
  t.name as team_name,
  (l.bet).market,
  (l.bet).market = 'parlay' as is_parlay,
  jsonb_array_length((l.bet).legs) as legs,
  (l.bet).game_id,
  case when ga.id is not null then ta.name || ' vs ' || tb.name end as matchup,
  (l.bet).pick,
  (l.bet).line,
  (l.bet).price,
  (l.bet).decimal_price,
  round(1 / (l.bet).decimal_price, 4) as implied_chance,
  pl.posted_price,
  pl.posted_line,
  (l.bet).stake,
  round((l.bet).stake * ((l.bet).decimal_price - 1), 2) as to_win,
  round((l.bet).stake * (l.bet).decimal_price, 2) as returns,
  l.result,
  case when l.result <> 'open' then l.paid end as paid,
  case when l.result <> 'open' then l.paid - public.book_cost(l.bet) end as net,
  (l.bet).voided,
  (l.bet).cashed_out,
  (l.bet).cashed_at,
  (l.bet).cashout_value,
  (l.bet).cashout_margin,
  (l.bet).free
from book_ledger() l
join teams t on t.id = (l.bet).team_id
left join games ga on ga.id = (l.bet).game_id
left join teams ta on ta.id = ga.team_a
left join teams tb on tb.id = ga.team_b
left join book_boards bd on bd.id = (l.bet).board_id
left join lateral (
  select (e ->> 'price')::int as posted_price, (e ->> 'line')::numeric as posted_line
  from jsonb_array_elements(bd.lines) e
  where e ->> 'key' = concat((l.bet).market, ':', coalesce((l.bet).game_id, ''), ':', (l.bet).pick)
  limit 1
) pl on true;

create or replace view public.book_leg_fact with (security_invoker = true) as
select
  b.id as bet_id,
  g.n as leg_no,
  b.team_id,
  e ->> 'gameId' as game_id,
  e ->> 'market' as market,
  e ->> 'pick' as pick,
  (e ->> 'line')::numeric as line,
  (e ->> 'price')::int as price,
  public.book_decimal((e ->> 'price')::int) as decimal_price,
  public.book_game_result(e ->> 'gameId', e ->> 'market', e ->> 'pick', (e ->> 'line')::numeric) as result
from book_bets b
cross join lateral jsonb_array_elements(b.legs) with ordinality g(e, n)
where b.legs is not null;

revoke all on public.book_bet_fact, public.book_leg_fact from anon, authenticated;
grant select on public.book_bet_fact, public.book_leg_fact to service_role;

drop trigger if exists book_log_board on public.book_boards;
create trigger book_log_board after insert on public.book_boards
  for each row execute function public.book_log_board();
drop trigger if exists book_log_bet on public.book_bets;
create trigger book_log_bet after insert or update of voided, cashed_out on public.book_bets
  for each row execute function public.book_log_bet();


-- The one door in. Returns {"error": "..."} instead of raising, so that a failed
-- PIN attempt is still counted.
create or replace function public.book_api(action text, payload jsonb) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  settings jsonb;
  commissioner text;
  me text;
  account book_accounts;
  board book_boards;
  cutoff timestamptz;
  team text := payload ->> 'teamId';
  pin text := payload ->> 'pin';
  token text := payload ->> 'token';
  is_open boolean := false;
  priced jsonb;
  offer jsonb;
  m text;
  chosen text;
  gid text;
  g games;
  opponent text;
  my_seed int;
  stake numeric;
  cap int;
  perbet int;
  boosting boolean;
  already int;
  available numeric;
  leg jsonb;
  taken jsonb := '[]';
  used text[] := '{}';
  prices int[] := '{}';
  total_price int;
  live jsonb;
  quote jsonb;
  target book_bets;
begin
  -- Visit counts, the roster store, Commissioner data, score entry and Close week live in book_ext.
  if action in ('visit', 'usage', 'commish', 'roster_get', 'roster_save', 'scoreset', 'closeweek') then
    return book_ext(action, payload);
  end if;
  select value into settings from league_info where key = 'book';
  commissioner := settings ->> 'commissioner';
  if token is not null then
    select s.team_id into me from book_sessions s where s.token_hash = encode(digest(token, 'sha256'), 'hex');
  end if;

  if me is not null and action = 'state' then
    update book_accounts set last_seen_at = now()
    where team_id = me and (last_seen_at is null or last_seen_at < now() - interval '1 minute');
  end if;
  if action = 'state' then
    select * into board from book_boards order by id desc limit 1;
    if board.id is not null then
      select closes_at into cutoff from book_weeks where week = board.week;
      is_open := now() < cutoff and board.stamp = book_stamp();
    end if;
    -- Price the board once; the live prices and the board shown to everyone are the same lines.
    if board.id is not null then priced := book_priced_lines(board.lines, board.week); end if;
    if is_open then live := priced; end if;
    -- Settle every bet once; the leaderboard, revealed bets and my bets all read this one ledger.
    return (with ledger as materialized (select * from book_ledger())
      select jsonb_build_object(
      'settings', settings,
      'now', now(),
      'nextWeek', book_next_week(),
      'nextClosesAt', (select closes_at from book_weeks where week = book_next_week()),
      'board', case when board.id is null then null else jsonb_build_object(
        'id', board.id, 'week', board.week, 'lines', priced, 'postedAt', board.posted_at,
        'closesAt', cutoff, 'open', is_open, 'stale', board.stamp <> book_stamp()) end,
      'claimed', (select coalesce(jsonb_agg(team_id order by team_id), '[]') from book_accounts),
      'leaderboard', (
        select jsonb_agg(jsonb_build_object(
          'teamId', t.id,
          'total', x.total, 'open', x.open, 'won', x.won, 'lost', x.lost, 'cashed', x.cashed, 'placed', x.placed) order by x.total desc, t.id)
        from teams t cross join lateral (
          select (settings ->> 'bankroll')::numeric
                   + coalesce(sum(l.paid - public.book_cost(l.bet)) filter (where l.result <> 'open'), 0) as total,
                 count(*) filter (where l.result = 'open') as open,
                 count(*) filter (where l.result = 'won') as won,
                 count(*) filter (where l.result = 'lost') as lost,
                 count(*) filter (where l.result = 'cashed') as cashed,
        count(*) filter (where not (l.bet).voided) as placed
          from ledger l where (l.bet).team_id = t.id
        ) x),
      'revealed', (
        select coalesce(jsonb_agg(book_bet_json(l.bet, l.result, l.paid) order by (l.bet).id desc), '[]')
        from ledger l where (l.bet).closes_at <= now()),
      'me', case when me is null then null else jsonb_build_object(
        'teamId', me,
        'commissioner', me = commissioner,
        'available', (settings ->> 'bankroll')::numeric
          + (select coalesce(sum(l.paid - public.book_cost(l.bet)), 0) from ledger l where (l.bet).team_id = me),
        'bets', (select coalesce(jsonb_agg(book_bet_json(l.bet, l.result, l.paid)
                   || case when l.result = 'open'
                           then jsonb_build_object('cashout', book_cashout_offer(l.bet, live, settings, board.week))
                           else '{}'::jsonb end
                   order by (l.bet).id desc), '[]')
                 from ledger l where (l.bet).team_id = me)) end));
  end if;

  -- The bracket challenge has its own functions (supabase/challenge.sql) and can be read without signing in.
  if action in ('challenge', 'challengesave') then
    return challenge_api(action, payload);
  end if;

  if action in ('claim', 'login') then
    if pin is null or pin !~ '^[0-9]{4}$' then
      return jsonb_build_object('error', 'Enter a 4-digit PIN.');
    end if;
    if not exists (select 1 from teams where id = team) then
      return jsonb_build_object('error', 'Choose your name.');
    end if;
  end if;

  if action = 'claim' then
    if pin ~ '^(\d)\1{3}$' or pin in ('1234', '4321') then
      return jsonb_build_object('error', 'That PIN is too easy to guess. Pick another.');
    end if;
    insert into book_accounts (team_id, pin_hash) values (team, crypt(pin, gen_salt('bf', 8)))
    on conflict (team_id) do nothing;
    if not found then
      return jsonb_build_object('error', 'That name already has a PIN. Sign in, or ask the commissioner to reset it.');
    end if;
    return book_new_session(team);
  end if;

  if action = 'login' then
    select * into account from book_accounts where team_id = team for update;
    if not found then
      return jsonb_build_object('error', 'No PIN yet for that name.');
    end if;
    if account.locked_until > now() then
      return jsonb_build_object('error', format('Too many wrong PINs. Try again in %s minutes.',
        ceil(extract(epoch from account.locked_until - now()) / 60)));
    end if;
    if crypt(pin, account.pin_hash) <> account.pin_hash then
      update book_accounts set
        failed = case when failed >= 4 then 0 else failed + 1 end,
        locked_until = case when failed >= 4 then now() + interval '60 minutes' else null end
      where team_id = team;
      return jsonb_build_object('error', case when account.failed >= 4
        then 'Too many wrong PINs. This name is locked for 60 minutes.'
        else format('Wrong PIN. %s tries left.', 4 - account.failed) end);
    end if;
    update book_accounts set failed = 0, locked_until = null where team_id = team;
    return book_new_session(team);
  end if;

  if action = 'logout' then
    delete from book_sessions s where s.token_hash = encode(digest(coalesce(token, ''), 'sha256'), 'hex');
    return jsonb_build_object('ok', true);
  end if;

  if me is null then
    return jsonb_build_object('error', 'Please sign in again.', 'signedOut', true);
  end if;

  if action = 'admin' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can see this.');
    end if;
    return jsonb_build_object('ok', true, 'people', (
      select jsonb_agg(jsonb_build_object(
        'teamId', t.id,
        'claimed', a.team_id is not null,
        'claimedAt', a.created_at,
        'lastLoginAt', a.last_login_at,
        'lastSeenAt', a.last_seen_at,
        'logins', coalesce(a.logins, 0),
        'devices', (select count(*) from book_sessions s where s.team_id = t.id),
        'locked', coalesce(a.locked_until > now(), false),
        'bets', (select count(*) from book_bets b where b.team_id = t.id and not b.voided),
        'open', (select count(*) from book_bets b where b.team_id = t.id and not b.voided and public.book_result(b) = 'open')
      ) order by t.id)
      from teams t left join book_accounts a on a.team_id = t.id));
  end if;
  -- What the book owes on open bets, by line, and who has the money on it.
  if action = 'exposure' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can see this.');
    end if;
    return jsonb_build_object('ok', true,
      'lines', coalesce((
        select jsonb_agg(jsonb_build_object(
          'week', q.week, 'market', q.market, 'gameId', q.game_id, 'line', q.line, 'pick', q.pick,
          'bets', q.bets, 'stake', q.stake, 'returns', q.returns, 'who', q.who)
          order by q.week, q.market, q.game_id, q.line, q.pick)
        from (
          select b.week, b.market, b.game_id, b.line, b.pick, count(*) as bets, sum(b.stake) as stake,
                 sum(public.book_return(b.stake, b.price)) as returns,
                 jsonb_agg(jsonb_build_object('teamId', b.team_id, 'stake', b.stake, 'price', b.price, 'decimal', b.decimal_price,
                                              'line', b.line, 'at', b.placed_at) order by b.placed_at) as who
          from book_bets b
          where not b.voided and b.legs is null and public.book_result(b) = 'open'
          group by b.week, b.market, b.game_id, b.line, b.pick
        ) q), '[]'::jsonb),
      'parlays', (
        select jsonb_build_object('bets', count(*), 'stake', coalesce(sum(b.stake), 0),
                                  'returns', coalesce(sum(public.book_return(b.stake, b.price)), 0),
                                  'who', coalesce(jsonb_agg(jsonb_build_object('teamId', b.team_id, 'stake', b.stake,
                                          'price', b.price, 'decimal', b.decimal_price, 'legs', jsonb_array_length(b.legs), 'legList', b.legs, 'at', b.placed_at)
                                          order by b.placed_at), '[]'::jsonb))
        from book_bets b
        where not b.voided and b.legs is not null and public.book_result(b) = 'open'));
  end if;

  -- Every bet as a flat row, for analysis and download.
  if action = 'betfact' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can see this.');
    end if;
    return jsonb_build_object('ok', true, 'bets', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.bet_id desc)
      from (select * from book_bet_fact order by bet_id desc limit 5000) f), '[]'::jsonb));
  end if;

  -- Every price and number the board has shown, newest first.
  if action = 'oddslog' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can see this.');
    end if;
    return jsonb_build_object('ok', true, 'log', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', x.id, 'at', x.at, 'week', x.week, 'key', x.key, 'market', x.market, 'gameId', x.game_id,
        'pick', x.pick, 'line', x.line, 'price', x.price, 'decimal', x.decimal_price, 'postedLine', x.posted_line,
        'postedPrice', x.posted_price, 'postedDecimal', x.posted_decimal, 'reason', x.reason) order by x.id desc)
      from (select * from book_odds_log where reason <> 'posted' order by id desc limit 300) x), '[]'::jsonb));
  end if;
  if action = 'post' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can post lines.');
    end if;
    return book_post_with_model((payload ->> 'week')::int, (payload ->> 'finals')::int,
                                (payload ->> 'points')::numeric, payload -> 'lines', payload -> 'model');
  end if;

  if action = 'reset' then
    if me <> commissioner then
      return jsonb_build_object('error', 'Only the commissioner can reset a PIN.');
    end if;
    if team = commissioner then
      return jsonb_build_object('error', 'The commissioner PIN can only be reset in the database.');
    end if;
    delete from book_accounts where team_id = team;
    return jsonb_build_object('ok', true);
  end if;

  -- Sell an open bet back at the offer shown. The offer is worked out again here,
  -- and the bet is refused if it is no longer the one the bettor saw.
  if action = 'cashout' then
    if me is null then
      return jsonb_build_object('error', 'Sign in with a team PIN to cash out.');
    end if;
    perform 1 from book_accounts where team_id = me for update;

    select * into board from book_boards order by id desc limit 1;
    if board.id is null then
      return jsonb_build_object('error', 'Betting is closed.');
    end if;
    select closes_at into cutoff from book_weeks where week = board.week;
    if now() >= cutoff or board.stamp <> book_stamp() then
      return jsonb_build_object('error', 'Betting is closed, so there is no price to sell at.');
    end if;
    select * into target from book_bets where id = (payload ->> 'betId')::bigint and team_id = me for update;
    if target.id is null then
      return jsonb_build_object('error', 'That isn''t one of your bets.');
    end if;
    quote := book_cashout_offer(target, book_priced_lines(board.lines, board.week), settings, board.week);
    if quote is null then
      return jsonb_build_object('error', 'That bet is already settled.');
    end if;
    if (quote ->> 'offer') is null then
      return jsonb_build_object('error', quote ->> 'reason');
    end if;
    if (quote ->> 'offer')::numeric is distinct from (payload ->> 'offer')::numeric then
      return jsonb_build_object('error', 'The cash out offer changed. Check the new amount.', 'offer', (quote ->> 'offer')::numeric);
    end if;
    update book_bets
      set cashed_out = (quote ->> 'offer')::numeric, cashed_at = now(),
          cashout_value = (quote ->> 'value')::numeric, cashout_margin = (quote ->> 'margin')::numeric
      where id = target.id and cashed_out is null and not voided;
    return jsonb_build_object('ok', true, 'paid', (quote ->> 'offer')::numeric);
  end if;

  -- The commissioner's switches: cash out on or off, and which season-long lines
  -- may be sold back. The margin itself can only be raised, in the database.
  if action = 'cashoutset' then
    if me is distinct from commissioner then
      return jsonb_build_object('error', 'Only the commissioner can change cash out.');
    end if;
    if (payload -> 'enabled') is not null and jsonb_typeof(payload -> 'enabled') <> 'boolean' then
      return jsonb_build_object('error', 'Cash out is on or off.');
    end if;
    if (payload -> 'futuresAll') is not null and jsonb_typeof(payload -> 'futuresAll') <> 'boolean' then
      return jsonb_build_object('error', 'Season-long sell-back is on or off.');
    end if;
    if (payload -> 'futures') is not null then
      if jsonb_typeof(payload -> 'futures') <> 'array' or jsonb_array_length(payload -> 'futures') > 200
         or exists (
           select 1 from jsonb_array_elements(payload -> 'futures') e
           where jsonb_typeof(e) <> 'string'
              or split_part(e #>> '{}', ':', 1) in ('moneyline', 'spread', 'total', 'top_scorer', 'low_scorer',
                   'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'parlay', 'team_total', 'alt_spread',
                   'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser', '')) then
        return jsonb_build_object('error', 'Only season-long lines can be listed.');
      end if;
    end if;
    update league_info
      set value = jsonb_set(value, '{cashout}',
        coalesce(value -> 'cashout', '{}'::jsonb)
        || jsonb_strip_nulls(jsonb_build_object('enabled', payload -> 'enabled', 'futures', payload -> 'futures', 'futuresAll', payload -> 'futuresAll')), true)
      where key = 'book';
    return jsonb_build_object('ok', true, 'cashout', (select value -> 'cashout' from league_info where key = 'book'));
  end if;

  -- The commissioner turns the weekly boost token on or off and sets it: a boost of 5% to
  -- 50% on the profit, on one bet a week of up to maxStake dollars.
  if action = 'boostset' then
    if me is distinct from commissioner then
      return jsonb_build_object('error', 'Only the commissioner can set the boost.');
    end if;
    if (payload ->> 'pct') is null or (payload ->> 'pct')::numeric not between 5 and 50 then
      return jsonb_build_object('error', 'A boost is from 5% to 50%.');
    end if;
    if (payload ->> 'maxStake') is null or (payload ->> 'maxStake')::numeric not between 1 and 100
       or (payload ->> 'maxStake')::numeric <> trunc((payload ->> 'maxStake')::numeric) then
      return jsonb_build_object('error', 'The boost stake is a whole amount from $1 to $100.');
    end if;
    update league_info
      set value = jsonb_set(value, '{boost}', jsonb_build_object(
        'enabled', coalesce((payload ->> 'enabled')::boolean, false),
        'pct', (payload ->> 'pct')::numeric, 'maxStake', (payload ->> 'maxStake')::numeric), true)
      where key = 'book';
    return jsonb_build_object('ok', true, 'boost', (select value -> 'boost' from league_info where key = 'book'));
  end if;

  -- The commissioner turns the free parlay on or off: one a week, a fixed stake the house pays,
  -- a win pays the profit only, and at least minLegs legs.
  if action = 'freeset' then
    if me is distinct from commissioner then
      return jsonb_build_object('error', 'Only the commissioner can set the free parlay.');
    end if;
    if (payload ->> 'stake') is null or (payload ->> 'stake')::numeric not between 1 and 250
       or (payload ->> 'stake')::numeric <> trunc((payload ->> 'stake')::numeric) then
      return jsonb_build_object('error', 'The free parlay is a whole amount from $1 to $250.');
    end if;
    if (payload ->> 'minLegs') is null or (payload ->> 'minLegs')::numeric not between 2 and 5
       or (payload ->> 'minLegs')::numeric <> trunc((payload ->> 'minLegs')::numeric) then
      return jsonb_build_object('error', 'A free parlay needs 2 to 5 legs.');
    end if;
    update league_info
      set value = jsonb_set(value, '{freeParlay}', jsonb_build_object(
        'enabled', coalesce((payload ->> 'enabled')::boolean, false),
        'stake', (payload ->> 'stake')::numeric, 'minLegs', (payload ->> 'minLegs')::numeric), true)
      where key = 'book';
    return jsonb_build_object('ok', true, 'freeParlay', (select value -> 'freeParlay' from league_info where key = 'book'));
  end if;

  -- The commissioner takes a line down, or keeps it up past the automatic rules.
  if action = 'riskset' then
    if me is distinct from commissioner then
      return jsonb_build_object('error', 'Only the commissioner can change the risk rules.');
    end if;
    if exists (
      select 1 from jsonb_each(payload - 'token' - 'action') kv
      where kv.key in ('hold', 'release', 'holdGames')
        and (jsonb_typeof(kv.value) <> 'array' or jsonb_array_length(kv.value) > 200
             or exists (select 1 from jsonb_array_elements(kv.value) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') > 120))
    ) or ((payload -> 'enabled') is not null and jsonb_typeof(payload -> 'enabled') <> 'boolean') then
      return jsonb_build_object('error', 'Send lists of line keys, and on or off.');
    end if;
    update league_info
      set value = jsonb_set(value, '{risk}',
        coalesce(value -> 'risk', '{}'::jsonb)
        || jsonb_strip_nulls(jsonb_build_object('hold', payload -> 'hold', 'holdGames', payload -> 'holdGames', 'release', payload -> 'release', 'enabled', payload -> 'enabled')), true)
      where key = 'book';
    return jsonb_build_object('ok', true, 'risk', (select value -> 'risk' from league_info where key = 'book'));
  end if;

  if action = 'parlay' then
    perform 1 from book_accounts where team_id = me for update;
    perform pg_advisory_xact_lock(hashtext('book_risk'));

    select * into board from book_boards order by id desc limit 1;
    if board.id is null or board.id is distinct from (payload ->> 'boardId')::bigint then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    select closes_at into cutoff from book_weeks where week = board.week;
    if now() >= cutoff or board.stamp <> book_stamp() then
      return jsonb_build_object('error', 'Betting is closed.');
    end if;
    if jsonb_typeof(payload -> 'legs') is distinct from 'array'
       or jsonb_array_length(payload -> 'legs') not between 2 and 5 then
      return jsonb_build_object('error', 'A parlay needs 2 to 5 legs.');
    end if;

    for leg in select * from jsonb_array_elements(payload -> 'legs') loop
      select e into offer from jsonb_array_elements(book_priced_lines(board.lines, board.week)) e where e ->> 'key' = leg ->> 'key';
      if offer is null or (offer ->> 'price')::numeric is distinct from (leg ->> 'price')::numeric
         or ((leg -> 'line') is not null and (leg ->> 'line')::numeric is distinct from (offer ->> 'line')::numeric)
       or ((leg -> 'line') is null and (offer -> 'openLine') is not null) then
        return jsonb_build_object('error', 'The lines have changed. Check the new price.');
      end if;
      m := offer ->> 'market';
      chosen := offer ->> 'pick';
      gid := offer ->> 'gameId';
      if (offer -> 'suspended') is not null then
        return jsonb_build_object('error', 'A leg of that parlay is down right now: ' || coalesce(offer ->> 'why', 'try another.'), 'suspended', true);
      end if;
      if m not in ('moneyline', 'spread', 'total') then
        return jsonb_build_object('error', 'Parlays can only use game lines.');
      end if;
      if gid = any (used) then
        return jsonb_build_object('error', 'Only one leg from each matchup.');
      end if;
      used := used || gid;
      select * into g from games where id = gid;
      if me in (g.team_a, g.team_b) and not (m = 'moneyline' and chosen = me) then
        return jsonb_build_object('error', 'In your own game you can only bet your team to win.');
      end if;
      prices := prices || (offer ->> 'price')::int;
      taken := taken || jsonb_build_array(jsonb_build_object(
        'key', offer ->> 'key', 'market', m, 'gameId', gid, 'pick', chosen,
        'line', offer -> 'line', 'price', (offer ->> 'price')::int));
    end loop;

    total_price := book_parlay_price(prices);
    if total_price is null then
      return jsonb_build_object('error', 'That parlay pays no more than its best leg. Bet that leg by itself.');
    end if;
    if total_price is distinct from (payload ->> 'price')::numeric then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;

    if coalesce((payload ->> 'free')::boolean, false) then
      -- The weekly free parlay: set by the commissioner, one a week, a fixed stake the house pays.
      if coalesce((settings -> 'freeParlay' ->> 'enabled')::boolean, false) is not true then
        return jsonb_build_object('error', 'There is no free parlay right now.');
      end if;
      if jsonb_array_length(payload -> 'legs') < coalesce((settings -> 'freeParlay' ->> 'minLegs')::int, 3) then
        return jsonb_build_object('error', format('A free parlay needs at least %s legs.', coalesce((settings -> 'freeParlay' ->> 'minLegs')::int, 3)));
      end if;
      if exists (select 1 from book_bets b where b.team_id = me and b.week = board.week and b.free and not b.voided) then
        return jsonb_build_object('error', 'You''ve used this week''s free parlay.');
      end if;
      stake := (settings -> 'freeParlay' ->> 'stake')::numeric;
    else
      stake := (payload ->> 'stake')::numeric;
      cap := (settings ->> 'maxParlayStake')::int;
      if stake is null or stake <> trunc(stake) or stake < 1 or stake > cap then
        return jsonb_build_object('error', format('Bet a whole amount from $1 to $%s.', cap));
      end if;
      -- One weekly limit covers every parlay, so it can't be split up. A free parlay isn't part of it.
      select coalesce(sum(public.book_cost(b)), 0) into already from book_bets b
      where b.team_id = me and not b.voided and b.market = 'parlay' and b.week = board.week;
      if already + stake > cap then
        return jsonb_build_object('error', format('Parlays are limited to $%s a week. You have $%s left.', cap, greatest(cap - already, 0)));
      end if;
    end if;
    -- Every parlay open could hit at once, so the book only carries so much of it.
    select coalesce(sum(public.book_return(b.stake, b.price) - b.stake), 0) into already from book_bets b
    where b.legs is not null and not b.voided and b.cashed_out is null and public.book_result(b) = 'open';
    if coalesce((settings -> 'risk' ->> 'enabled')::boolean, true)
       and already + (public.book_return(stake::int, total_price) - stake)
           > coalesce((settings -> 'risk' ->> 'maxParlayLiability')::numeric, 10000) then
      return jsonb_build_object('error', 'Parlays are full right now. Try a smaller one, or a single bet.', 'suspended', true);
    end if;
    select (settings ->> 'bankroll')::numeric + coalesce(sum(l.paid - public.book_cost(l.bet)), 0) into available
      from book_ledger() l where (l.bet).team_id = me;
    if stake > available and not coalesce((payload ->> 'free')::boolean, false) then
      return jsonb_build_object('error', 'You don''t have enough Wonk Bucks for that.');
    end if;

    insert into book_bets (team_id, board_id, week, market, game_id, pick, line, price, stake, legs, closes_at, free)
    values (me, board.id, board.week, 'parlay', null,
            (select string_agg(e ->> 'key', ',' order by e ->> 'key') from jsonb_array_elements(taken) e),
            null, total_price, stake::int, taken, cutoff, coalesce((payload ->> 'free')::boolean, false));
    return jsonb_build_object('ok', true);
  end if;

  if action = 'bet' then
    -- One bet at a time per person, so two quick taps can't overspend, and one at a
    -- time overall so the risk limits are checked against everyone else's bets.
    perform 1 from book_accounts where team_id = me for update;
    perform pg_advisory_xact_lock(hashtext('book_risk'));

    select * into board from book_boards order by id desc limit 1;
    if board.id is null or board.id is distinct from (payload ->> 'boardId')::bigint then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    select closes_at into cutoff from book_weeks where week = board.week;
    if now() >= cutoff or board.stamp <> book_stamp() then
      return jsonb_build_object('error', 'Betting is closed.');
    end if;
    select e into offer from jsonb_array_elements(book_priced_lines(board.lines, board.week)) e where e ->> 'key' = payload ->> 'key';
    if offer is null or (offer ->> 'price')::numeric is distinct from (payload ->> 'price')::numeric
       or ((payload -> 'line') is not null and (payload ->> 'line')::numeric is distinct from (offer ->> 'line')::numeric)
       or ((payload -> 'line') is null and (offer -> 'openLine') is not null) then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    m := offer ->> 'market';
    chosen := offer ->> 'pick';
    gid := offer ->> 'gameId';
    if (offer -> 'suspended') is not null then
      return jsonb_build_object('error', coalesce(offer ->> 'why', 'This line is down right now.'), 'suspended', true);
    end if;

    -- No betting against yourself, and in your own game only your moneyline: your lineup
    -- moves the spread, the margin and the total.
    select case when x.team_a = me then x.team_b else x.team_a end into opponent
      from games x where x.id = any (board.game_ids) and me in (x.team_a, x.team_b);
    if gid is not null then
      select * into g from games where id = gid;
      if me in (g.team_a, g.team_b) and not (m = 'moneyline' and chosen = me) then
        return jsonb_build_object('error', 'In your own game you can only bet your team to win.');
      end if;
    else
      if m in ('mile', 'low_scorer', 'best_loser', 'biggest_mover') and chosen = me then
        return jsonb_build_object('error', 'You can''t bet against your own team.');
      end if;
      if (m = 'h2h' and split_part(chosen, '|', 2) = me)
         or (split_part(chosen, '|', 1) = me
             and ((m = 'season_wins' and split_part(chosen, '|', 2) = 'under')
               or (m = 'season_rank' and split_part(chosen, '|', 2) = 'over')
               or (m = 'season_finish' and (case when m = 'season_finish' then split_part(chosen, '|', 2)::int end) > 6))) then
        return jsonb_build_object('error', 'You can''t bet against your own team.');
      end if;
      select s.place into my_seed from book_standings() s where s.team = me;
      if (m = 'top_seed_title' and chosen = 'no' and my_seed = 1)
         or (m = 'low_seed_title' and chosen = 'no' and my_seed in (5, 6))
         or (m = 'no_bye_final' and chosen = 'yes' and my_seed in (1, 2)) then
        return jsonb_build_object('error', 'You can''t bet against your own team.');
      end if;
    end if;

    stake := (payload ->> 'stake')::numeric;
    cap := case when m in ('moneyline', 'spread', 'total') then (settings ->> 'maxStake')::int
                when m in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets', 'h2h', 'best_loser') then (settings ->> 'maxPropStake')::int
                else coalesce((settings ->> 'maxFutureStake')::int, 250) end;
    -- The boost token: one bet a week, up to its own small limit, at the boosted price.
    perbet := cap;
    boosting := coalesce((payload ->> 'boost')::boolean, false);
    if boosting then
      if (offer -> 'boostPrice') is null then
        return jsonb_build_object('error', 'The boost can''t be used on this bet.');
      end if;
      if (payload ->> 'boostPrice')::int is distinct from (offer ->> 'boostPrice')::int then
        return jsonb_build_object('error', 'The lines have changed. Check the new price.');
      end if;
      perbet := least(cap, (offer ->> 'boostMax')::int);
      if exists (select 1 from book_bets b
                 where b.team_id = me and not b.voided and b.boosted and b.week = board.week) then
        return jsonb_build_object('error', 'You''ve already used this week''s boost.');
      end if;
    end if;
    if stake is null or stake <> trunc(stake) or stake < 1 or stake > perbet then
      return jsonb_build_object('error', format('Bet a whole amount from $1 to $%s.', perbet));
    end if;
    -- The cap covers everything on one game or pick, so it can't be split up.
    select coalesce(sum(b.stake), 0) into already from book_bets b
    where b.team_id = me and not b.voided and case
      -- A game's extras have a limit of their own, apart from its spread, total and moneyline.
      when gid is not null then b.game_id = gid
        and (b.market in ('moneyline', 'spread', 'total')) = (m in ('moneyline', 'spread', 'total'))
      when m in ('top_scorer', 'low_scorer', 'best_loser') then b.market = m and b.week = board.week and b.pick = chosen
      -- Either order of the same two teams is one limit.
      when m = 'h2h' then b.market = m and b.week = board.week
        and book_risk_group(m, null, b.pick, null) = book_risk_group(m, null, chosen, null)
      -- A team's wins, standing or exact finish: both sides and every number share one limit.
      when m in ('season_wins', 'season_rank', 'season_finish')
        then b.market = m and split_part(b.pick, '|', 1) = split_part(chosen, '|', 1)
      -- Both sides of a yes/no or over/under question share one limit.
      when m in ('best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'week_points', 'lowest_score',
                 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'low_games', 'blowouts', 'upsets')
        then b.market = m and b.week = board.week
      when m = 'season_high' then b.market = m and b.line = (offer ->> 'line')::numeric
      when m in ('cut_on_points', 'eight_wins_out', 'top_seed_title', 'low_seed_title', 'no_bye_final')
        then b.market = m
      else b.market = m and b.pick = chosen
    end;
    if already + stake > cap then
      return jsonb_build_object('error', format('The limit here is $%s. You have $%s left on it.', cap, greatest(cap - already, 0)));
    end if;
    if (offer -> 'room') is not null and stake > (offer ->> 'room')::numeric then
      return jsonb_build_object('error', format('Only $%s more can go on this line right now.', (offer ->> 'room')::int),
                                'room', (offer ->> 'room')::int);
    end if;
    select (settings ->> 'bankroll')::numeric + coalesce(sum(l.paid - public.book_cost(l.bet)), 0) into available
      from book_ledger() l where (l.bet).team_id = me;
    if stake > available then
      return jsonb_build_object('error', 'You don''t have enough Wonk Bucks for that.');
    end if;

    insert into book_bets (team_id, board_id, week, market, game_id, pick, line, price, stake, closes_at, boosted)
    values (me, board.id, board.week, m, gid, chosen, (offer ->> 'line')::numeric,
            case when boosting then (offer ->> 'boostPrice')::int else (offer ->> 'price')::int end, stake::int, cutoff,
            boosting);
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('error', 'Unknown request.');
end;
$$;

-- The true price: what the model thought when a board was posted, apart from the
-- price on the board, which carries the house edge. Bettors never read these tables.
-- >>> commissioner tools
-- Commissioner tools: visit counts, the roster store, one-call commissioner data, score entry and Close week.
-- Everything here is behind book_api (the commissioner checks happen inside book_ext).

create table if not exists public.site_visits (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  vid text not null,
  team_id text references public.teams (id),
  screen text not null,
  signed_in boolean not null default false
);
create index if not exists site_visits_at_idx on public.site_visits (at);
create index if not exists site_visits_vid_idx on public.site_visits (vid, at);

-- One row per browser: the team it last said it was, and whether it has ever been the commissioner's.
create table if not exists public.site_devices (
  vid text primary key,
  team_id text references public.teams (id),
  is_me boolean not null default false,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

-- Each team's players with a projection for each week still to play. Private: only the commissioner reads it.
create table if not exists public.roster_players (
  id bigint generated always as identity primary key,
  team_id text not null references public.teams (id) on delete cascade,
  name text not null,
  pos text not null check (pos in ('QB', 'RB', 'WR', 'TE', 'K', 'DEF')),
  nfl text not null default '',
  tag text not null default '',
  weeks jsonb not null default '{}'::jsonb,
  sort int not null default 0,
  updated_at timestamptz not null default now()
);
create index if not exists roster_players_team_idx on public.roster_players (team_id);

alter table public.site_visits enable row level security;
alter table public.site_devices enable row level security;
alter table public.roster_players enable row level security;
revoke all on public.site_visits, public.site_devices, public.roster_players from anon, authenticated;
grant select, insert, update, delete on public.site_visits, public.site_devices, public.roster_players to service_role;
grant usage on all sequences in schema public to service_role;

-- Creates the games for the week after this one from the finished results (the same steps as supabase/advance_week.sql).
create or replace function public.book_advance_week(p_next int) returns int
language plpgsql set search_path = public, extensions as $$
declare
  n int;
begin
  with p as (select p_next as next),
  seeds as (
    select 'playoff' as b, team, place as s from book_standings() where place <= 6
    union all
    select 'consolation', team, place - 6 from book_standings() where place > 6
  ),
  -- Winner and loser of every finished bracket game. A tie goes to the better seed.
  r as (
    select split_part(g.slot, '-', 1) as b, split_part(g.slot, '-', 2) as k,
           case when g.score_a > g.score_b or (g.score_a = g.score_b and sa.s < sb.s) then g.team_a else g.team_b end as w,
           case when g.score_a > g.score_b or (g.score_a = g.score_b and sa.s < sb.s) then g.team_b else g.team_a end as l
    from games g
    join seeds sa on sa.team = g.team_a and sa.b = split_part(g.slot, '-', 1)
    join seeds sb on sb.team = g.team_b and sb.b = split_part(g.slot, '-', 1)
    where g.slot is not null and g.status = 'final'
  ),
  brackets(b) as (values ('playoff'), ('consolation')),
  raw as (
    select b, 's1' as k, 1 as o, (select team from seeds where seeds.b = brackets.b and s = 1) as x, (select w from r where r.b = brackets.b and r.k = 'q1') as y from brackets where (select next from p) = 16
    union all
    select b, 's2', 2, (select team from seeds where seeds.b = brackets.b and s = 2), (select w from r where r.b = brackets.b and r.k = 'q2') from brackets where (select next from p) = 16
    union all
    select b, 'fifth', 3, (select l from r where r.b = brackets.b and r.k = 'q1'), (select l from r where r.b = brackets.b and r.k = 'q2') from brackets where (select next from p) = 16
    union all
    select b, 'final', 1, (select w from r where r.b = brackets.b and r.k = 's1'), (select w from r where r.b = brackets.b and r.k = 's2') from brackets where (select next from p) = 17
    union all
    select b, 'third', 2, (select l from r where r.b = brackets.b and r.k = 's1'), (select l from r where r.b = brackets.b and r.k = 's2') from brackets where (select next from p) = 17
  ),
  -- The better seed is listed first, like the rest of the schedule.
  pairs as (
    select raw.b, raw.k, raw.o,
           case when sx.s <= sy.s then raw.x else raw.y end as team_a,
           case when sx.s <= sy.s then raw.y else raw.x end as team_b
    from raw
    join seeds sx on sx.team = raw.x and sx.b = raw.b
    join seeds sy on sy.team = raw.y and sy.b = raw.b
    where raw.x is not null and raw.y is not null
  )
  insert into games (id, week, slot, team_a, team_b, status, score_a, score_b)
  -- Ids are fixed per game (w16-1 to w16-6, w17-1 to w17-4), so a bracket can be added on its own later.
  select 'w' || (select next from p) || '-' || (o + case when b = 'consolation' then case (select next from p) when 16 then 3 else 2 end else 0 end),
         (select next from p), b || '-' || k, team_a, team_b, 'upcoming', 0, 0
  from pairs
  where not exists (select 1 from games g where g.slot = pairs.b || '-' || pairs.k)
  on conflict do nothing;  get diagnostics n = row_count;
  return n;
end;
$$;

create or replace function public.book_ext(action text, payload jsonb) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  settings jsonb;
  commissioner text;
  me text;
  token text := payload ->> 'token';
  v_vid text;
  v_screen text;
  v_team text;
  v_week int;
  v_n int;
  v_total int;
  v_open int;
  v_added int;
  e jsonb;
  kv record;
  num numeric;
begin
  select value into settings from league_info where key = 'book';
  commissioner := settings ->> 'commissioner';
  if token is not null then
    select s.team_id into me from book_sessions s where s.token_hash = encode(digest(token, 'sha256'), 'hex');
  end if;

  -- A page view. Anyone may send one; the device id and screen are checked and rate-limited.
  if action = 'visit' then
    v_vid := payload ->> 'vid';
    v_screen := payload ->> 'screen';
    if v_vid is null or v_vid !~ '^[A-Za-z0-9_-]{8,64}$' or v_screen is null or v_screen !~ '^[A-Za-z0-9/_.-]{1,60}$' then
      return jsonb_build_object('ok', false);
    end if;
    v_team := coalesce(me, (select t.id from teams t where t.id = payload ->> 'teamId'));
    insert into site_devices (vid, team_id, is_me)
    values (v_vid, v_team, me is not null and me is not distinct from commissioner)
    on conflict (vid) do update
      set last_seen = now(),
          team_id = coalesce(excluded.team_id, site_devices.team_id),
          is_me = site_devices.is_me or excluded.is_me;
    if exists (select 1 from site_visits x where x.vid = v_vid and x.screen = v_screen and x.at > now() - interval '30 seconds')
       or (select count(*) from site_visits x where x.at > now() - interval '1 hour') > 3000 then
      return jsonb_build_object('ok', true);
    end if;
    insert into site_visits (vid, team_id, screen, signed_in) values (v_vid, v_team, v_screen, me is not null);
    return jsonb_build_object('ok', true);
  end if;

  -- Everything below is the commissioner's.
  if me is distinct from commissioner then
    return jsonb_build_object('error', 'Only the commissioner can see this.');
  end if;

  -- Views by team (the device's latest team), screen and day. "me" marks the commissioner's own devices.
  if action = 'usage' then
    return jsonb_build_object('ok', true,
      'since', (select min(at) from site_visits),
      'rows', coalesce((
        select jsonb_agg(r) from (
          select d.team_id as team,
                 (d.is_me or d.team_id is not distinct from commissioner) as me,
                 v.screen,
                 (v.at at time zone 'America/New_York')::date as day,
                 count(*) as views,
                 count(distinct v.vid) as devices,
                 max(v.at) as last_at
          from site_visits v join site_devices d on d.vid = v.vid
          group by 1, 2, 3, 4) r), '[]'::jsonb));
  end if;

  -- One call for the whole Commissioner view: every bet, who has signed in, recent posts, and what has moved.
  if action = 'commish' then
    return jsonb_build_object('ok', true,
      'now', now(),
      'bets', coalesce((select jsonb_agg(to_jsonb(f) order by f.bet_id desc)
                        from (select * from book_bet_fact order by bet_id desc limit 5000) f), '[]'::jsonb),
      'people', (
        select jsonb_agg(jsonb_build_object(
          'teamId', t.id,
          'claimed', a.team_id is not null,
          'claimedAt', a.created_at,
          'lastLoginAt', a.last_login_at,
          'lastSeenAt', a.last_seen_at,
          'logins', coalesce(a.logins, 0),
          'devices', (select count(*) from book_sessions s where s.team_id = t.id),
          'locked', coalesce(a.locked_until > now(), false)) order by t.id)
        from teams t left join book_accounts a on a.team_id = t.id),
      'posts', coalesce((
        select jsonb_agg(jsonb_build_object('id', b.id, 'week', b.week, 'postedAt', b.posted_at, 'lines', jsonb_array_length(b.lines)) order by b.id desc)
        from (select * from book_boards order by id desc limit 8) b), '[]'::jsonb),
      'moves', (
        with cur as (select id, week from book_boards order by id desc limit 1),
        prev as (select b.id from book_boards b join cur on b.week = cur.week and b.id < cur.id order by b.id desc limit 1),
        c as (select distinct on (l.key) l.key, l.market, l.game_id, l.pick, l.line, l.price, l.posted_price as open, l.posted_line as open_line, l.at
              from book_odds_log l join cur on l.board_id = cur.id order by l.key, l.id desc),
        p as (select distinct on (l.key) l.key, l.posted_price as open, l.posted_line as open_line
              from book_odds_log l join prev on l.board_id = prev.id order by l.key, l.id desc),
        n as (select l.key, count(*) as bets from book_odds_log l join cur on l.board_id = cur.id
              where l.reason in ('bet', 'parlay') group by l.key),
        x as (
          select c.*, p.open as prev_open, p.open_line as prev_line, p.key is null and exists (select 1 from prev) as is_new,
                 coalesce(n.bets, 0) as bets,
                 greatest(abs(1 / public.book_decimal(c.price) - 1 / public.book_decimal(c.open)),
                          abs(1 / public.book_decimal(c.open) - 1 / public.book_decimal(coalesce(p.open, c.open)))) as size
          from c left join p using (key) left join n using (key)
          where c.price <> c.open or c.open <> coalesce(p.open, c.open) or c.open_line is distinct from coalesce(p.open_line, c.open_line)
             or (p.key is null and exists (select 1 from prev)))
        select jsonb_build_object(
          'hasPrev', exists (select 1 from prev),
          'added', (select count(*) from x where is_new),
          'removed', (select count(*) from p where not exists (select 1 from c where c.key = p.key)),
          'rows', coalesce((select jsonb_agg(jsonb_build_object(
              'key', y.key, 'market', y.market, 'gameId', y.game_id, 'pick', y.pick, 'line', y.line, 'price', y.price,
              'open', y.open, 'openLine', y.open_line, 'prevOpen', y.prev_open, 'prevLine', y.prev_line,
              'isNew', y.is_new, 'bets', y.bets) order by y.size desc)
            from (select * from x order by size desc limit 250) y), '[]'::jsonb))));
  end if;

  if action = 'roster_get' then
    return jsonb_build_object('ok', true,
      'players', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'teamId', r.team_id, 'name', r.name, 'pos', r.pos,
                                                               'nfl', r.nfl, 'tag', r.tag, 'weeks', r.weeks) order by r.team_id, r.sort, r.id)
                           from roster_players r), '[]'::jsonb),
      'meta', (select value from league_info where key = 'roster_meta'),
      'adjust', coalesce((select value from league_info where key = 'roster_adjust'), '{}'::jsonb),
      'outlook', (select value from league_info where key = 'roster_outlook'));
  end if;

  -- Replaces one team's roster and its manual adjustments, and moves its expected scores to the numbers the page worked out.
  if action = 'roster_save' then
    v_team := payload ->> 'teamId';
    if not exists (select 1 from teams where id = v_team) then
      return jsonb_build_object('error', 'Pick a team.');
    end if;
    if jsonb_typeof(payload -> 'players') is distinct from 'array' or jsonb_array_length(payload -> 'players') > 40 then
      return jsonb_build_object('error', 'A roster is up to 40 players.');
    end if;
    for e in select * from jsonb_array_elements(payload -> 'players') loop
      if jsonb_typeof(e) <> 'object' or length(coalesce(e ->> 'name', '')) not between 1 and 40
         or (e ->> 'pos') not in ('QB', 'RB', 'WR', 'TE', 'K', 'DEF')
         or length(coalesce(e ->> 'nfl', '')) > 4 or length(coalesce(e ->> 'tag', '')) > 4
         or jsonb_typeof(coalesce(e -> 'weeks', '{}'::jsonb)) <> 'object' then
        return jsonb_build_object('error', 'A player needs a name, a position and weekly projections.');
      end if;
      for kv in select * from jsonb_each(coalesce(e -> 'weeks', '{}'::jsonb)) loop
        if kv.key !~ '^1[0-7]$' or jsonb_typeof(kv.value) <> 'number' or (kv.value #>> '{}')::numeric not between -10 and 80 then
          return jsonb_build_object('error', 'Projections are numbers by week.');
        end if;
      end loop;
    end loop;
    for kv in select * from jsonb_each(coalesce(payload -> 'weeks', '{}'::jsonb)) loop
      if kv.key !~ '^1[0-7]$' or jsonb_typeof(kv.value) <> 'number' or (kv.value #>> '{}')::numeric not between -60 and 60 then
        return jsonb_build_object('error', 'Expected scores are numbers by week.');
      end if;
    end loop;
    for kv in select * from jsonb_each(coalesce(payload -> 'adjust', '{}'::jsonb)) loop
      if kv.key !~ '^1[0-7]$' or jsonb_typeof(kv.value) <> 'number' or (kv.value #>> '{}')::numeric not between -30 and 30 then
        return jsonb_build_object('error', 'Adjustments are -30 to 30 points by week.');
      end if;
    end loop;
    delete from roster_players where team_id = v_team;
    insert into roster_players (team_id, name, pos, nfl, tag, weeks, sort)
    select v_team, trim(x.e ->> 'name'), x.e ->> 'pos', upper(coalesce(x.e ->> 'nfl', '')), upper(coalesce(x.e ->> 'tag', '')),
           coalesce(x.e -> 'weeks', '{}'::jsonb), x.o::int
    from jsonb_array_elements(payload -> 'players') with ordinality x (e, o);
    insert into league_info (key, value) values ('roster_adjust', jsonb_build_object(v_team, coalesce(payload -> 'adjust', '{}'::jsonb)))
    on conflict (key) do update set value = jsonb_set(league_info.value, array[v_team], coalesce(payload -> 'adjust', '{}'::jsonb), true);
    if exists (select 1 from league_info where key = 'roster_outlook' and value #> array['teams', v_team] is not null) then
      for kv in select * from jsonb_each(coalesce(payload -> 'weeks', '{}'::jsonb)) loop
        update league_info
          set value = jsonb_set(value, array['teams', v_team, 'weeks', kv.key], round((kv.value #>> '{}')::numeric, 2)::text::jsonb, true)
          where key = 'roster_outlook';
      end loop;
      update league_info
        set value = jsonb_set(jsonb_set(value, '{asOf}', to_jsonb(to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD')), true),
                              '{savedAt}', to_jsonb(now()), true)
        where key = 'roster_outlook';
    end if;
    return jsonb_build_object('ok', true, 'outlook', (select value from league_info where key = 'roster_outlook'));
  end if;

  -- Final scores from the phone: sets the scores for the games listed and marks them final.
  if action = 'scoreset' then
    if jsonb_typeof(payload -> 'games') is distinct from 'array' or jsonb_array_length(payload -> 'games') > 12 then
      return jsonb_build_object('error', 'Send the week''s games with two scores each.');
    end if;
    v_n := 0;
    for e in select * from jsonb_array_elements(payload -> 'games') loop
      if jsonb_typeof(e -> 'a') <> 'number' or jsonb_typeof(e -> 'b') <> 'number'
         or (e ->> 'a')::numeric not between 0 and 400 or (e ->> 'b')::numeric not between 0 and 400 then
        return jsonb_build_object('error', 'Scores are numbers from 0 to 400.');
      end if;
      update games set score_a = round((e ->> 'a')::numeric, 2), score_b = round((e ->> 'b')::numeric, 2),
                       status = 'final', done_a = 10, done_b = 10
        where id = e ->> 'id';
      v_n := v_n + 1;
    end loop;
    return jsonb_build_object('ok', true, 'saved', v_n);
  end if;

  -- Close week: needs every game of the week final, then labels the site and builds the next playoff games.
  if action = 'closeweek' then
    v_week := (payload ->> 'week')::int;
    if v_week is null or v_week not between 1 and 17 then
      return jsonb_build_object('error', 'Pick a week.');
    end if;
    select count(*), count(*) filter (where status <> 'final') into v_total, v_open from games where week = v_week;
    if v_total = 0 or v_open > 0 then
      return jsonb_build_object('error', format('%s of %s Week %s games are not final yet.', v_open, v_total, v_week));
    end if;
    insert into league_info (key, value) values ('updated_label', to_jsonb('Through Week ' || v_week))
    on conflict (key) do update set value = excluded.value;
    v_added := case when v_week in (15, 16) then book_advance_week(v_week + 1) else 0 end;
    return jsonb_build_object('ok', true, 'label', 'Through Week ' || v_week, 'added', v_added);
  end if;

  return jsonb_build_object('error', 'Unknown request.');
end;
$$;
revoke execute on function public.book_ext(text, jsonb), public.book_advance_week(int) from public, anon, authenticated;
grant execute on function public.book_ext(text, jsonb), public.book_advance_week(int) to service_role;
-- <<< commissioner tools

create table if not exists public.book_board_model (
  board_id bigint not null references public.book_boards (id),
  key text not null,
  market text not null,
  game_id text,
  pick text not null,
  line numeric(6, 2),
  price int not null,
  fair numeric(9, 6) not null check (fair > 0 and fair < 1),
  primary key (board_id, key)
);
create table if not exists public.book_board_games (
  board_id bigint not null references public.book_boards (id),
  game_id text not null,
  exp_a numeric(7, 2), exp_b numeric(7, 2),
  banked_a numeric(7, 2), banked_b numeric(7, 2),
  rem_a numeric(7, 2), rem_b numeric(7, 2),
  sd_a numeric(7, 2), sd_b numeric(7, 2),
  done_a numeric(4, 2), done_b numeric(4, 2),
  margin numeric(7, 2), total numeric(7, 2), sd numeric(7, 2),
  primary key (board_id, game_id)
);
alter table public.book_board_model enable row level security;
alter table public.book_board_games enable row level security;
revoke all on public.book_board_model, public.book_board_games from anon, authenticated;

-- The model note is saved with the board it belongs to. A bad note never blocks a post.
create or replace function public.book_store_model(p_board bigint, p_model jsonb) returns void
language plpgsql set search_path = public, extensions as $$
begin
  if p_model is null or jsonb_typeof(p_model) <> 'object' then return; end if;
  if jsonb_typeof(p_model -> 'lines') = 'array' and jsonb_array_length(p_model -> 'lines') <= 900 then
    insert into book_board_model (board_id, key, market, game_id, pick, line, price, fair)
    select p_board, e ->> 'key', e ->> 'market', e ->> 'gameId', e ->> 'pick',
           (e ->> 'line')::numeric, (e ->> 'price')::numeric::int, f.fair
    from book_boards b
    cross join lateral jsonb_array_elements(b.lines) e
    join (select m ->> 'key' as key, (m ->> 'fair')::numeric as fair
          from jsonb_array_elements(p_model -> 'lines') m) f on f.key = e ->> 'key'
    where b.id = p_board and f.fair > 0 and f.fair < 1
    on conflict do nothing;
  end if;
  if jsonb_typeof(p_model -> 'games') = 'array' and jsonb_array_length(p_model -> 'games') <= 30 then
    insert into book_board_games (board_id, game_id, exp_a, exp_b, banked_a, banked_b, rem_a, rem_b, sd_a, sd_b,
                                  done_a, done_b, margin, total, sd)
    select p_board, g ->> 'gameId', (g ->> 'expA')::numeric, (g ->> 'expB')::numeric,
           (g ->> 'bankedA')::numeric, (g ->> 'bankedB')::numeric, (g ->> 'remA')::numeric, (g ->> 'remB')::numeric,
           (g ->> 'sdA')::numeric, (g ->> 'sdB')::numeric, (g ->> 'doneA')::numeric, (g ->> 'doneB')::numeric,
           (g ->> 'margin')::numeric, (g ->> 'total')::numeric, (g ->> 'sd')::numeric
    from jsonb_array_elements(p_model -> 'games') g
    where g ->> 'gameId' is not null
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.book_post_with_model(p_week int, p_finals int, p_points numeric, p_lines jsonb, p_model jsonb)
returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  r jsonb;
begin
  r := book_post(p_week, p_finals, p_points, p_lines);
  if (r ->> 'boardId') is not null then
    begin
      perform book_store_model((r ->> 'boardId')::bigint, p_model);
    exception when others then
      null;
    end;
  end if;
  return r;
end;
$$;

-- True against tradeable, line by line. `fair_price` is the model's price with no edge.
-- `bettor_ev` is what a $1 bet on the posted price is worth to the bettor, so the book's
-- edge is its negative.
create or replace view public.book_board_edge with (security_invoker = true) as
select m.board_id, m.key, m.market, m.game_id, m.pick, m.line, m.price, m.fair,
  case when m.fair >= 0.5 then round(-100 * m.fair / (1 - m.fair)) else round(100 * (1 - m.fair) / m.fair) end::int as fair_price,
  round(case when m.price < 0 then -m.price::numeric / (100 - m.price) else 100::numeric / (m.price + 100) end, 4) as tradeable_implied,
  round(m.fair * public.book_decimal(m.price) - 1, 4) as bettor_ev
from public.book_board_model m;
revoke all on public.book_board_edge from anon, authenticated;

revoke execute on function
  public.book_stamp(), public.book_next_week(), public.book_standings(), public.book_result(public.book_bets),
  public.book_return(int, int), public.book_ledger(), public.book_bet_json(public.book_bets, text, numeric),
  public.book_post(int, int, numeric, jsonb), public.book_new_session(text), public.book_api(text, jsonb),
  public.book_game_result(text, text, text, numeric), public.book_decimal(int), public.book_parlay_price(int[]),
  public.book_settle_price(public.book_bets), public.book_live_lines(jsonb, int),
  public.book_cashout_offer(public.book_bets, jsonb, jsonb, int), public.book_priced_lines(jsonb, int),
  public.book_risk_lines(jsonb, int), public.book_boost_price(int, numeric),
  public.book_risk_group(text, text, text, numeric),
  public.book_log_odds(bigint, text), public.book_log_board(), public.book_log_bet(),
  public.book_store_model(bigint, jsonb), public.book_norm_cdf(numeric), public.book_post_with_model(int, int, numeric, jsonb, jsonb),
  public.book_cost(public.book_bets), public.book_bracket_winner_result(text)
from public, anon, authenticated;

grant execute on function public.book_api(text, jsonb) to service_role;
grant select, insert on public.book_odds_log to service_role;
grant select, insert on public.book_board_model, public.book_board_games to service_role;
grant select on public.book_board_edge to service_role;
grant usage on all sequences in schema public to service_role;
grant execute on function
  public.book_stamp(), public.book_next_week(), public.book_standings(), public.book_result(public.book_bets),
  public.book_return(int, int), public.book_ledger(), public.book_bet_json(public.book_bets, text, numeric),
  public.book_post(int, int, numeric, jsonb), public.book_new_session(text),
  public.book_game_result(text, text, text, numeric), public.book_decimal(int), public.book_parlay_price(int[]),
  public.book_settle_price(public.book_bets), public.book_live_lines(jsonb, int),
  public.book_cashout_offer(public.book_bets, jsonb, jsonb, int), public.book_priced_lines(jsonb, int),
  public.book_risk_lines(jsonb, int), public.book_boost_price(int, numeric),
  public.book_risk_group(text, text, text, numeric),
  public.book_log_odds(bigint, text), public.book_log_board(), public.book_log_bet(),
  public.book_store_model(bigint, jsonb), public.book_norm_cdf(numeric), public.book_post_with_model(int, int, numeric, jsonb, jsonb),
  public.book_cost(public.book_bets), public.book_bracket_winner_result(text)
to service_role;
