-- Makes the sportsbook state call cheaper. book_live_lines now plans its settings once instead of hundreds of times,
-- and book_api prices the board and settles the bets once per call instead of two to four times.
-- Checks each function against the version it was tested against, and refuses to run if prod differs.
-- Prod keeps 100 as the default maximum future stake, so that value is kept here.

do $mig$
declare
  nm text;
  src text;
  cnt int;
  def text;
  cur text;
  patched text;
  got text;
  want jsonb := '{"old": {"book_live_lines": "970b38947ff88814bc3da0d911c845f4", "book_api": "11f0ba7188b703928862305ff3b019b4"}, "new": {"book_live_lines": "b8d6e5909e060788893fa43a589dbe75", "book_api": "20bdecedb338840c28d61991818d027c"}}'::jsonb;
begin
  for nm, src in select * from (values ('book_live_lines', $nb$  with cfg as materialized (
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
  from pr;$nb$), ('book_api', $nb$declare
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
end;$nb$)) v (n, s) loop
    select count(*) into cnt from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = nm;
    if cnt <> 1 then raise exception 'expected one % function, found %', nm, cnt; end if;
    select pg_get_functiondef(p.oid), p.prosrc into def, cur from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = nm;
    got := trim(regexp_replace(regexp_replace(cur, '--[^\n]*', '', 'g'), '\s+', ' ', 'g'));
    if md5(got) is distinct from want -> 'old' ->> nm then raise exception '% is not the version this patch was tested against (got %)', nm, md5(got); end if;
    if (length(def) - length(replace(def, cur, ''))) <> length(cur) then raise exception '% body not found exactly once', nm; end if;
    patched := replace(def, cur, src);
    if patched = def then raise exception '% was not changed', nm; end if;
    execute patched;
    select trim(regexp_replace(regexp_replace(p.prosrc, '--[^\n]*', '', 'g'), '\s+', ' ', 'g')) into got from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = nm;
    if md5(got) is distinct from want -> 'new' ->> nm then raise exception '% does not match the tested code (got %)', nm, md5(got); end if;
  end loop;
end
$mig$;
