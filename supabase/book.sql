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
  ('book', '{"commissioner": "t01", "bankroll": 1000, "maxStake": 250, "maxPropStake": 100, "maxParlayStake": 100}')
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

-- A game line against the final score: 'open', 'won', 'lost' or 'void'.
create or replace function public.book_game_result(p_game text, p_market text, p_pick text, p_line numeric)
returns text
language plpgsql stable set search_path = public as $$
declare
  g games;
  mine numeric;
  other numeric;
begin
  select * into g from games where id = p_game;
  if not found or g.status <> 'final' then return 'open'; end if;
  if p_market = 'total' then
    if g.score_a + g.score_b = p_line then return 'void'; end if;
    return case when (g.score_a + g.score_b > p_line) = (p_pick = 'over') then 'won' else 'lost' end;
  end if;
  if p_pick = g.team_a then mine := g.score_a; other := g.score_b;
  elsif p_pick = g.team_b then mine := g.score_b; other := g.score_a;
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

-- The price of a parlay, or null if it isn't allowed. Same rules as parlayPrice()
-- in src/lib/odds.ts: two or three legs, part of the multiplied winnings paid,
-- rounded toward the house, +2500 at the longest.
create or replace function public.book_parlay_price(prices int[]) returns int
language plpgsql immutable as $$
declare
  share numeric := case array_length(prices, 1) when 2 then 0.75 when 3 then 0.55 end;
  product numeric := 1;
  best numeric := 0;
  p int;
  paid numeric;
  raw numeric;
  size numeric;
  step int;
  result int;
begin
  if share is null then return null; end if;
  foreach p in array prices loop
    product := product * public.book_decimal(p);
    best := greatest(best, public.book_decimal(p));
  end loop;
  paid := 1 + (product - 1) * share;
  raw := case when paid >= 2 then (paid - 1) * 100 else -100 / (paid - 1) end;
  size := abs(raw);
  step := case when size < 200 then 5 when size < 500 then 10 when size < 1000 then 25 when size < 5000 then 100 else 500 end;
  result := case when raw > 0 then floor(size / step + 0.000001) * step else -ceil(size / step - 0.000001) * step end;
  result := least(2500, greatest(-10000, result));
  if result = -100 then result := 100; end if;
  return case when public.book_decimal(result) > best + 0.000000001 then result end;
end;
$$;

-- 'open', 'won', 'lost' or 'void' (stake returned).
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

  if b.market in ('moneyline', 'spread', 'total') then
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

  if b.market in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'two_hundred', 'loses_150', 'week_high') then
    select game_ids into ids from book_boards where id = b.board_id;
    select count(*) filter (where status <> 'final') into pending from games where id = any (ids);
    if pending > 0 then return 'open'; end if;
    select max(s.pts), min(s.pts) into best, worst
      from games x cross join lateral (values (x.score_a), (x.score_b)) s (pts)
      where x.id = any (ids);
    if b.market = 'best_score' then
      if best = b.line then return 'void'; end if;
      return case when (best > b.line) = (b.pick = 'over') then 'won' else 'lost' end;
    end if;
    if b.market in ('nailbiter', 'two_hundred', 'loses_150', 'week_high') then
      if b.market = 'nailbiter' then
        happened := exists (select 1 from games where id = any (ids) and abs(score_a - score_b) < 5);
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
  if b.market in ('playoffs', 'bye', 'top_seed', 'points_leader', 'cut_on_points', 'eight_wins_out') then
    if (select count(*) from games where week <= 14 and status = 'final') < 84 then return 'open'; end if;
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
         case r.result when 'won' then book_return(b.stake, book_settle_price(b)) when 'void' then b.stake else 0 end
  from book_bets b cross join lateral (select book_result(b) as result) r;
$$;

