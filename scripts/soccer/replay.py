"""Replay the pick rule (picks.py) at the prices Kalshi really showed an hour before kickoff.

    py -3.14 scripts/soccer/replay.py    # first run downloads prices: 2 hours or so, then cached

The rule was chosen on games before SEALED and run once on the games after it.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features as F  # noqa: E402
import kalshi  # noqa: E402
import model  # noqa: E402
import picks as rule  # noqa: E402

SEALED = pd.Timestamp('2026-11-01')
ENTRY_MIN, STALE_MIN = 60, 360


def contracts() -> pd.DataFrame:
    m = model.prepare()
    m = m[m['season'] >= 2024]
    leagues = set(m['league'])
    j, _ = kalshi.join([c for c in kalshi.markets(requests.Session()) if c['league'] in leagues], m)
    j = j[j['result'].isin(['yes', 'no'])].reset_index(drop=True)
    g = m.loc[j['i']].reset_index(drop=True)
    clock = g['date'].dt.strftime('%Y-%m-%d ') + g['time'].where(g['time'].str.match(r'^\d\d:\d\d$'), '12:00')
    epoch = lambda t: (t.dt.tz_convert('UTC').dt.tz_localize(None) - pd.Timestamp(0)).dt.total_seconds()  # noqa: E731
    j['kick'] = epoch(pd.to_datetime(clock).dt.tz_localize('Europe/London')).astype(int)
    j['date'], strike = g['date'], np.nan_to_num(j['floor_strike'].astype(float).values)
    i, h = np.meshgrid(np.arange(F.MAX_GOALS + 1), np.arange(F.MAX_GOALS + 1), indexing='ij')
    p = np.empty(len(j))
    for s in range(0, len(j), 4000):
        grid = F.score_matrix(g['m_lh'].values[s:s + 4000], g['m_la'].values[s:s + 4000])
        for n in range(len(grid)):
            kind, side, line = j['kind'].values[s + n], j['side'].values[s + n], strike[s + n]
            p[s + n] = grid[n][i + h > line if kind == 'TOTAL' else i == h if side == 'draw' else i - h > line if side == 'home' else h - i > line].sum()
    j['p'] = p
    listed = epoch(pd.to_datetime(j['open_time'], utc=True, format='ISO8601')) < j['kick'] - 3600
    return j[listed & (np.abs(p - .5) >= .28) & (np.abs(p - .5) <= .46)]


def pick(j: pd.DataFrame, candles: dict) -> pd.DataFrame:
    def at(t):
        q = [c for c in candles.get(t, []) if ENTRY_MIN <= c[0] <= ENTRY_MIN + STALE_MIN and c[1] is not None and c[2] is not None]
        return q[-1][1:] if q else (np.nan, np.nan)
    bid, ask = np.array([at(t) for t in j['ticker']], float).T
    yes = (j['result'] == 'yes').values
    left_out = ((j['kind'] == 'GAME') & (j['side'] == 'away')) | (j['kind'] == 'SPREAD')  # rule.LEFT_OUT, all bought as YES
    d = pd.concat([j.assign(price=np.where(left_out, np.nan, ask), p=j['p'], won=yes.astype(int)), j.assign(price=1 - bid, p=1 - j['p'], won=(~yes).astype(int))])
    d['spread'] = np.tile(ask - bid, 2)
    d['cost'] = rule.cost(d['price'])
    d['value'] = d['p'] - d['cost']
    d = d[d['spread'].between(0, rule.MAX_SPREAD) & (d['p'] >= rule.MIN_CHANCE) & d['price'].between(rule.MIN_PRICE, rule.MAX_PRICE) & (d['value'] >= rule.FAIR)]
    d = d.sort_values(['value', 'p', 'ticker'], ascending=False).drop_duplicates('i')
    return d[d.groupby(['date', 'kind']).cumcount() < rule.PER_KIND].groupby('date').head(rule.PER_DAY)


def main() -> None:
    j = contracts()
    d = pick(j, kalshi.add_prices(j))
    for name, g in (('chosen on', d[d['date'] < SEALED]), ('sealed', d[d['date'] >= SEALED])):
        print(f"{name:10} {g['won'].sum()} of {len(g)} hit ({g['won'].mean():.1%}), {g['cost'].mean():.1%} to break even, return "
              f"{(g['won'] - g['cost']).sum() / g['cost'].sum():+.1%}, {len(g) / g['date'].nunique():.1f} a day", g.groupby('kind')['won'].agg(['size', 'mean']).round(3).T.to_dict())


if __name__ == '__main__':
    main()
