-- Playoffs: creates next week's games from this week's results. Run it once the week is final.
-- Change the 16 on the next line to the week you are creating: 16 (semifinals and 5th place games) or 17 (finals).
-- It only adds games that are missing, and it adds nothing until every game it depends on is final.
with p as (select 16 as next),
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
on conflict do nothing
returning id, slot, team_a, team_b;
