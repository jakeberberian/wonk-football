-- Week 16 specials: four weekly props (biggest blowout, highest-scoring game, number of 150+ scores,
-- both semifinals close) and the Wonk Bracket winner market. Run once in the SQL editor.
-- Only functions change; no table is touched. book_risk_lines and book_api keep production's 100 default
-- for maxFutureStake (the book settings set it explicitly).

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
                  'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser') then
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
    if b.market in ('week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets') then
      mine := case b.market
        when 'week_points' then (select sum(x.score_a + x.score_b) from games x where x.id = any (ids))
        when 'lowest_score' then worst
        when 'closest_game' then (select min(abs(x.score_a - x.score_b)) from games x where x.id = any (ids))
        when 'biggest_margin' then (select max(abs(x.score_a - x.score_b)) from games x where x.id = any (ids))
        when 'highest_game' then (select max(x.score_a + x.score_b) from games x where x.id = any (ids))
        when 'high_scores' then (select count(*) from games x cross join lateral (values (x.score_a), (x.score_b)) s (pts)
                                 where x.id = any (ids) and s.pts >= 150)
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
    elsif m in ('best_score', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets') then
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

create or replace function public.book_live_lines(p_lines jsonb, p_week int) returns jsonb
language sql stable set search_path = public, extensions as $$
  with cfg as (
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
                                               'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser'))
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
                                  'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h',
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
        coalesce((settings ->> 'maxFutureStake')::numeric, 100) as stake_fut
    ),
    ob as (
      select b.market as m, b.pick as pk, b.stake, book_return(b.stake, b.price) as ret, b.placed_at,
             book_risk_group(b.market, b.game_id, b.pick, b.line) as gk
      from book_bets b
      where not b.voided and b.legs is null and b.cashed_out is null
        and (b.week = p_week or b.market not in ('moneyline', 'spread', 'total', 'top_scorer', 'low_scorer',
                                                 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high',
                                                 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points',
                                                 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser'))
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
             when m in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser') then stake_prop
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
                       'week_high', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser'))) as held,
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
             'week_high', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser')
      then e || jsonb_build_object(
        'boostPrice', public.book_boost_price((e ->> 'price')::int, cfg.pct),
        'boostPct', cfg.pct, 'boostMax', cfg.max_stake)
      else e end order by o), '[]'::jsonb)
  from jsonb_array_elements(public.book_risk_lines(p_lines, p_week)) with ordinality t (e, o)
  cross join cfg;
$$;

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
    if is_open then live := book_priced_lines(board.lines, board.week); end if;
    return jsonb_build_object(
      'settings', settings,
      'now', now(),
      'nextWeek', book_next_week(),
      'nextClosesAt', (select closes_at from book_weeks where week = book_next_week()),
      'board', case when board.id is null then null else jsonb_build_object(
        'id', board.id, 'week', board.week, 'lines', book_priced_lines(board.lines, board.week), 'postedAt', board.posted_at,
        'closesAt', cutoff, 'open', is_open, 'stale', board.stamp <> book_stamp()) end,
      'claimed', (select coalesce(jsonb_agg(team_id order by team_id), '[]') from book_accounts),
      'leaderboard', (
        with ledger as materialized (select * from book_ledger())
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
        from book_ledger() l where (l.bet).closes_at <= now()),
      'me', case when me is null then null else jsonb_build_object(
        'teamId', me,
        'commissioner', me = commissioner,
        'available', (settings ->> 'bankroll')::numeric
          + (select coalesce(sum(l.paid - public.book_cost(l.bet)), 0) from book_ledger() l where (l.bet).team_id = me),
        'bets', (select coalesce(jsonb_agg(book_bet_json(l.bet, l.result, l.paid)
                   || case when l.result = 'open'
                           then jsonb_build_object('cashout', book_cashout_offer(l.bet, live, settings, board.week))
                           else '{}'::jsonb end
                   order by (l.bet).id desc), '[]')
                 from book_ledger() l where (l.bet).team_id = me)) end);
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
                   'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser', '')) then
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
                when m in ('top_scorer', 'low_scorer', 'best_score', 'nailbiter', 'semis_close', 'two_hundred', 'loses_150', 'week_high', 'team_total', 'alt_spread', 'alt_total', 'margin', 'week_points', 'lowest_score', 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets', 'h2h', 'best_loser') then (settings ->> 'maxPropStake')::int
                else coalesce((settings ->> 'maxFutureStake')::int, 100) end;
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
                 'closest_game', 'biggest_margin', 'highest_game', 'high_scores', 'upsets')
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

revoke execute on function public.book_bracket_winner_result(text) from public, anon, authenticated;
grant execute on function public.book_bracket_winner_result(text) to service_role;