create or replace function public.book_bet_json(b public.book_bets, result text, paid numeric) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'teamId', b.team_id, 'week', b.week, 'market', b.market, 'gameId', b.game_id,
    'pick', b.pick, 'line', b.line, 'price', b.price, 'stake', b.stake, 'placedAt', b.placed_at,
    'result', result, 'paid', paid, 'returns', public.book_return(b.stake, b.price),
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
  if exists (select 1 from games where week = p_week and status <> 'upcoming') then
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
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 300 then
    return jsonb_build_object('error', 'The lines are missing or malformed.');
  end if;

  for entry in select * from jsonb_array_elements(p_lines) loop
    m := entry ->> 'market';
    pick := entry ->> 'pick';
    gid := entry ->> 'gameId';
    price := (entry ->> 'price')::numeric;
    line := (entry ->> 'line')::numeric;
    if m is null or pick is null or price is null or price <> trunc(price) or abs(price) not between 100 and 10000
       or price > 2500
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
    elsif m in ('champion', 'final', 'playoffs', 'top_seed', 'bye', 'points_leader', 'consolation', 'mile',
                'top_scorer', 'low_scorer') then
      if gid is not null or line is not null or not exists (select 1 from teams where id = pick) then
        return jsonb_build_object('error', 'A team line is malformed.');
      end if;
    elsif m = 'matchup' then
      if gid is not null or line is not null or pick !~ '^[^|]+[|][^|]+$'
         or split_part(pick, '|', 1) >= split_part(pick, '|', 2)
         or (select count(*) from teams where id in (split_part(pick, '|', 1), split_part(pick, '|', 2))) <> 2 then
        return jsonb_build_object('error', 'A matchup line is malformed.');
      end if;
    elsif m = 'best_score' then
      if gid is not null or pick not in ('over', 'under') or line is null or abs(line - trunc(line)) <> 0.5 then
        return jsonb_build_object('error', 'A weekly line is malformed.');
      end if;
    elsif m in ('week_high', 'season_high') then
      if gid is not null or pick not in ('yes', 'no')
         or line is distinct from (select max(greatest(score_a, score_b)) from games where status = 'final') then
        return jsonb_build_object('error', 'A record line doesn''t match the season high.');
      end if;
    elsif m in ('nailbiter', 'two_hundred', 'loses_150', 'cut_on_points', 'eight_wins_out', 'top_seed_title',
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
-- Prices as they stand now. Money on one side moves that side's number first, in
-- half points, then its price. Computed on every read, so it is current to the
-- last bet. A bet keeps the number and price it was placed at. Tunable under
-- league_info 'book' -> 'move'; a cap of 0 turns that part off.
create or replace function public.book_live_lines(p_lines jsonb, p_week int) returns jsonb
language sql stable set search_path = public, extensions as $$
  with cfg as (
    select
      coalesce((select (value -> 'move' ->> 'capTwoWay')::numeric from league_info where key = 'book'), 0.06) as cap2,
      coalesce((select (value -> 'move' ->> 'fullTwoWay')::numeric from league_info where key = 'book'), 500) as full2,
      coalesce((select (value -> 'move' ->> 'capOneWay')::numeric from league_info where key = 'book'), 0.05) as cap1,
      coalesce((select (value -> 'move' ->> 'fullOneWay')::numeric from league_info where key = 'book'), 250) as full1,
      coalesce((select (value -> 'move' ->> 'capPoints')::numeric from league_info where key = 'book'), 3) as cappts,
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
                                               'best_score', 'nailbiter', 'two_hundred', 'loses_150', 'week_high'))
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
           else least(2500, greatest(100, round(100 * (1 - q) / q / 5) * 5)) end as newprice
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
  from book_boards b, jsonb_array_elements(book_live_lines(b.lines, b.week)) e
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
  perform book_log_odds(new.board_id, case when new.market = 'parlay' then 'parlay' when tg_op = 'UPDATE' then 'void' else 'bet' end);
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
  case when l.result <> 'open' then l.paid - (l.bet).stake end as net,
  (l.bet).voided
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
create trigger book_log_bet after insert or update of voided on public.book_bets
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
  offer jsonb;
  m text;
  chosen text;
  gid text;
  g games;
  opponent text;
  my_seed int;
  stake numeric;
  cap int;
  already int;
  available numeric;
  leg jsonb;
  taken jsonb := '[]';
  used text[] := '{}';
  prices int[] := '{}';
  total_price int;
