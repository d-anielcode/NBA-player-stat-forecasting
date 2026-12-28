"""Odds to fair chances, and chances to a full scoreline distribution."""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.special import gammaln

MAX_GOALS = 10
RHO = -0.06  # Dixon-Coles low-score correlation


# ── Scoreline maths ─────────────────────────────────────────────────────────

def score_matrix(lh: np.ndarray, la: np.ndarray, rho: float = RHO) -> np.ndarray:
    """P(home goals = i, away goals = j) for each match: shape (n, 11, 11)."""
    k = np.arange(MAX_GOALS + 1)
    lh, la = np.asarray(lh, float)[:, None], np.asarray(la, float)[:, None]
    ph = np.exp(k * np.log(lh) - lh - gammaln(k + 1))
    pa = np.exp(k * np.log(la) - la - gammaln(k + 1))
    m = ph[:, :, None] * pa[:, None, :]
    lh, la = lh[:, 0], la[:, 0]
    m[:, 0, 0] *= 1 - lh * la * rho
    m[:, 0, 1] *= 1 + lh * rho
    m[:, 1, 0] *= 1 + la * rho
    m[:, 1, 1] *= 1 - rho
    return m / m.sum((1, 2), keepdims=True)


_I, _J = np.meshgrid(np.arange(MAX_GOALS + 1), np.arange(MAX_GOALS + 1), indexing='ij')
#: Every bet the model prices. Each maps home goals, away goals to won / not won.
BETS = {
    'home': lambda h, a: h > a, 'draw': lambda h, a: h == a, 'away': lambda h, a: h < a,
    'home_or_draw': lambda h, a: h >= a, 'away_or_draw': lambda h, a: h <= a,
    'home-1.5': lambda h, a: h - a > 1.5, 'away-1.5': lambda h, a: a - h > 1.5,
    'home+1.5': lambda h, a: a - h < 1.5, 'away+1.5': lambda h, a: h - a < 1.5,
    'home+2.5': lambda h, a: a - h < 2.5, 'away+2.5': lambda h, a: h - a < 2.5,
    'over1.5': lambda h, a: h + a > 1.5, 'over2.5': lambda h, a: h + a > 2.5, 'over3.5': lambda h, a: h + a > 3.5,
    'under2.5': lambda h, a: h + a < 2.5, 'under3.5': lambda h, a: h + a < 3.5, 'under4.5': lambda h, a: h + a < 4.5,
}


def bet_probs(lh, la, rho: float = RHO, chunk: int = 20_000) -> pd.DataFrame:
    lh, la = np.asarray(lh, float), np.asarray(la, float)
    out = {b: np.full(len(lh), np.nan) for b in BETS}
    ok = np.flatnonzero(np.isfinite(lh) & np.isfinite(la))
    for s in range(0, len(ok), chunk):
        i = ok[s:s + chunk]
        m = score_matrix(lh[i], la[i], rho)
        for b, f in BETS.items():
            out[b][i] = m[:, f(_I, _J)].sum(1)
    return pd.DataFrame(out)


def devig(*odds: np.ndarray) -> np.ndarray:
    """Fair probabilities by the power method, which shrinks longshots more than favourites."""
    q = 1 / np.column_stack(odds)
    ok = np.isfinite(q).all(1) & (q.sum(1) > .9) & (q.sum(1) < 1.35)
    k = np.ones(len(q))
    with np.errstate(all='ignore'):
        for _ in range(30):
            p = q ** k[:, None]
            k -= (p.sum(1) - 1) / (p * np.log(q)).sum(1)
        p = q ** k[:, None]
    p[~ok] = np.nan
    return p / p.sum(1, keepdims=True)


def implied_goals(ph, pa, pover, rho: float = RHO) -> tuple[np.ndarray, np.ndarray]:
    """Expected goals for each side that reproduce the odds: home minus away edge, and over 2.5."""
    n = len(ph)
    total, sup = np.full(n, 2.6), np.zeros(n)
    target = np.column_stack([ph - pa, pover])
    ok = np.isfinite(target).all(1)

    def f(t, s):
        b = bet_probs(np.clip((t + s) / 2, .05, 8), np.clip((t - s) / 2, .05, 8), rho)
        return np.column_stack([b['home'] - b['away'], b['over2.5']])
    t, s, y = total[ok], sup[ok], target[ok]
    for _ in range(12):
        base, e = f(t, s), 1e-3
        dt, ds = (f(t + e, s) - base) / e, (f(t, s + e) - base) / e
        r = y - base
        det = dt[:, 0] * ds[:, 1] - ds[:, 0] * dt[:, 1]
        det = np.where(np.abs(det) < 1e-6, 1e-6, det)
        t = np.clip(t + np.clip((r[:, 0] * ds[:, 1] - ds[:, 0] * r[:, 1]) / det, -.8, .8), .6, 7)
        s = np.clip(s + np.clip((dt[:, 0] * r[:, 1] - r[:, 0] * dt[:, 1]) / det, -.8, .8), -t + .15, t - .15)
    total[ok], sup[ok] = t, s
    lh, la = (total + sup) / 2, (total - sup) / 2
    lh[~ok] = la[~ok] = np.nan
    return lh, la
