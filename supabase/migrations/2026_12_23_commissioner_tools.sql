-- Commissioner tools: visit counts, the private roster store, one-call Commissioner data, score entry and Close week.
-- Adds three tables, book_ext and book_advance_week, then routes seven new actions from book_api to book_ext.
-- The book_api patch checks the live function against the version it was tested against, changes only the start of
-- its body, proves the rest is byte for byte what it was, and refuses to run twice or against a different version.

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

do $mig$
declare
  want constant text := '20bdecedb338840c28d61991818d027c';
  anchor constant text := E'begin\n  select value into settings from league_info where key = ''book'';';
  prelude constant text := E'begin\n  -- Visit counts, the roster store, Commissioner data, score entry and Close week live in book_ext.\n  if action in (''visit'', ''usage'', ''commish'', ''roster_get'', ''roster_save'', ''scoreset'', ''closeweek'') then\n    return book_ext(action, payload);\n  end if;\n  select value into settings from league_info where key = ''book'';';
  norm text := $n$md5(trim(regexp_replace(regexp_replace(%L,'--[^\n]*','','g'),'\s+',' ','g')))$n$;
  def text;
  src text;
  patched text;
  got text;
  back text;
begin
  select pg_get_functiondef(p.oid), p.prosrc into def, src from pg_proc p where p.proname = 'book_api' and p.pronamespace = 'public'::regnamespace;
  if position('book_ext(action, payload)' in src) > 0 then
    raise exception 'book_api already routes to book_ext; nothing to do';
  end if;
  execute format('select ' || norm, src) into got;
  if got is distinct from want then
    raise exception 'book_api is not the tested version (%), refusing to patch', got;
  end if;
  if (length(src) - length(replace(src, anchor, ''))) <> length(anchor) then
    raise exception 'expected the anchor exactly once in book_api';
  end if;
  patched := replace(def, anchor, prelude);
  if patched = def then
    raise exception 'patch changed nothing';
  end if;
  execute patched;
  select prosrc into src from pg_proc p where p.proname = 'book_api' and p.pronamespace = 'public'::regnamespace;
  back := replace(src, prelude, anchor);
  execute format('select ' || norm, back) into got;
  if got is distinct from want or position('book_ext(action, payload)' in src) = 0 then
    raise exception 'book_api does not match after patching (%)', got;
  end if;
end
$mig$;