begin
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
    return jsonb_build_object(
      'settings', settings,
      'now', now(),
      'nextWeek', book_next_week(),
      'nextClosesAt', (select closes_at from book_weeks where week = book_next_week()),
      'board', case when board.id is null then null else jsonb_build_object(
        'id', board.id, 'week', board.week, 'lines', book_live_lines(board.lines, board.week), 'postedAt', board.posted_at,
        'closesAt', cutoff, 'open', is_open, 'stale', board.stamp <> book_stamp()) end,
      'claimed', (select coalesce(jsonb_agg(team_id order by team_id), '[]') from book_accounts),
      'leaderboard', (
        with ledger as materialized (select * from book_ledger())
        select jsonb_agg(jsonb_build_object(
          'teamId', t.id,
          'total', x.total, 'open', x.open, 'won', x.won, 'lost', x.lost, 'placed', x.placed) order by x.total desc, t.id)
        from teams t cross join lateral (
          select (settings ->> 'bankroll')::numeric
                   + coalesce(sum(l.paid - (l.bet).stake) filter (where l.result <> 'open'), 0) as total,
                 count(*) filter (where l.result = 'open') as open,
                 count(*) filter (where l.result = 'won') as won,
                 count(*) filter (where l.result = 'lost') as lost,
        count(*) filter (where not (l.bet).voided) as placed
          from ledger l where (l.bet).team_id = t.id
        ) x),
      'revealed', (
        select coalesce(jsonb_agg(book_bet_json(l.bet, l.result, l.paid) order by (l.bet).id desc), '[]')
        from book_ledger() l where (l.bet).closes_at <= now()),
      'me', case when me is null then null else jsonb_build_object(
        'teamId', me,
        'commissioner', me = commissioner,
        'available', (settings ->> 'bankroll')::numeric
          + (select coalesce(sum(l.paid - (l.bet).stake), 0) from book_ledger() l where (l.bet).team_id = me),
        'bets', (select coalesce(jsonb_agg(book_bet_json(l.bet, l.result, l.paid) order by (l.bet).id desc), '[]')
                 from book_ledger() l where (l.bet).team_id = me)) end);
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
        'bets', (select count(*) from book_bets b where b.team_id = t.id and not b.voided)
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
                                          'price', b.price, 'decimal', b.decimal_price, 'legs', jsonb_array_length(b.legs), 'at', b.placed_at)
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
    return book_post((payload ->> 'week')::int, (payload ->> 'finals')::int,
                     (payload ->> 'points')::numeric, payload -> 'lines');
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

  if action = 'parlay' then
    perform 1 from book_accounts where team_id = me for update;

    select * into board from book_boards order by id desc limit 1;
    if board.id is null or board.id is distinct from (payload ->> 'boardId')::bigint then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    select closes_at into cutoff from book_weeks where week = board.week;
    if now() >= cutoff or board.stamp <> book_stamp() then
      return jsonb_build_object('error', 'Betting is closed.');
    end if;
    if jsonb_typeof(payload -> 'legs') is distinct from 'array'
       or jsonb_array_length(payload -> 'legs') not between 2 and 3 then
      return jsonb_build_object('error', 'A parlay needs 2 or 3 legs.');
    end if;

    for leg in select * from jsonb_array_elements(payload -> 'legs') loop
      select e into offer from jsonb_array_elements(book_live_lines(board.lines, board.week)) e where e ->> 'key' = leg ->> 'key';
      if offer is null or (offer ->> 'price')::numeric is distinct from (leg ->> 'price')::numeric
         or ((leg -> 'line') is not null and (leg ->> 'line')::numeric is distinct from (offer ->> 'line')::numeric)
       or ((leg -> 'line') is null and (offer -> 'openLine') is not null) then
        return jsonb_build_object('error', 'The lines have changed. Check the new price.');
      end if;
      m := offer ->> 'market';
      chosen := offer ->> 'pick';
      gid := offer ->> 'gameId';
      if m not in ('moneyline', 'spread', 'total') then
        return jsonb_build_object('error', 'Parlays can only use game lines.');
      end if;
      if gid = any (used) then
        return jsonb_build_object('error', 'Only one leg from each matchup.');
      end if;
      used := used || gid;
      select * into g from games where id = gid;
      if me in (g.team_a, g.team_b) and ((m in ('moneyline', 'spread') and chosen <> me) or (m = 'total' and chosen = 'under')) then
        return jsonb_build_object('error', 'You can''t bet against your own team.');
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

    stake := (payload ->> 'stake')::numeric;
    cap := (settings ->> 'maxParlayStake')::int;
    if stake is null or stake <> trunc(stake) or stake < 1 or stake > cap then
      return jsonb_build_object('error', format('Bet a whole amount from $1 to $%s.', cap));
    end if;
    -- One weekly limit covers every parlay, so it can't be split up.
    select coalesce(sum(b.stake), 0) into already from book_bets b
    where b.team_id = me and not b.voided and b.market = 'parlay' and b.week = board.week;
    if already + stake > cap then
      return jsonb_build_object('error', format('Parlays are limited to $%s a week. You have $%s left.', cap, greatest(cap - already, 0)));
    end if;
    select (settings ->> 'bankroll')::numeric + coalesce(sum(l.paid - (l.bet).stake), 0) into available
      from book_ledger() l where (l.bet).team_id = me;
    if stake > available then
      return jsonb_build_object('error', 'You don''t have enough Wonk Bucks for that.');
    end if;

    insert into book_bets (team_id, board_id, week, market, game_id, pick, line, price, stake, legs, closes_at)
    values (me, board.id, board.week, 'parlay', null,
            (select string_agg(e ->> 'key', ',' order by e ->> 'key') from jsonb_array_elements(taken) e),
            null, total_price, stake::int, taken, cutoff);
    return jsonb_build_object('ok', true);
  end if;

  if action = 'bet' then
    -- One bet at a time per person, so two quick taps can't overspend.
    perform 1 from book_accounts where team_id = me for update;

    select * into board from book_boards order by id desc limit 1;
    if board.id is null or board.id is distinct from (payload ->> 'boardId')::bigint then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    select closes_at into cutoff from book_weeks where week = board.week;
    if now() >= cutoff or board.stamp <> book_stamp() then
      return jsonb_build_object('error', 'Betting is closed.');
    end if;
    select e into offer from jsonb_array_elements(book_live_lines(board.lines, board.week)) e where e ->> 'key' = payload ->> 'key';
    if offer is null or (offer ->> 'price')::numeric is distinct from (payload ->> 'price')::numeric
       or ((payload -> 'line') is not null and (payload ->> 'line')::numeric is distinct from (offer ->> 'line')::numeric)
       or ((payload -> 'line') is null and (offer -> 'openLine') is not null) then
      return jsonb_build_object('error', 'The lines have changed. Check the new price.');
    end if;
    m := offer ->> 'market';
    chosen := offer ->> 'pick';
    gid := offer ->> 'gameId';

    -- No betting against yourself.
    select case when x.team_a = me then x.team_b else x.team_a end into opponent
      from games x where x.id = any (board.game_ids) and me in (x.team_a, x.team_b);
    if gid is not null then
      select * into g from games where id = gid;
      if me in (g.team_a, g.team_b) and ((m in ('moneyline', 'spread') and chosen <> me) or (m = 'total' and chosen = 'under')) then
        return jsonb_build_object('error', 'You can''t bet against your own team.');
      end if;
    else
      if m in ('mile', 'low_scorer') and chosen = me then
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
    cap := (settings ->> case when m in ('moneyline', 'spread', 'total', 'champion') then 'maxStake' else 'maxPropStake' end)::int;
    if stake is null or stake <> trunc(stake) or stake < 1 or stake > cap then
      return jsonb_build_object('error', format('Bet a whole amount from $1 to $%s.', cap));
    end if;
    -- The cap covers everything on one game or pick, so it can't be split up.
    select coalesce(sum(b.stake), 0) into already from book_bets b
    where b.team_id = me and not b.voided and case
      when gid is not null then b.game_id = gid
      when m in ('top_scorer', 'low_scorer') then b.market = m and b.week = board.week and b.pick = chosen
      -- Both sides of a yes/no or over/under question share one limit.
      when m in ('best_score', 'nailbiter', 'two_hundred', 'loses_150', 'week_high')
        then b.market = m and b.week = board.week
      when m = 'season_high' then b.market = m and b.line = (offer ->> 'line')::numeric
      when m in ('cut_on_points', 'eight_wins_out', 'top_seed_title', 'low_seed_title', 'no_bye_final')
        then b.market = m
      else b.market = m and b.pick = chosen
    end;
    if already + stake > cap then
      return jsonb_build_object('error', format('The limit here is $%s. You have $%s left on it.', cap, greatest(cap - already, 0)));
    end if;
    select (settings ->> 'bankroll')::numeric + coalesce(sum(l.paid - (l.bet).stake), 0) into available
      from book_ledger() l where (l.bet).team_id = me;
    if stake > available then
      return jsonb_build_object('error', 'You don''t have enough Wonk Bucks for that.');
    end if;

    insert into book_bets (team_id, board_id, week, market, game_id, pick, line, price, stake, closes_at)
    values (me, board.id, board.week, m, gid, chosen, (offer ->> 'line')::numeric, (offer ->> 'price')::int, stake::int, cutoff);
    return jsonb_build_object('ok', true);
  end if;

  return jsonb_build_object('error', 'Unknown request.');
