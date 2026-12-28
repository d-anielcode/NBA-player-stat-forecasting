"""What adds to the odds? Ratings, rest, form and trees, scored on seasons they weren't fitted on.

    py -3.14 scripts/nba_games/compare.py
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import logit
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler
from sklearn.pipeline import make_pipeline

sys.path.insert(0, str(Path(__file__).resolve().parent))
import games  # noqa: E402
import margins  # noqa: E402

EXTRA = ['elo', 'net', 'form', 'rest_h', 'rest_a', 'b2b_h', 'b2b_a', 'games7', 'streak', 'last', 'ats', 'win_gap', 'gp', 'playoff', 'move']


def features(m: pd.DataFrame) -> pd.DataFrame:
    """Everything known before each game from earlier results only."""
    elo, hist, rows, season = {}, {}, [], None
    for r in m.itertuples():
        if r.season != season:
            season, hist, elo = r.season, {}, {t: .75 * e for t, e in elo.items()}
        h, a = hist.setdefault(r.home, []), hist.setdefault(r.away, [])
        eh, ea = elo.get(r.home, 0.), elo.get(r.away, 0.)

        def agg(x):
            mg = [g[1] for g in x]
            streak = 0
            for v in reversed(mg):
                if streak and (v > 0) != (streak > 0):
                    break
                streak += 1 if v > 0 else -1
            return dict(net=sum(mg) / (len(mg) + 8), form=sum(mg[-8:]) / (len(mg[-8:]) + 4), rest=min((r.day - x[-1][0]).days, 6) if x else 6,
                        g7=sum((r.day - g[0]).days <= 7 for g in x[-6:]), streak=streak, last=mg[-1] if mg else 0, win=(sum(v > 0 for v in mg) + 4) / (len(mg) + 8),
                        ats=np.nansum([g[2] for g in x[-10:]]) / (len(x[-10:]) + 5))
        H, A = agg(h), agg(a)
        rows.append(dict(elo=eh - ea, net=H['net'] - A['net'], form=H['form'] - A['form'], rest_h=H['rest'], rest_a=A['rest'], b2b_h=H['rest'] == 1, b2b_a=A['rest'] == 1,
                         games7=H['g7'] - A['g7'], streak=H['streak'] - A['streak'], last=H['last'] - A['last'], ats=H['ats'] - A['ats'], win_gap=H['win'] - A['win'],
                         gp=min(len(h), len(a)), playoff=r.type != 2, move=r.o_spread - r.spread if np.isfinite(r.o_spread) and abs(r.o_spread) < 30 else 0))
        exp = eh - ea + (0 if r.neutral else 60)
        k = 20 * ((abs(r.margin) + 3) ** .8) / (7.5 + .006 * (exp if r.margin > 0 else -exp))
        d = k * ((r.margin > 0) - 1 / (1 + 10 ** (-exp / 400)))
        elo[r.home], elo[r.away] = eh + d, ea - d
        miss = r.margin + r.spread
        h.append((r.day, r.margin, miss)); a.append((r.day, -r.margin, -miss))
    return pd.DataFrame(rows, index=m.index).astype(float)


def score(p, y) -> float:
    p = np.clip(p, .01, .99)
    return float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())


def main(first: int, last: int) -> None:
    m = games.load()
    f = features(m)
    ok = m['spread'].notna()
    m, f = m[ok].reset_index(drop=True), f[ok].reset_index(drop=True)
    x = margins.inputs(m)
    res = {}
    for s in range(first, last + 1):
        tr, te = (m['season'] < s).values, (m['season'] == s).values
        c = margins.fit(m[tr])
        for l in (0, 5.5, -5.5, 10.5, -10.5):
            y, base = (m['margin'] > l).astype(int).values, margins.chance(x, l, c)
            z = np.column_stack([logit(np.clip(base, .005, .995)), f[EXTRA]])
            raw = np.column_stack([logit(np.clip(base, .005, .995))])
            alone = f[['elo', 'net', 'form', 'rest_h', 'rest_a', 'b2b_h', 'b2b_a', 'win_gap']]
            got = {'odds': base[te],
                   'odds + correction': LogisticRegression(C=1e3).fit(raw[tr], y[tr]).predict_proba(raw[te])[:, 1],
                   'ratings only': make_pipeline(StandardScaler(), LogisticRegression(C=.1)).fit(alone[tr], y[tr]).predict_proba(alone[te])[:, 1],
                   'odds + everything': make_pipeline(StandardScaler(), LogisticRegression(C=.01)).fit(z[tr], y[tr]).predict_proba(z[te])[:, 1],
                   'trees': HistGradientBoostingClassifier(max_depth=3, learning_rate=.03, max_iter=120, min_samples_leaf=150).fit(z[tr], y[tr]).predict_proba(z[te])[:, 1]}
            for k, p in got.items():
                res.setdefault(k, []).append((p, y[te]))
    print(f'seasons {first} to {last}')
    for k, v in res.items():
        p, y = np.concatenate([a for a, _ in v]), np.concatenate([b for _, b in v])
        q, won = np.maximum(p, 1 - p), np.where(p >= .5, y, 1 - y)
        print(f'{k:20} log loss {score(p, y):.4f}   rated 80%+: {(q >= .8).sum():5d}, hit {won[q >= .8].mean():.1%}   rated 85%+: {(q >= .85).sum():5d}, hit {won[q >= .85].mean():.1%}')


if __name__ == '__main__':
    main(2016, 2022)
    main(2023, 2026)
