-- The bracket challenge: everyone picks every playoff and consolation game before Week 15 starts.
-- No money is involved. Rules that matter live here, not in the browser:
--   * picks must fit the real bracket (each winner has to be one of the two teams in that game)
--   * picks lock when Week 15 betting closes, or as soon as any playoff game starts
--   * nobody sees anyone else's picks until they lock
-- Scoring is worked out in the app from the final scores (src/lib/challenge.ts).
-- It reaches the browser through book_api(), which hands these two actions to challenge_api().

create table if not exists public.challenge_entries (
  team_id text primary key references public.teams (id),
  -- {"playoff-q1": "t05", ..., "consolation-third": "t11"}: the winner of each of the 14 games.
  picks jsonb not null,
  -- Guess at the combined score of the championship game. Breaks a tie on points.
  tiebreak int not null check (tiebreak between 0 and 999),
  entered_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.challenge_entries enable row level security;
revoke all on public.challenge_entries from anon, authenticated;

create or replace function public.challenge_locked() returns boolean
language sql stable set search_path = public as $$
  select now() >= (select closes_at from book_weeks where week = 15)
      or exists (select 1 from games where week >= 15 and status <> 'upcoming');
$$;

-- The six team ids of one bracket, best seed first. Null until every regular-season game is final.
create or replace function public.challenge_seeds(bracket text) returns text[]
language sql stable set search_path = public as $$
  select case when (select count(*) from games where week <= 14 and status = 'final') = 84
    then (select array_agg(s.team order by s.place) from book_standings() s
          where s.place between case bracket when 'playoff' then 1 else 7 end
                            and case bracket when 'playoff' then 6 else 12 end)
  end;
$$;

-- Null when the picks are a complete, legal bracket. Otherwise what is wrong, in plain words.
-- Same shape as the app's brackets (src/lib/bracketShape.ts), with no reseeding:
--   q1: 4 v 5   q2: 3 v 6   s1: 1 v winner q1   s2: 2 v winner q2
--   fifth: losers of q1, q2   final: winners of s1, s2   third: losers of s1, s2
create or replace function public.challenge_check(picks jsonb) returns text
language plpgsql stable set search_path = public as $$
declare
  b text;
  s text[];
  q1 text; q2 text; s1 text; s2 text; fifth text; fin text; third text;
  lq1 text; lq2 text; ls1 text; ls2 text;
  message text := 'Pick a winner for every game.';
begin
  if picks is null or jsonb_typeof(picks) <> 'object' or (select count(*) from jsonb_object_keys(picks)) <> 14 then
    return message;
  end if;
  foreach b in array array['playoff', 'consolation'] loop
    s := challenge_seeds(b);
    if s is null or array_length(s, 1) <> 6 then return 'The brackets are not set yet.'; end if;
    q1 := picks ->> (b || '-q1');
    q2 := picks ->> (b || '-q2');
    s1 := picks ->> (b || '-s1');
    s2 := picks ->> (b || '-s2');
    fifth := picks ->> (b || '-fifth');
    fin := picks ->> (b || '-final');
    third := picks ->> (b || '-third');
    if q1 is null or q2 is null or s1 is null or s2 is null or fifth is null or fin is null or third is null then
      return message;
    end if;
    if q1 not in (s[4], s[5]) or q2 not in (s[3], s[6]) then return message; end if;
    lq1 := case when q1 = s[4] then s[5] else s[4] end;
    lq2 := case when q2 = s[3] then s[6] else s[3] end;
    if s1 not in (s[1], q1) or s2 not in (s[2], q2) then return message; end if;
    ls1 := case when s1 = s[1] then q1 else s[1] end;
    ls2 := case when s2 = s[2] then q2 else s[2] end;
    if fifth not in (lq1, lq2) or fin not in (s1, s2) or third not in (ls1, ls2) then return message; end if;
  end loop;
  return null;
end;
$$;

create or replace function public.challenge_api(action text, payload jsonb) returns jsonb
language plpgsql set search_path = public, extensions as $$
declare
  me text;
  token text := payload ->> 'token';
  locked boolean;
  problem text;
  guess text := payload ->> 'tiebreak';
  entry challenge_entries;
begin
  if action not in ('challenge', 'challengesave') then
    return jsonb_build_object('error', 'Unknown request.');
  end if;
  locked := challenge_locked();
  if token is not null then
    select s.team_id into me from book_sessions s where s.token_hash = encode(digest(token, 'sha256'), 'hex');
  end if;

  if action = 'challenge' then
    if me is not null then select * into entry from challenge_entries where team_id = me; end if;
    return jsonb_build_object(
      'challenge', jsonb_build_object(
        'now', now(),
        'closesAt', (select closes_at from book_weeks where week = 15),
        'locked', locked,
        'seeds', jsonb_build_object('playoff', to_jsonb(challenge_seeds('playoff')),
                                    'consolation', to_jsonb(challenge_seeds('consolation'))),
        'entered', (select coalesce(jsonb_agg(team_id order by entered_at), '[]') from challenge_entries),
        'me', case when me is null then null else jsonb_build_object(
          'teamId', me,
          'picks', entry.picks,
          'tiebreak', entry.tiebreak) end,
        'entries', case when locked then
          (select coalesce(jsonb_agg(jsonb_build_object('teamId', e.team_id, 'picks', e.picks, 'tiebreak', e.tiebreak)
                                     order by e.entered_at), '[]') from challenge_entries e)
          else '[]'::jsonb end));
  end if;

  if me is null then
    return jsonb_build_object('error', 'Please sign in again.', 'signedOut', true);
  end if;
  if locked then
    return jsonb_build_object('error', 'The challenge is closed. Picks locked when Week 15 started.');
  end if;
  problem := challenge_check(payload -> 'picks');
  if problem is not null then
    return jsonb_build_object('error', problem);
  end if;
  if guess is null or guess !~ '^[0-9]{1,3}$' then
    return jsonb_build_object('error', 'Enter your guess for the championship game''s combined score.');
  end if;
  insert into challenge_entries (team_id, picks, tiebreak)
  values (me, payload -> 'picks', guess::int)
  on conflict (team_id) do update
    set picks = excluded.picks, tiebreak = excluded.tiebreak, updated_at = now();
  return jsonb_build_object('ok', true);
end;
$$;
