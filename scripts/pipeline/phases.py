from pipeline.steps import Step

R, S = 'results', 'slate'

PHASES = {
    'overnight': [
        Step('gamelogs', R, 'http', '/api/gamelogs?days=3', -1, critical=True),
        Step('grade', R, 'http', '/api/grade', -1, critical=True, readiness='logs_ready'),
        # WNBA box scores come from ESPN (stats.nba.com times out from GitHub runners).
        Step('gamelogs_wnba', R, 'http', '/api/gamelogs/wnba?days=3', -1, skip_if='wnba_offseason'),
        Step('grade_wnba', R, 'http', '/api/grade/wnba', -1, skip_if='wnba_offseason'),
        Step('feed_grade', R, 'http', '/api/feed/grade', -1),
        Step('results', R, 'http', '/api/results?force=true', -1, coverage='results_present'),
        Step('seasonstats', R, 'http', '/api/seasonstats', -1),
        Step('perf_snapshot', R, 'http', '/api/performance-snapshot', -1),
        Step('props', S, 'http', '/api/props?refresh=true', 0, critical=True),
        Step('props_wnba', S, 'http', '/api/props/wnba?refresh=true', 0, skip_if='wnba_offseason'),
        # sim_3pm runs on the user's PC (scripts/run_local_defense.py): its
        # stats.nba.com shot-chart calls time out from GitHub runners.
        Step('enrich', S, 'http', '/api/enrich?force=true', 0, critical=True, coverage='enrich_coverage_early'),
        Step('streak', S, 'http', '/api/feed/generate/streak', 0, coverage='picks_saved'),
        Step('parlay', S, 'http', '/api/feed/generate/parlay', 0, coverage='picks_saved'),
        Step('kalshi_settle', 'kalshi', 'python', 'kalshi_settle.py', -1),
        Step('kalshi_pocket_grade', 'kalshi', 'python', 'kalshi_pocket_grade.py', -1),
        Step('kalshi_model_grade', 'kalshi', 'python', 'kalshi_model_grade.py', -1),
        Step('kalshi_maker_settle', 'kalshi', 'python', 'kalshi_maker_settle.py', -1),
        Step('defense_fresh', 'checks', 'check', 'defense_fresh', 0),
        Step('db_size', 'checks', 'check', 'db_size', 0),
    ],
    'midday': [
        Step('props', S, 'http', '/api/props?refresh=true', 0, critical=True),
        Step('enrich', S, 'http', '/api/enrich?force=true', 0, critical=True, coverage='enrich_coverage'),
        # Swaps only parlays whose legs changed; builds the card if there isn't one yet.
        Step('parlay_pass2', S, 'http', '/api/feed/generate/parlay', 0, coverage='picks_saved'),
        Step('kalshi_ingest', 'kalshi', 'python', 'kalshi_ingest.py', 0),
    ],
    # Backup for the Vercel crons (/api/slate-refresh?before=180), which log the same
    # phase and close this gate when they have already run.
    'pretip': [
        Step('lineups', S, 'http', '/api/lineups/fetch', 0),
        Step('props', S, 'http', '/api/props?refresh=true', 0, critical=True),
        Step('enrich', S, 'http', '/api/enrich?force=true', 0, critical=True, coverage='enrich_coverage'),
        Step('snapshot', S, 'http', '/api/props/snapshot', 0),
        Step('kalshi_ingest', 'kalshi', 'python', 'kalshi_ingest.py', 0),
    ],
    # Every 15 min through the evening (kalshi-live.yml). Not gated like pretip: the
    # pocket scan must see every game in the 30 min before its own tip.
    'kalshi_live': [
        Step('kalshi_ingest', 'kalshi', 'python', 'kalshi_ingest.py', 0),
        Step('kalshi_model_rungs', 'kalshi', 'python', 'kalshi_model_rungs.py', 0),
        Step('kalshi_model_log', 'kalshi', 'http', '/api/markets/model-picks/log', 0),
        Step('kalshi_pocket_scan', 'kalshi', 'python', 'kalshi_pocket_scan.py', 0),
    ],
    'weekly': [
        Step('player_bias', 'weekly', 'http', '/api/player-bias?action=analyze', 0),
        Step('opponent_leaks', 'weekly', 'http', '/api/opponent-leaks?action=analyze', 0),
        Step('kalshi_study', 'kalshi', 'python', 'kalshi_study.py', 0),
    ],
}
