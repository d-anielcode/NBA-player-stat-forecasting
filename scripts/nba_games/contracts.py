"""Settled Kalshi NBA winner, spread and total contracts, and what they cost just before tip-off.

    py -3.14 scripts/nba_games/contracts.py     # download or update (kept in scripts/data/nba_cache/kalshi)
"""
from __future__ import annotations

import gzip
import json
import pickle
import re
import sys
import time
from pathlib import Path

import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.append(str(Path(__file__).resolve().parents[1] / 'soccer'))
from kalshi import KEEP, event_day, get  # noqa: E402
from kalshi_edges.teams import canon, spellings, ticker_teams  # noqa: E402

CACHE = Path(__file__).resolve().parents[1] / 'data' / 'nba_cache' / 'kalshi'
KINDS = ('GAME', 'SPREAD', 'TOTAL')


def contracts(sess: requests.Session) -> list[dict]:
    CACHE.mkdir(parents=True, exist_ok=True)
    rows = {}
    for kind in KINDS:
        for source, path, extra in (('hist', '/historical/markets', {}), ('live', '/markets', {'status': 'settled'})):
            file = CACHE / f'{kind}_{source}.json.gz'
            if not file.exists() or time.time() - file.stat().st_mtime > 86_400:
                out, cursor = [], None
                while True:
                    d = get(sess, path, series_ticker=f'KXNBA{kind}', limit=1000, **extra, **({'cursor': cursor} if cursor else {}))
                    out += [{k: m.get(k) for k in KEEP} for m in d.get('markets', [])]
                    cursor = d.get('cursor')
                    if not cursor or not d.get('markets'):
                        break
                with gzip.open(file, 'wt', encoding='utf-8') as f:
                    json.dump(out, f)
            with gzip.open(file, 'rt', encoding='utf-8') as f:
                for m in json.load(f):
                    rows.setdefault(m['ticker'], dict(m, kind=kind, source=source, series=f'KXNBA{kind}'))
    return list(rows.values())


def join(ms: list[dict], games: pd.DataFrame) -> tuple[pd.DataFrame, set]:
    """One row per contract with its game (index in `games`) and side; also the events with no game."""
    by = {}
    for r in games[['day', 'home', 'away']].itertuples():
        for a in spellings(r.away):
            for h in spellings(r.home):
                by[(r.day, a + h)] = (r.Index, r.home, r.away)
    out, lost = [], set()
    for m in ms:
        teams, day = ticker_teams(m['ticker']), event_day(m['event_ticker'])
        hit = by.get((day, teams))
        if hit is None:
            lost.add(m['event_ticker'].split('-', 1)[1])
            continue
        i, home, away = hit
        side = None
        if m['kind'] != 'TOTAL':
            code = canon(re.sub(r'\d+$', '', m['ticker'].rsplit('-', 1)[1]))
            side = 'home' if code == home else 'away' if code == away else None
            if side is None:
                continue
        out.append(dict(m, i=i, side=side))
    return pd.DataFrame(out), lost


def add_prices(rows: pd.DataFrame, minutes: int = 65) -> dict:
    """ticker -> [(minutes before tip, yes bid, yes ask)] by the minute, oldest first. `rows` needs ticker, series, source, tip (unix)."""
    file = CACHE / 'minutes.pkl'
    have = pickle.loads(file.read_bytes()) if file.exists() else {}
    todo = rows[~rows['ticker'].isin(have)]
    print(f'{len(rows)} contracts, {len(todo)} prices to download', flush=True)

    def val(c, side):
        v = (c.get(side) or {}).get('close_dollars', (c.get(side) or {}).get('close'))
        return None if v is None else float(v)

    def keep(r, candles):
        have[r.ticker] = [((r.tip - c['end_period_ts']) // 60, val(c, 'yes_bid'), val(c, 'yes_ask')) for c in candles if c['end_period_ts'] <= r.tip]
    with requests.Session() as sess:
        # Recent contracts can be asked for many at a time.
        live = todo[todo['source'] == 'live']
        for tip, g in live.groupby('tip'):
            g = list(g.itertuples())
            for a in range(0, len(g), 50):
                d = get(sess, '/markets/candlesticks', market_tickers=','.join(r.ticker for r in g[a:a + 50]), start_ts=int(tip) - minutes * 60, end_ts=int(tip), period_interval=1)
                by = {x['market_ticker']: x['candlesticks'] for x in d.get('markets', [])}
                for r in g[a:a + 50]:
                    keep(r, by.get(r.ticker, []))
                time.sleep(.3)
        file.write_bytes(pickle.dumps(have))
        print('  recent ones done', flush=True)
        for n, r in enumerate(todo[todo['source'] == 'hist'].itertuples(), 1):
            keep(r, get(sess, f'/historical/markets/{r.ticker}/candlesticks', start_ts=r.tip - minutes * 60, end_ts=r.tip, period_interval=1).get('candlesticks', []))
            if n % 500 == 0:
                file.write_bytes(pickle.dumps(have))
                print(f'  {n}', flush=True)
        file.write_bytes(pickle.dumps(have))
    return have


if __name__ == '__main__':
    with requests.Session() as s:
        ms = contracts(s)
    d = pd.DataFrame(ms)
    d['day'] = d['event_ticker'].map(event_day)
    print(d.groupby(['kind', 'source']).agg(n=('ticker', 'size'), games=('event_ticker', 'nunique'), first=('day', 'min'), last=('day', 'max')).to_string())
    print(d.groupby('kind').head(2)[['ticker', 'title', 'yes_sub_title', 'floor_strike', 'result', 'open_time']].to_string())