end;
$$;

revoke execute on function
  public.book_stamp(), public.book_next_week(), public.book_standings(), public.book_result(public.book_bets),
  public.book_return(int, int), public.book_ledger(), public.book_bet_json(public.book_bets, text, numeric),
  public.book_post(int, int, numeric, jsonb), public.book_new_session(text), public.book_api(text, jsonb),
  public.book_game_result(text, text, text, numeric), public.book_decimal(int), public.book_parlay_price(int[]),
  public.book_settle_price(public.book_bets), public.book_live_lines(jsonb, int),
  public.book_log_odds(bigint, text), public.book_log_board(), public.book_log_bet()
from public, anon, authenticated;

grant execute on function public.book_api(text, jsonb) to service_role;
grant select, insert on public.book_odds_log to service_role;
grant usage on all sequences in schema public to service_role;
grant execute on function
  public.book_stamp(), public.book_next_week(), public.book_standings(), public.book_result(public.book_bets),
  public.book_return(int, int), public.book_ledger(), public.book_bet_json(public.book_bets, text, numeric),
  public.book_post(int, int, numeric, jsonb), public.book_new_session(text),
  public.book_game_result(text, text, text, numeric), public.book_decimal(int), public.book_parlay_price(int[]),
  public.book_settle_price(public.book_bets), public.book_live_lines(jsonb, int),
  public.book_log_odds(bigint, text), public.book_log_board(), public.book_log_bet()
to service_role;
