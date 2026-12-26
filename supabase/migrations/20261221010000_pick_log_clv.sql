-- pick_log: each LOCK/PLAY pick frozen the first time enrich scores it, so its
-- line and price can later be compared with the closing line (closing line
-- value). prop_history can't do this: its rows are overwritten as lines move.
create table if not exists public.pick_log (
  game_date        date        not null,
  player_name      text        not null,
  stat_type        text        not null,
  direction        text        not null,
  line             numeric     not null,
  odds             integer,
  confidence_label text        not null,
  confidence_score integer,
  commence_time    timestamptz,
  first_seen_at    timestamptz not null default now(),
  primary key (game_date, player_name, stat_type, direction)
);
alter table public.pick_log enable row level security;
grant select, insert, update on public.pick_log to service_role;
grant select on public.pick_log to anon, authenticated;
create policy "pick_log read" on public.pick_log for select using (true);

-- Closing line value for logged picks since `since`. Close = the last
-- prop_history row for the same player/stat/side that day, taken after the pick.
--   toward / against: the line moved in / against the pick's favor
--   price_shift_pts: same line, change in the pick side's implied probability
--                    (positive = the price got more expensive = beat the close)
create or replace function public.pick_clv(since date)
returns table (label text, n bigint, toward bigint, against bigint, same_line bigint,
               price_shift_pts numeric, graded bigint, hits bigint, profit numeric)
language sql stable set search_path = public as $$
  with c as (
    select distinct on (game_date, player_name, stat_type, direction)
      game_date, player_name, stat_type, direction, line cl, odds co, cached_at
    from prop_history where game_date >= since
    order by game_date, player_name, stat_type, direction, cached_at desc
  ), j as (
    select p.*, c.cl, c.co, g.hit,
      case when c.cl = p.line then 0 when (p.direction = 'over') = (c.cl > p.line) then 1 else -1 end mv
    from pick_log p
    join c using (game_date, player_name, stat_type, direction)
    left join prop_grades g using (game_date, player_name, stat_type, line, direction)
    where p.game_date >= since and c.cached_at >= p.first_seen_at
  ), ip as (
    select *,
      case when odds is null then null when odds < 0 then -odds / (100.0 - odds) else 100.0 / (odds + 100) end p_pick,
      case when co is null then null when co < 0 then -co / (100.0 - co) else 100.0 / (co + 100) end p_close
    from j
  )
  select coalesce(confidence_label, 'ALL'), count(*),
    count(*) filter (where mv = 1), count(*) filter (where mv = -1), count(*) filter (where mv = 0),
    round(avg((p_close - p_pick) * 100) filter (where mv = 0), 2),
    count(hit), count(*) filter (where hit),
    round(sum(case when hit is null or odds is null then 0 when hit then
      (case when odds < 0 then 100.0 / abs(odds) else odds / 100.0 end) else -1 end)::numeric, 2)
  from ip
  group by rollup (confidence_label)
$$;
revoke all on function public.pick_clv(date) from public, anon, authenticated;
grant execute on function public.pick_clv(date) to service_role;
