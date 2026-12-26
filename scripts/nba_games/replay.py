"""Replay the pick rule (game_picks.py) at the prices Kalshi really showed about ten minutes before tip-off.

    py -3.14 scripts/nba_games/replay.py    # first run downloads prices: 2 hours or so, then cached

The rule was chosen on games before SEALED (2024-25 playoffs and 2025-26) and run once on the season after.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contracts as kalshi  # noqa: E402
import game_picks  # noqa: E402
import margins  # noqa: E402

SEALED = 2026  # season start year
ENTRY_MIN, STALE_MIN = 8, 30


def priced() -> pd.DataFrame:
    """Every settled winner and spread contract listed before tip, with the model's chance of YES.
    Each season's chances come from a model fitted on the seasons before it."""
    m = margins.prepare()
    with requests.Session() as s:
        j, lost = kalshi.join([c for c in kalshi.contracts(s) if c['kind'] != 'TOTAL'], m[m['season'] >= 2024])
    j = j[j['result'].isin(['yes', 'no'])].reset_index(drop=True)
    g = m.loc[j['i']].reset_index(drop=True)
    j['day'], j['season'] = g['day'], g['season']
    j['tip'] = ((g['tip'] - pd.Timestamp(0, tz='UTC')).dt.total_seconds()).astype(int)
    line = np.nan_to_num(j['floor_strike'].astype(float).values)
    j['line'], j['p'] = line, np.nan
    for s in j['season'].unique():
        k, c = (j['season'] == s).values, margins.fit(m[m['season'] < s])
        x, home = margins.inputs(g[k]), (j['side'][k] == 'home').values
        j.loc[k, 'p'] = np.where(home, margins.chance(x, line[k], c), 1 - margins.chance(x, -line[k], c))
    margin = np.where(j['side'] == 'home', g['margin'], -g['margin'])
    j['agrees'] = (margin > line) == (j['result'] == 'yes')
    opened = (pd.to_datetime(j['open_time'], utc=True, format='ISO8601') - pd.Timestamp(0, tz='UTC')).dt.total_seconds()
    print(len(j), 'contracts,', j['i'].nunique(), 'games,', len(lost), 'events without a game, results agree', round(j['agrees'].mean(), 5))
    return j[(opened < j['tip'] - 3900) & ((j['kind'] == 'GAME') | (j['p'] - .5).abs().between(.2, .475))]


def quotes(j: pd.DataFrame, minutes: dict) -> pd.DataFrame:
    def at(t):
        q = [c for c in minutes.get(t, []) if ENTRY_MIN <= c[0] <= STALE_MIN and c[1] is not None and c[2]]
        return q[-1][1:] if q else (np.nan, np.nan)
    bid, ask = np.array([at(t) for t in j['ticker']], float).T
    return j.assign(bid=bid, ask=ask, won=(j['result'] == 'yes').astype(int))


def main() -> None:
    j = priced()
    d = game_picks.choose(quotes(j, kalshi.add_prices(j)))
    for name, g in (('chosen on', d[d['season'] < SEALED]), ('sealed', d[d['season'] >= SEALED])):
        for kind, q in [('all', g), *g.groupby('kind')]:
            print(f"{name:10} {kind:7} {q['won'].sum()} of {len(q)} hit ({q['won'].mean():.1%}), {q['cost'].mean():.1%} to break even, return {(q['won'] - q['cost']).sum() / q['cost'].sum():+.1%}")


if __name__ == '__main__':
    main()
