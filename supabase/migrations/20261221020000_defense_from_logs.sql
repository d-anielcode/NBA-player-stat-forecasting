-- Fallback for team_defense_stats when stats.nba.com is unreachable (it refused or
-- timed out on most days Oct 30 – Dec 19 2026, leaving ranks ~52 days stale).
-- Rebuilds the allowed-stat ranks (season + last 15 games) from ESPN box scores in
-- player_game_logs. Validated 2026-12-20 against a fresh stats.nba.com pull: every
-- team within 1-2 ranks. Pace is left as is (box scores lack possessions).
-- Only runs when the newest row is older than stale_hours, so it never overwrites
-- fresh stats.nba.com data. Returns the number of teams updated (0 = skipped).
alter table public.team_defense_stats add column if not exists source text default 'stats.nba.com';

create or replace function public.refresh_team_defense_from_logs(stale_hours int default 36)
returns int
language plpgsql
set search_path = public
as $$
declare
  season_start date := make_date(
    case when extract(month from now() at time zone 'America/New_York') >= 10
         then extract(year from now() at time zone 'America/New_York')::int
         else extract(year from now() at time zone 'America/New_York')::int - 1 end, 10, 1);
  n int;
begin
  if exists (select 1 from team_defense_stats where fetched_at > now() - make_interval(hours => stale_hours)) then
    return 0;
  end if;

  with g as (
    select game_date, split_part(matchup, ' ', 3) opp,
      sum(points) pts, sum(rebounds) reb, sum(assists) ast, sum(blocks) blk, sum(steals) stl, sum(fg3m) fg3m
    from player_game_logs where game_date >= season_start::text
    group by 1, 2
  ), a as (
    select case opp when 'SA' then 'SAS' when 'NY' then 'NYK' when 'GS' then 'GSW' when 'WSH' then 'WAS'
                    when 'UTAH' then 'UTA' when 'NO' then 'NOP' else opp end def,
      g.*, row_number() over (partition by opp order by game_date desc) rn
    from g
  ), s as (
    select def,
      avg(pts) pts, avg(reb) reb, avg(ast) ast, avg(blk) blk, avg(stl) stl, avg(fg3m) fg3m,
      avg(pts) filter (where rn <= 15) pts15, avg(reb) filter (where rn <= 15) reb15, avg(ast) filter (where rn <= 15) ast15,
      avg(blk) filter (where rn <= 15) blk15, avg(stl) filter (where rn <= 15) stl15, avg(fg3m) filter (where rn <= 15) fg3m15
    from a group by def having count(*) >= 5
  ), r as (
    -- Rank 1 = allowed the fewest (stats.nba.com OPP_*_RANK convention).
    select def,
      rank() over (order by pts) pts_rank, rank() over (order by reb) reb_rank, rank() over (order by ast) ast_rank,
      rank() over (order by blk) blk_rank, rank() over (order by stl) stl_rank, rank() over (order by fg3m) fg3m_rank,
      rank() over (order by pts15) pts_rank_l15, rank() over (order by reb15) reb_rank_l15, rank() over (order by ast15) ast_rank_l15,
      rank() over (order by blk15) blk_rank_l15, rank() over (order by stl15) stl_rank_l15, rank() over (order by fg3m15) fg3m_rank_l15
    from s
  )
  update team_defense_stats t set
    pts_rank = r.pts_rank, reb_rank = r.reb_rank, ast_rank = r.ast_rank,
    blk_rank = r.blk_rank, stl_rank = r.stl_rank, fg3m_rank = r.fg3m_rank,
    pts_rank_l15 = r.pts_rank_l15, reb_rank_l15 = r.reb_rank_l15, ast_rank_l15 = r.ast_rank_l15,
    blk_rank_l15 = r.blk_rank_l15, stl_rank_l15 = r.stl_rank_l15, fg3m_rank_l15 = r.fg3m_rank_l15,
    fetched_at = now(), source = 'espn box scores'
  from r where t.team_abbreviation = r.def;
  get diagnostics n = row_count;
  return n;
end
$$;

revoke all on function public.refresh_team_defense_from_logs(int) from public, anon, authenticated;
grant execute on function public.refresh_team_defense_from_logs(int) to service_role;
