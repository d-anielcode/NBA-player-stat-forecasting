"""Pure readiness / coverage / gate checks. Each coverage check returns None when OK,
or a short failure message."""
from datetime import datetime, timedelta

MAX_UNRESOLVED_TEAM_SHARE = 0.05
MIN_SPREAD_SHARE = 0.80
DEFENSE_MAX_AGE = timedelta(hours=48)
PRETIP_LEAD = timedelta(minutes=75)
DB_LIMIT_BYTES = 500 * 1024 * 1024         # Supabase free tier
DB_WARN_BYTES = int(DB_LIMIT_BYTES * 0.85)  # fail the run (GitHub emails) well before the cap


def enrich_coverage(resp, games_today, require_spreads=True):
    """require_spreads=False for the overnight run: ESPN posts game odds later in the
    morning, so spreads are only required from midday on."""
    if games_today <= 0:
        return None
    if (resp.get('enriched') or 0) <= 0:
        return 'enriched 0 props on a game day'
    ts = resp.get('teamSources') or {}
    total = sum(ts.get(k, 0) for k in ('roster', 'logs', 'none'))
    if total and ts.get('none', 0) / total > MAX_UNRESOLVED_TEAM_SHARE:
        return f"team unresolved for {ts.get('none')}/{total} players"
    # espnSpreadsMatched = prop games that actually found a spread. The raw
    # espnSpreadsLoaded also counts other dates' games, so it can pass while
    # tonight's games have none. Fall back to it for older responses.
    matched = resp.get('espnSpreadsMatched')
    spreads = matched if matched is not None else (resp.get('espnSpreadsLoaded') or 0)
    if require_spreads and spreads < MIN_SPREAD_SHARE * games_today:
        return f'spread loaded for {spreads}/{games_today} games'
    return None


def picks_saved(resp, games_today):
    """The parlay and daily-pick routes answer 200 even when they save nothing. From
    2026-11 to 2026-12 they counted scored props by UTC day, found 0 on most weeknights,
    and the run stayed green. Zero scored props on a game day is a failure; scored props
    but no qualifying combination is a normal light slate."""
    if games_today <= 0 or resp.get('saved') or resp.get('kept') or resp.get('updated') or resp.get('added'):
        return None
    if not resp.get('scoredCount'):
        return 'no scored LOCK/PLAY props found on a game day, so no picks were saved'
    return None


def results_present(had_games, grades, results):
    if not had_games:
        return None
    if grades <= 0:
        return 'no prop grades for yesterday'
    if results <= 0:
        return 'no prop results for yesterday'
    return None


def _nba_regular_season(now):
    m, d = now.month, now.day
    return m in (11, 12, 1, 2, 3) or (m == 10 and d >= 20) or (m == 4 and d <= 20)


def defense_fresh(newest_fetched_at, now):
    if not newest_fetched_at:
        return 'no defense data'
    if not _nba_regular_season(now):
        return None
    ts = datetime.fromisoformat(newest_fetched_at.replace('Z', '+00:00'))
    if now - ts > DEFENSE_MAX_AGE:
        return f'defense data {(now - ts).total_seconds() / 3600:.0f}h old'
    return None


def in_pretip_window(first_tip, now, already_ok):
    if already_ok or first_tip is None:
        return False
    lead = first_tip - now
    return timedelta(0) < lead <= PRETIP_LEAD


def logs_ready(history_rows, log_rows):
    return history_rows == 0 or log_rows > 0


def wnba_offseason(now):
    return now.month not in (5, 6, 7, 8, 9, 10)


def db_size(size_bytes):
    """None when under the warning line or the size is unknown."""
    if not size_bytes or size_bytes < DB_WARN_BYTES:
        return None
    mb = size_bytes / (1024 * 1024)
    return f'database {mb:.0f} MB of the {DB_LIMIT_BYTES // (1024 * 1024)} MB free-tier limit; prune prop_history or old reasons'
