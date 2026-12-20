r"""Daily NBA defense + positions + 3PM sim refresh, run from a home PC.

stats.nba.com times out from GitHub Actions runners (cloud IPs), so the
daily-stats workflow can't refresh team_defense_stats. Windows Task Scheduler
runs this every morning, before the workflow's freshness check:

    task "Prizm NBA defense refresh": <pythonw.exe> scripts\run_local_defense.py

pythonw.exe has no console, so no window pops up; the child scripts reuse it with
CREATE_NO_WINDOW and all output goes to the log.

Log: .logs\defense-refresh.log in the repo (gitignored). Not under AppData: this
Python is a packaged install and its AppData writes were not visible outside it.
"""
import os, subprocess, sys, uuid
from datetime import datetime, timezone

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pipeline.env import load_env_local  # noqa: E402
from pipeline.store import safe_store  # noqa: E402

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOG_DIR = os.path.join(REPO, '.logs')
STEPS = [
    ('team defense + DVP', ['fetch_nba_stats.py', '--defense-only']),
    ('player positions', ['fetch_player_positions.py']),
    # 3PM shot-chart sim also needs stats.nba.com (times out from GitHub). Runs
    # ~8am ET, after overnight props exist, so midday/pretip enrich pick it up.
    ('3pm sim', ['sim_3pm.py']),
    # WNBA team defense (also stats.nba.com). Only in WNBA season; see in_season().
    ('wnba defense', ['fetch_wnba_stats.py', '--defense-only']),
    ('freshness check', ['check_data_freshness.py']),
]


def in_season(label, today=None):
    """WNBA steps run May-Oct only (same window as the pipeline's wnba_offseason check)."""
    if not label.startswith('wnba'):
        return True
    return (today or datetime.now()).month in (5, 6, 7, 8, 9, 10)


def main():
    os.makedirs(LOG_DIR, exist_ok=True)
    load_env_local()
    store, run_id = safe_store(), str(uuid.uuid4())  # job_runs logging; optional
    worst = 0
    with open(os.path.join(LOG_DIR, 'defense-refresh.log'), 'a', encoding='utf-8') as log:
        log.write(f'[{datetime.now():%Y-%m-%dT%H:%M:%S}] start ({sys.executable})\n')
        for label, (script, *args) in STEPS:
            if not in_season(label):
                continue
            log.write(f'[{datetime.now():%Y-%m-%dT%H:%M:%S}] {label}\n'); log.flush()
            rid = store.start(run_id, 'pc', 'defense:' + label.replace(' ', '_'),
                              datetime.now().date().isoformat(), source='pc') if store else None
            r = subprocess.run([sys.executable, os.path.join(REPO, 'scripts', script), *args],
                               cwd=REPO, stdout=log, stderr=subprocess.STDOUT,
                               env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            log.write(f'[{datetime.now():%Y-%m-%dT%H:%M:%S}] {label} exit={r.returncode}\n'); log.flush()
            if store:
                store.finish(rid, status='ok' if r.returncode == 0 else 'failed',
                             finished_at=datetime.now(timezone.utc).isoformat(),
                             error=None if r.returncode == 0 else f'exit {r.returncode}')
            worst = max(worst, r.returncode)
    return worst


if __name__ == '__main__':
    sys.exit(main())
