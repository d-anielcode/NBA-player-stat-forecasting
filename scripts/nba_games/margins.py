"""The NBA game model: sportsbook odds -> margin distribution -> chance of any winner or spread bet.

    py -3.14 scripts/nba_games/games.py              # get the games first
    py -3.14 scripts/nba_games/margins.py             # walk-forward test, then write model.json
    py -3.14 scripts/nba_games/margins.py --evaluate  # test only

A side's margin is treated as normal around what the spread and moneyline together expect, with a
spread that grows with the total and the size of the favourite. compare.py holds what was tried on top.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.optimize import minimize
from scipy.stats import norm

sys.path.insert(0, str(Path(__file__).resolve().parent))
import games  # noqa: E402

OUT = Path(__file__).resolve().parent / 'model.json'
CONFIDENT = .80
TEST_FROM = 2023  # nothing here was tuned on seasons from here on
#: Lines from the home side's view: P(home margin > line). 0 is the winner.
LINES = [-20.5, -17.5, -14.5, -11.5, -8.5, -5.5, -2.5, 0, 2.5, 5.5, 8.5, 11.5, 14.5, 17.5, 20.5]


def implied(odds):
    odds = np.asarray(odds, float)
    with np.errstate(all='ignore'):
        return np.where(odds < 0, -odds / (100 - odds), 100 / (100 + odds))


def fair_home(hml, aml):
    """Home win chance with the bookmaker's margin removed by the power method."""
    a, b = implied(hml), implied(aml)
    ok = np.isfinite(a) & np.isfinite(b) & (a + b > .98) & (a + b < 1.15)
    k = np.ones(len(a))
    with np.errstate(all='ignore'):
        for _ in range(40):
            k -= (a ** k + b ** k - 1) / (a ** k * np.log(a) + b ** k * np.log(b))
        return np.where(ok, a ** k, np.nan)


def inputs(m: pd.DataFrame, prefix: str = '') -> pd.DataFrame:
    p = fair_home(m[prefix + 'hml'].values.astype(float), m[prefix + 'aml'].values.astype(float))
    s = -m[prefix + 'spread'].values.astype(float)
    # Without a moneyline (or with one that contradicts the spread), the spread speaks for both.
    z = np.where(np.isfinite(p), norm.ppf(np.clip(p, .01, .99)), s / 12.6)
    z = np.where(np.abs(z * 12.6 - s) > 5, s / 12.6, z)
    return pd.DataFrame({'s': s, 'z': z, 'total': np.clip(m['total'].astype(float).fillna(222), 170, 260).values}, index=m.index)


def moments(x: pd.DataFrame, c) -> tuple[np.ndarray, np.ndarray]:
    mu = c[0] + c[1] * x['s'].values + c[2] * x['z'].values * 12.6
    return mu, np.exp(c[3] + c[4] * (x['total'].values - 222) / 20 + c[5] * np.abs(x['s'].values) / 10)


def chance(x: pd.DataFrame, line, c) -> np.ndarray:
    """P(home margin > line) for whole-point margins that can't be 0."""
    mu, sd = moments(x, c)
    line = np.broadcast_to(np.asarray(line, float), mu.shape)
    tie = norm.cdf(.5, mu, sd) - norm.cdf(-.5, mu, sd)
    above = 1 - norm.cdf(np.where(line == 0, .5, line), mu, sd) - np.where(line < 0, tie, 0)
    return above / (1 - tie)


def fit(m: pd.DataFrame) -> list[float]:
    """Coefficients that best predict every line in LINES at once."""
    x = inputs(m)
    won = np.column_stack([m['margin'].values > l for l in LINES])

    def loss(c):
        p = np.clip(np.column_stack([chance(x, l, c) for l in LINES]), 1e-4, 1 - 1e-4)
        return -np.where(won, np.log(p), np.log(1 - p)).mean()
    return minimize(loss, [0, .5, .5, np.log(12.6), 0, 0], method='Nelder-Mead', options=dict(maxiter=2500, xatol=1e-4, fatol=1e-8)).x.round(5).tolist()


def prepare() -> pd.DataFrame:
    m = games.load()
    return m[m['spread'].notna()].reset_index(drop=True)


def walk_forward(m: pd.DataFrame, first: int) -> pd.DataFrame:
    """Each season predicted by a model fitted only on the seasons before it. Both sides of every line."""
    out = []
    for s in range(first, int(m['season'].max()) + 1):
        te, c = m[m['season'] == s], fit(m[m['season'] < s])
        x = inputs(te)
        for l in LINES:
            p, won = chance(x, l, c), te['margin'].values > l
            out.append(pd.DataFrame({'i': te.index, 'season': s, 'side': 'home', 'line': -l, 'p': p, 'won': won.astype(int)}))
            out.append(pd.DataFrame({'i': te.index, 'season': s, 'side': 'away', 'line': l, 'p': 1 - p, 'won': (~won).astype(int)}))
    return pd.concat(out, ignore_index=True)


def main() -> None:
    m = prepare()
    w = walk_forward(m, TEST_FROM)
    q = w[w['p'] >= CONFIDENT].copy()
    q['bet'] = np.where(q['line'] == 0, 'win', np.where(q['line'] > 0, '+', '') + q['line'].astype(str))
    agg = dict(picks=('won', 'size'), expected=('p', 'mean'), hit=('won', 'mean'))
    table = q.groupby(['line', 'bet', 'side']).agg(**agg).reset_index()
    print(f'Seasons {TEST_FROM}-{(TEST_FROM + 1) % 100} on, unseen, picks given at least {CONFIDENT:.0%}')
    print(table.round(3).to_string(index=False))
    print(q[q['line'] == 0].groupby('season').agg(**agg).round(3).to_string())
    if '--evaluate' not in sys.argv:
        OUT.write_text(json.dumps({'trained_through': str(m['day'].max().date()), 'games': len(m), 'coef': fit(m),
                                   'unseen': {f'{r.side} {r.bet}': {'picks': int(r.picks), 'hit': round(r.hit, 4), 'expected': round(r.expected, 4)} for r in table.itertuples()}}, indent=1) + '\n', encoding='utf-8')
        print('wrote', OUT.name)


if __name__ == '__main__':
    main()
