-- Results at real odds, by direction and confidence-score bucket, for graded
-- props since `since`. Joins each grade to its last snapshotted price in
-- prop_history (odds clamped to -500..+500, same sanity rule as lib/ev.ts).
-- Called once per night by /api/performance-snapshot (service role).
create or replace function public.prop_roi_by_bucket(since date)
returns table (direction text, bucket text, n bigint, hits bigint, profit numeric)
language sql
stable
set search_path = public
as $$
  with h as (
    select distinct on (game_date, player_name, stat_type, line, direction)
      game_date, player_name, stat_type, line, direction, odds
    from prop_history
    where game_date >= since and odds between -500 and 500 and odds <> 0
    order by game_date, player_name, stat_type, line, direction, cached_at desc
  ), g as (
    select g.direction, g.confidence_score as s, g.hit,
      case when h.odds < 0 then 100.0 / abs(h.odds) else h.odds / 100.0 end as win_mult
    from prop_grades g
    join h using (game_date, player_name, stat_type, line, direction)
    where g.game_date >= since and g.hit is not null and g.confidence_score is not null
  )
  select direction,
    case when s >= 65 then '65+' when s >= 55 then '55-64' else 'under 55' end as bucket,
    count(*) as n,
    count(*) filter (where hit) as hits,
    round(sum(case when hit then win_mult else -1 end)::numeric, 2) as profit
  from g
  group by 1, 2
$$;

revoke all on function public.prop_roi_by_bucket(date) from public, anon, authenticated;
grant execute on function public.prop_roi_by_bucket(date) to service_role;
