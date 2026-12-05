-- Database for the playoff machine. Structure only: no league data belongs in Git.
-- Row level security is on with no policies, so the public API keys can read nothing.
-- The `league` Edge Function is the only reader.

create table public.teams (
  id text primary key,
  name text not null,
  manager text not null default ''
);

create table public.games (
  id text primary key,
  week int not null check (week between 1 and 17),
  team_a text not null references public.teams (id),
  team_b text not null references public.teams (id),
  status text not null default 'upcoming' check (status in ('upcoming', 'live', 'final')),
  score_a numeric(6, 2) not null default 0,
  score_b numeric(6, 2) not null default 0,
  -- While live: how much of each side's lineup has finished playing, in starters' worth (0 to 10).
  -- A fraction counts the players who have played by their projected points, not one apiece.
  done_a numeric(4, 2) check (done_a between 0 and 10),
  done_b numeric(4, 2) check (done_b between 0 and 10),
  -- Playoff weeks only, e.g. 'playoff-q1' or 'consolation-fifth'.
  slot text unique,
  check (team_a <> team_b)
);

create index games_team_a_idx on public.games (team_a);
create index games_team_b_idx on public.games (team_b);

create table public.trades (
  id text primary key,
  traded_on date not null,
  status text not null default 'completed' check (status in ('completed', 'vetoed')),
  -- [{"teamId": "t01", "receives": ["Player (POS, TEAM)", "Round 6 pick"]}, ...]
  sides jsonb not null
);

-- Small settings, such as 'updated_label'.
create table public.league_info (
  key text primary key,
  value jsonb not null
);

alter table public.teams enable row level security;
alter table public.games enable row level security;
alter table public.trades enable row level security;
alter table public.league_info enable row level security;

revoke all on public.teams, public.games, public.trades, public.league_info from anon, authenticated;
