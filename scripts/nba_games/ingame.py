"""Minute-by-minute Kalshi winner prices during NBA games, lined up with the score and clock.

    py -3.14 scripts/nba_games/ingame.py     # download (about 30 minutes, then cached)
"""
from __future__ import annotations

import pickle
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contracts as kalshi  # noqa: E402
import games  # noqa: E402
import margins  # noqa: E402

SUMMARY = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary'
HOURS = 4


def plays(game_id: str) -> list[tuple]:
    """(unix time, seconds left in regulation or overtime, period, home score, away score) for every timed play."""
    out = []
    for p in games.get(SUMMARY, event=game_id).get('plays', []):
        if not p.get('wallclock') or 'homeScore' not in p:
            continue
        clock, per = p['clock']['displayValue'], p['period']['number']
        mm, ss = clock.split(':') if ':' in clock else (0, clock)
        left = int(mm) * 60 + float(ss) + max(4 - per, 0) * 720
        out.append([pd.Timestamp(p['wallclock']).timestamp(), left, per, p['homeScore'], p['awayScore']])
    # Plays come in game order; one corrected later carries a late timestamp, so none may be later than its successor.
    for i in range(len(out) - 2, -1, -1):
        out[i][0] = min(out[i][0], out[i + 1][0])
    return [tuple(x) for x in out]


def fill_plays(ids: list[str]) -> dict:
    file = games.CACHE / 'plays.pkl'
    have = pickle.loads(file.read_bytes()) if file.exists() else {}
    todo = [i for i in ids if i not in have]
    for s in range(0, len(todo), 200):
        with ThreadPoolExecutor(4) as pool:
            have.update(zip(todo[s:s + 200], pool.map(plays, todo[s:s + 200])))
        file.write_bytes(pickle.dumps(have))
        print('  plays', s + len(todo[s:s + 200]), 'of', len(todo), flush=True)
    return have


def fill_prices(rows: pd.DataFrame) -> dict:
    """ticker -> [(unix minute end, yes bid, yes ask, contracts traded)] from ten minutes before tip on."""
    file = kalshi.CACHE / 'ingame.pkl'
    have = pickle.loads(file.read_bytes()) if file.exists() else {}
    todo = rows[~rows['ticker'].isin(have)]
    val = lambda c, k: (lambda v: None if v is None else float(v))((c.get(k) or {}).get('close_dollars', (c.get(k) or {}).get('close')))  # noqa: E731
    with requests.Session() as s:
        for n, r in enumerate(todo.itertuples(), 1):
            path = f'/historical/markets/{r.ticker}/candlesticks' if r.source == 'hist' else f'/series/{r.series}/markets/{r.ticker}/candlesticks'
            d = kalshi.get(s, path, start_ts=r.tip - 600, end_ts=r.tip + HOURS * 3600, period_interval=1)
            have[r.ticker] = [(c['end_period_ts'], val(c, 'yes_bid'), val(c, 'yes_ask'), float(c.get('volume_fp', c.get('volume')) or 0)) for c in d.get('candlesticks', [])]
            if n % 200 == 0 or n == len(todo):
                file.write_bytes(pickle.dumps(have))
                print('  prices', n, 'of', len(todo), flush=True)
    return have


def download() -> tuple[pd.DataFrame, dict, dict]:
    """The home side's winner contract for each game, its live prices, and the plays."""
    m = margins.prepare()
    with requests.Session() as s:
        j, _ = kalshi.join([c for c in kalshi.contracts(s) if c['kind'] == 'GAME'], m[m['season'] >= 2024])
    j = j[(j['side'] == 'home') & j['result'].isin(['yes', 'no'])].drop_duplicates('i').reset_index(drop=True)
    g = m.loc[j['i']].reset_index(drop=True)
    for c in ('id', 'day', 'season', 'type', 'home', 'away', 'spread', 'hml', 'aml', 'total', 'margin'):
        j[c] = g[c]
    j['tip'] = (g['tip'] - pd.Timestamp(0, tz='UTC')).dt.total_seconds().astype(int)
    p0 = pd.Series(np.nan, j.index)
    for s in j['season'].unique():
        k = j['season'] == s
        p0[k] = margins.chance(margins.inputs(j[k]), 0, margins.fit(m[m['season'] < s]))
    return j.assign(p0=p0), fill_prices(j), fill_plays(j['id'].tolist())


if __name__ == '__main__':
    t = time.time()
    j, c, p = download()
    print(len(j), 'games', j.groupby('season').size().to_dict(), 'with prices', sum(len(c[t]) > 60 for t in j['ticker']), 'with plays', sum(len(p[i]) > 200 for i in j['id']), round(time.time() - t), 's')
