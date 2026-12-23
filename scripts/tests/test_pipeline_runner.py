from datetime import datetime, timedelta, timezone
from pipeline.runner import run_phase

NOW = datetime(2026, 11, 3, 14, 0, tzinfo=timezone.utc)   # 09:00 ET Nov 3


class FakeStore:
    def __init__(self, **lookups):
        self.rows, self.lookups, self.write_errors = {}, lookups, 0
    def start(self, run_id, phase, step, game_date, source='github'):
        rid = len(self.rows) + 1
        self.rows[rid] = {'phase': phase, 'step': step, 'game_date': game_date, 'status': 'running'}
        return rid
    def finish(self, rid, **f):
        self.rows[rid].update(f)
    def __getattr__(self, name):
        v = self.__dict__['lookups'].get(name, 0)
        return (lambda *a, **k: v(*a) if callable(v) else v)
    def status(self, step):
        return [r['status'] for r in self.rows.values() if r['step'] == step]


class FakeHttp:
    def __init__(self, responses=None):
        self.calls, self.responses = [], responses or {}
    def get(self, path):
        self.calls.append(path)
        r = self.responses.get(path.split('?')[0], (200, {}))
        if callable(r):
            return r()
        if isinstance(r, Exception):
            raise r
        return r


def run(phase='overnight', http=None, store=None, **kw):
    return run_phase(phase, now=NOW, http=http or FakeHttp(), store=store or FakeStore(),
                     sleep=lambda s: None, python=lambda script: 0, **kw)


def test_overnight_runs_every_step_in_order():
    http, store = FakeHttp(), FakeStore(newest_defense=NOW.isoformat())
    assert run(http=http, store=store) == 0
    assert http.calls[0] == '/api/gamelogs?days=3'
    assert http.calls.index('/api/props?refresh=true') > http.calls.index('/api/performance-snapshot')
    assert store.status('grade_wnba') == ['skipped']        # November -> WNBA offseason
    assert store.status('defense_fresh') == ['ok']


def test_missing_defense_data_fails_run():
    store = FakeStore()
    assert run(store=store) == 1
    assert store.status('defense_fresh') == ['failed']


def test_dates_per_chain():
    store = FakeStore(newest_defense=NOW.isoformat())
    run(store=store)
    by = {r['step']: r['game_date'] for r in store.rows.values()}
    assert by['gamelogs'] == '2026-11-02' and by['props'] == '2026-11-03'


def test_critical_failure_skips_rest_of_chain_but_not_other_chain():
    http = FakeHttp({'/api/grade': (500, {'error': 'x'})})
    store = FakeStore(newest_defense=NOW.isoformat())
    assert run(http=http, store=store) == 1
    assert store.status('grade') == ['failed']
    assert store.status('results') == ['skipped']
    assert store.status('props') == ['ok']                   # slate chain still runs


def test_retries_5xx_then_succeeds_no_retry_on_4xx():
    seq = iter([(502, {}), (200, {})])
    http = FakeHttp({'/api/seasonstats': lambda: next(seq), '/api/feed/grade': (401, {})})
    store = FakeStore(newest_defense=NOW.isoformat())
    run(http=http, store=store)
    assert http.calls.count('/api/seasonstats') == 2
    assert http.calls.count('/api/feed/grade') == 1
    assert store.status('seasonstats') == ['ok'] and store.status('feed_grade') == ['failed']


def test_waits_for_logs_then_fails_after_three_refetches():
    store = FakeStore(history_rows=500, log_rows=0, newest_defense=NOW.isoformat())
    http = FakeHttp()
    assert run(http=http, store=store) == 1
    assert http.calls.count('/api/gamelogs?days=3') == 4       # initial + 3 re-fetches
    assert store.status('grade') == ['failed']


def test_enrich_coverage_failure_fails_run():
    http = FakeHttp({'/api/enrich': (200, {'enriched': 0})})
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    assert run(http=http, store=store) == 1
    assert store.status('enrich') == ['failed']
    assert store.status('streak') == ['skipped']              # enrich is critical


def test_pretip_gate_skips_outside_window():
    store, http = FakeStore(first_tip=(NOW + timedelta(hours=5)).isoformat()), FakeHttp()
    assert run('pretip', http=http, store=store) == 0
    assert http.calls == [] and store.status('gate') == ['skipped']


def test_pretip_runs_inside_window():
    store, http = FakeStore(first_tip=(NOW + timedelta(minutes=60)).isoformat(), games_on=0), FakeHttp()
    assert run('pretip', http=http, store=store) == 0
    assert http.calls[0] == '/api/lineups/fetch' and store.status('snapshot') == ['ok']


