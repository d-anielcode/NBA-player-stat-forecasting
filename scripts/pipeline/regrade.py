"""python -m pipeline.regrade --from YYYY-MM-DD --to YYYY-MM-DD

Re-grade past days from prop_history and the stored box scores, then rebuild the daily
results and the performance snapshot. Safe to repeat: every write is an upsert."""
import argparse
import sys
from datetime import date, timedelta


def days(start, end):
    a, b = date.fromisoformat(start), date.fromisoformat(end)
    return [(a + timedelta(days=i)).isoformat() for i in range((b - a).days + 1)]


def regrade(http, start, end):
    """Returns the list of failures (empty when every day worked)."""
    failures = []
    for d in days(start, end):
        for path in (f'/api/grade?date={d}', f'/api/results?force=true&date={d}'):
            try:
                status, body = http.get(path)
            except Exception as e:  # noqa: BLE001 - keep going, report at the end
                status, body = None, {'error': f'{type(e).__name__}: {e}'}
            body = body or {}
            if status != 200 or body.get('error') or body.get('errors'):
                failures.append(f'{path}: {status} {body.get("error") or body.get("errors")}')
            print(path, status, {k: v for k, v in body.items() if k in ('graded', 'dnp', 'upserted', 'evaluated', 'message', 'error')},
                  flush=True)
    status, body = http.get('/api/performance-snapshot')
    print('/api/performance-snapshot', status, body)
    if status != 200:
        failures.append(f'/api/performance-snapshot: {status}')
    return failures


def main(argv=None):
    from pipeline.http import VercelClient
    ap = argparse.ArgumentParser()
    ap.add_argument('--from', dest='start', required=True)
    ap.add_argument('--to', dest='end', required=True)
    a = ap.parse_args(argv)
    failures = regrade(VercelClient(), a.start, a.end)
    for f in failures:
        print('FAILED', f)
    return 1 if failures else 0


if __name__ == '__main__':
    sys.exit(main())
