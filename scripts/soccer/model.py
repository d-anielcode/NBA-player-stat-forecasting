"""The soccer model: bookmaker odds -> scoreline distribution -> corrected chance for every bet.

    py -3.14 scripts/soccer/data.py              # get the matches first
    py -3.14 scripts/soccer/model.py             # walk-forward test, then write model.json
    py -3.14 scripts/soccer/model.py --evaluate  # test only

Why it is this simple: on 2014-2023 matches, team ratings from goals and shots, and a boosted-tree
learner on 15 features, improved log loss over the odds by 0.0002 or less, with no gain in the hit
rate of confident picks. What the odds do get slightly wrong is consistent (big favourites win a bit
more often than priced), and one straight line per bet fixes it.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression

sys.path.insert(0, str(Path(__file__).resolve().parent))
import data  # noqa: E402
import features as F  # noqa: E402

OUT = Path(__file__).resolve().parent / 'model.json'
KIND = {b: 'result' if b in ('home', 'away', 'home_or_draw', 'away_or_draw', 'draw') else 'total' if b[:4] in ('over', 'unde') else 'spread' for b in F.BETS}
CONFIDENT = .80
TEST_FROM = 2023  # nothing in this folder was tuned on seasons from here on


def lines(p: pd.Series) -> np.ndarray:
    return logit(np.clip(np.asarray(p, float), .005, .995))


def fit(m: pd.DataFrame) -> dict[str, tuple[float, float]]:
    """Per bet, the (intercept, slope) that corrects the odds-implied chance."""
    raw, out = F.bet_probs(m['m_lh'], m['m_la']), {}
    for b, won in F.BETS.items():
        g = LogisticRegression(C=1e3).fit(lines(raw[b])[:, None], won(m['hg'], m['ag']).astype(int))
        out[b] = (round(float(g.intercept_[0]), 4), round(float(g.coef_[0][0]), 4))
    return out


def predict(home_goals, away_goals, coef: dict) -> pd.DataFrame:
    """Chance of every bet from the expected goals the odds imply (features.implied_goals)."""
    raw = F.bet_probs(home_goals, away_goals)
    return pd.DataFrame({b: expit(coef[b][0] + coef[b][1] * lines(raw[b])) for b in F.BETS})


def prepare() -> pd.DataFrame:
    m = data.load()
    p, t = F.devig(m['oh'].values, m['od'].values, m['oa'].values), F.devig(m['o25'].values, m['u25'].values)
    m['m_lh'], m['m_la'] = F.implied_goals(p[:, 0], p[:, 2], t[:, 0])
    return m[m['m_lh'].notna()].reset_index(drop=True)


def walk_forward(m: pd.DataFrame, first: int) -> pd.DataFrame:
    """Each season predicted by a model fitted only on the seasons before it."""
    out = []
    for s in range(first, int(m['season'].max()) + 1):
        te = m[m['season'] == s]
        p = predict(te['m_lh'].values, te['m_la'].values, fit(m[m['season'] < s]))
        for b, won in F.BETS.items():
            out.append(pd.DataFrame({'i': te.index, 'season': s, 'bet': b, 'kind': KIND[b], 'p': p[b].values, 'won': won(te['hg'], te['ag']).values.astype(int)}))
    return pd.concat(out, ignore_index=True)


def main() -> None:
    m = prepare()
    w = walk_forward(m, TEST_FROM)
    q = w[w['p'] >= CONFIDENT]
    table = q.groupby(['kind', 'bet']).agg(picks=('won', 'size'), expected=('p', 'mean'), hit=('won', 'mean'))
    for s, g in q.groupby('season'):
        table[f'{s}-{(s + 1) % 100}'] = g.groupby(['kind', 'bet'])['won'].mean()
    print(f'Unseen seasons, picks given at least {CONFIDENT:.0%}')
    print(table.round(3).to_string())
    if '--evaluate' not in sys.argv:
        OUT.write_text(json.dumps({
            'trained_through': str(m['date'].max().date()), 'matches': len(m), 'rho': F.RHO, 'coef': fit(m),
            'unseen': {b: {'picks': int(r.picks), 'hit': round(float(r.hit), 4), 'expected': round(float(r.expected), 4)} for (_, b), r in table.iterrows()},
        }, indent=1) + '\n', encoding='utf-8')
        print('wrote', OUT.name)


if __name__ == '__main__':
    main()
