"""Does anything beat the bookmaker odds? Log loss on 2014-15 to 2022-23, each season unseen when predicted.

    py -3.14 scripts/soccer/compare.py    # about 3 minutes

Compares the odds alone, team ratings alone, both combined, and a boosted-tree correction on top.
"""
from __future__ import annotations

import sys
from collections import defaultdict
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from scipy.special import expit, logit
from sklearn.linear_model import LogisticRegression

sys.path.insert(0, str(Path(__file__).resolve().parent))
import features as F  # noqa: E402
import model  # noqa: E402

# ── Team ratings ────────────────────────────────────────────────────────────

TIER = {'E0': 0, 'E1': 1, 'E2': 2, 'E3': 3, 'EC': 4, 'SC0': 0, 'SC1': 1, 'SC2': 2, 'SC3': 3, 'D1': 0, 'D2': 1, 'I1': 0, 'I2': 1,
        'SP1': 0, 'SP2': 1, 'F1': 0, 'F2': 1}


def ratings(m: pd.DataFrame, lr: float = .045, sot_weight: float = .6, step: float = .22) -> pd.DataFrame:
    """Attack and defence strengths learned match by match from a blend of goals and shots on target.

    lambda = exp(league level + home edge + attack - defence); after each match both teams move
    toward what happened. A promoted team drops by `step` in attack and defence, a relegated one gains it.
    """
    att, dfn, last_tier = defaultdict(float), defaultdict(float), {}
    level, hfa, conv = defaultdict(lambda: np.log(1.2)), defaultdict(lambda: .25), defaultdict(lambda: .3)
    played, last_day = defaultdict(int), {}
    form = defaultdict(list)          # (gf, ga, sotf, sota, points)
    n = len(m)
    cols = ['r_lh', 'r_la', 'n_h', 'n_a', 'rest_h', 'rest_a', 'gf_h', 'ga_h', 'sf_h', 'sa_h', 'pt_h', 'gf_a', 'ga_a', 'sf_a', 'sa_a', 'pt_a']
    out = np.full((n, len(cols)), np.nan)
    L, H, A = m['league'].values, m['home'].values, m['away'].values
    hg, ag, hs, as_ = m['hg'].values, m['ag'].values, m['HST'].values, m['AST'].values
    day = m['date'].values.astype('datetime64[D]').astype(int)
    i = 0
    while i < n:
        j = i
        while j < n and day[j] == day[i]:
            j += 1
        # Predict the whole day first, then learn from it.
        for r in range(i, j):
            nation = L[r].rstrip('0123456789C') if L[r] != 'EC' else 'E'
            kh, ka = (nation, H[r]), (nation, A[r])
            t = TIER.get(L[r], 0)
            for k in (kh, ka):
                if k in last_tier and last_tier[k] != t:
                    d = step * (last_tier[k] - t)
                    att[k] -= d
                    dfn[k] -= d
                elif k not in last_tier and i > 0 and played[('league', L[r])] > 300:
                    att[k], dfn[k] = -.12, -.12
                last_tier[k] = t
            lh = np.exp(level[L[r]] + hfa[L[r]] / 2 + att[kh] - dfn[ka])
            la = np.exp(level[L[r]] - hfa[L[r]] / 2 + att[ka] - dfn[kh])
            fh, fa = form[kh][-8:], form[ka][-8:]
            mh = np.nanmean(np.array(fh), 0) if len(fh) >= 4 else [np.nan] * 5
            ma = np.nanmean(np.array(fa), 0) if len(fa) >= 4 else [np.nan] * 5
            out[r] = [lh, la, played[kh], played[ka], min(day[r] - last_day.get(kh, day[r] - 14), 21), min(day[r] - last_day.get(ka, day[r] - 14), 21), *mh, *ma]
        for r in range(i, j):
            nation = L[r].rstrip('0123456789C') if L[r] != 'EC' else 'E'
            kh, ka, lg = (nation, H[r]), (nation, A[r]), L[r]
            lh, la = out[r, 0], out[r, 1]
            sh, sa = hs[r], as_[r]
            if np.isfinite(sh) and np.isfinite(sa) and sh + sa > 0:
                conv[lg] += .003 * ((hg[r] + ag[r]) / (sh + sa) - conv[lg])
                yh = (1 - sot_weight) * hg[r] + sot_weight * sh * conv[lg]
                ya = (1 - sot_weight) * ag[r] + sot_weight * sa * conv[lg]
            else:
                yh, ya, sh, sa = hg[r], ag[r], np.nan, np.nan
            eh, ea = np.clip(yh - lh, -3, 3), np.clip(ya - la, -3, 3)
            kh_lr = lr * (1 + 2 / (1 + played[kh] / 8))
            ka_lr = lr * (1 + 2 / (1 + played[ka] / 8))
            att[kh] += kh_lr * eh
            dfn[ka] -= ka_lr * eh
            att[ka] += ka_lr * ea
            dfn[kh] -= kh_lr * ea
            level[lg] += .004 * (eh + ea) / 2
            hfa[lg] += .004 * (eh - ea)
            played[kh] += 1
            played[ka] += 1
            played[('league', lg)] += 1
            last_day[kh] = last_day[ka] = day[r]
            form[kh].append((hg[r], ag[r], sh, sa, 3. if hg[r] > ag[r] else float(hg[r] == ag[r])))
            form[ka].append((ag[r], hg[r], sa, sh, 3. if hg[r] < ag[r] else float(hg[r] == ag[r])))
        i = j
    return pd.DataFrame(out, columns=cols, index=m.index)