def test_kalshi_live_not_gated_by_pretip_window():
    # first tip 5h away and pretip already ok today: pretip would skip, kalshi_live must still run
    ran = []
    store = FakeStore(first_tip=(NOW + timedelta(hours=5)).isoformat(), phase_ok_on=True)
    assert run_phase('kalshi_live', now=NOW, http=FakeHttp(), store=store, sleep=lambda s: None,
                     python=lambda script: ran.append(script) or 0) == 0
    assert ran == ['kalshi_ingest.py', 'kalshi_model_rungs.py', 'kalshi_pocket_scan.py']
    assert store.status('gate') == [] and store.status('kalshi_pocket_scan') == ['ok']


def test_dry_run_calls_nothing():
    http = FakeHttp()
    assert run(http=http, dry_run=True) == 0
    assert http.calls == []


def test_overnight_enrich_ok_without_spreads_but_midday_needs_them():
    body = {'enriched': 300, 'teamSources': {'roster': 100, 'logs': 0, 'none': 0}, 'espnSpreadsLoaded': 0}
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    run(http=FakeHttp({'/api/enrich': (200, body)}), store=store)
    assert store.status('enrich') == ['ok']
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    assert run('midday', http=FakeHttp({'/api/enrich': (200, body)}), store=store) == 1
    assert store.status('enrich') == ['failed']


def test_enrich_waits_and_retries_when_lock_is_held():
    good = {'enriched': 300, 'teamSources': {'roster': 100, 'logs': 0, 'none': 0}, 'espnSpreadsMatched': 8}
    replies = iter([(200, {'message': 'Enrichment already in progress', 'skipped': True}), (200, good)])
    http = FakeHttp({'/api/enrich': lambda: next(replies), '/api/feed/generate/parlay': (200, {'kept': 4})})
    waits = []
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    rc = run_phase('midday', now=NOW, http=http, store=store, sleep=waits.append, python=lambda s: 0)
    assert rc == 0
    assert store.status('enrich') == ['ok']
    assert http.calls.count('/api/enrich?force=true') == 2
    assert 90 in waits


def test_enrich_fails_if_lock_never_frees():
    busy = (200, {'message': 'Enrichment already in progress', 'skipped': True})
    http = FakeHttp({'/api/enrich': busy})
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    assert run('midday', http=http, store=store) == 1
    assert http.calls.count('/api/enrich?force=true') == 4    # first try + 3 lock retries
    assert store.status('enrich') == ['failed']


def test_db_size_check_fails_run_when_near_limit():
    store = FakeStore(newest_defense=NOW.isoformat(), db_size_bytes=450 * 1024 * 1024)
    assert run(store=store) == 1
    assert store.status('db_size') == ['failed']


def test_stale_defense_is_rebuilt_from_box_scores_before_check():
    from datetime import timedelta
    state = {'newest': (NOW - timedelta(days=30)).isoformat(), 'rebuilt': 0}
    def rebuild():
        state['rebuilt'] += 1
        state['newest'] = NOW.isoformat()
        return 30
    store = FakeStore(newest_defense=lambda: state['newest'], refresh_defense_from_logs=rebuild)
    run(store=store)
    assert state['rebuilt'] == 1
    assert store.status('defense_fresh') == ['ok']


def test_game_day_without_saved_picks_fails_run():
    # Regression: the routes answered 200 "Not enough scored props" on most weeknights.
    enriched = {'enriched': 300, 'teamSources': {'roster': 100, 'logs': 0, 'none': 0}}
    empty = (200, {'message': 'Not enough scored props', 'scoredCount': 0})
    http = FakeHttp({'/api/enrich': (200, enriched), '/api/feed/generate/parlay': empty,
                     '/api/feed/generate/streak': (200, {'saved': 1})})
    store = FakeStore(games_on=8, newest_defense=NOW.isoformat())
    assert run(http=http, store=store) == 1
    assert store.status('parlay') == ['failed'] and store.status('streak') == ['ok']


def test_games_on_reads_past_the_row_cap(monkeypatch):
    from pipeline import store as st
    rows = [{'game_id': f'g{i // 300}'} for i in range(1500)]
    class R:
        def __init__(self, body): self.body = body
        def raise_for_status(self): pass
        def json(self): return self.body
    def fake_get(url, **k):
        off = int(url.split('offset=')[1])
        return R(rows[off:off + 1000])
    monkeypatch.setattr(st.requests, 'get', fake_get)
    assert st.Store('http://x', 'k').games_on('2026-12-23') == 5


def test_regrade_covers_each_day_and_reports_failures():
    from pipeline.regrade import regrade
    http = FakeHttp({'/api/results': (500, {'error': 'boom'})})
    failures = regrade(http, '2026-11-30', '2026-12-01')
    assert http.calls == ['/api/grade?date=2026-11-30', '/api/results?force=true&date=2026-11-30',
                          '/api/grade?date=2026-12-01', '/api/results?force=true&date=2026-12-01',
                          '/api/performance-snapshot']
    assert len(failures) == 2