def loss(p, y) -> float:
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return float(-(y * np.log(p) + (1 - y) * np.log(1 - p)).mean())


def main() -> None:
    m = model.prepare()
    m = m[m['season'] < model.TEST_FROM].reset_index(drop=True)
    r = ratings(m)
    odds, rated = F.bet_probs(m['m_lh'], m['m_la']), F.bet_probs(r['r_lh'].clip(.1, 6), r['r_la'].clip(.1, 6))
    X = pd.DataFrame({
        'total': m['m_lh'] + m['m_la'], 'edge': m['m_lh'] - m['m_la'], 'r_total': r['r_lh'] + r['r_la'] - m['m_lh'] - m['m_la'],
        'r_edge': r['r_lh'] - r['r_la'] - m['m_lh'] + m['m_la'], 'rest': r['rest_h'] - r['rest_a'], 'seen': np.minimum(r['n_h'], r['n_a']),
        'goals': r['gf_h'] + r['ga_h'] + r['gf_a'] + r['ga_a'], 'shots': r['sf_h'] + r['sa_h'] + r['sf_a'] + r['sa_a'],
        'goal_diff': r['gf_h'] - r['ga_h'] - r['gf_a'] + r['ga_a'], 'shot_diff': r['sf_h'] - r['sa_h'] - r['sf_a'] + r['sa_a'],
        'points': r['pt_h'] - r['pt_a'], 'month': m['date'].dt.month, 'league': m['league'].astype('category').cat.codes})
    params = dict(objective='binary', learning_rate=.02, num_leaves=8, min_data_in_leaf=1500, feature_fraction=.6, bagging_fraction=.7,
                  bagging_freq=1, lambda_l2=50, verbose=-1, seed=1)
    out = []
    for s in range(2014, model.TEST_FROM):
        tr, te = (m['season'] < s).values, (m['season'] == s).values
        for b in ('home', 'away', 'away+1.5', 'over1.5', 'over2.5', 'under3.5'):
            y = F.BETS[b](m['hg'], m['ag']).values.astype(int)
            z = np.column_stack([model.lines(odds[b]), model.lines(rated[b]) - model.lines(odds[b])])
            both = LogisticRegression(C=1e3).fit(z[tr], y[tr]).predict_proba(z)[:, 1]
            trees = lgb.train(params, lgb.Dataset(X[tr], y[tr], init_score=logit(both[tr])), 120)
            out.append((b, loss(odds[b][te], y[te]), loss(rated[b][te], y[te]), loss(both[te], y[te]), loss(expit(logit(both[te]) + trees.predict(X[te], raw_score=True)), y[te])))
    print(pd.DataFrame(out, columns=['bet', 'odds', 'ratings', 'odds+ratings', '+trees']).groupby('bet').mean().round(5).to_string())


if __name__ == '__main__':
    main()
