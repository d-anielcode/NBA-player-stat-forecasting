"""Fit the LOCK probability model (lib/lock-model.json) from prop_history + box scores.

    pip install numpy pandas scipy scikit-learn requests
    python scripts/train_lock_model.py              # refit on everything, write the JSON
    python scripts/train_lock_model.py --evaluate   # walk-forward report only, writes nothing

How a pick is priced:
  1. The main two-sided line gives the market's fair P(over). Solving a negative
     binomial for that price gives the market's expected stat, and so a fair
     probability for any other line on the same player.
  2. A logistic model corrects that fair probability with recent form: how often the
     player cleared this exact line in his last 10 and 20 games.
A LOCK is a line a book really sells with P(hit) >= 75%.

Everything is point in time: form uses only earlier games, prices only pre-tip lines,
and each test window is scored by a model fitted on earlier dates.
lib/lock-model.ts is the runtime twin; lib/__tests__/lock-model.test.ts holds them equal.
"""
import argparse
import json
import os
import re
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta

import numpy as np
import pandas as pd
import requests
from scipy.optimize import brentq, minimize_scalar
from scipy.special import logit
from scipy.stats import nbinom
from sklearn.linear_model import LogisticRegression

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'lib', 'lock-model.json')
FIXTURE = os.path.join(ROOT, 'lib', '__tests__', 'fixtures', 'lock-model-cases.json')
COL = dict(points='points', rebounds='rebounds', assists='assists', steals='steals', blocks='blocks',
           three_pointers='fg3m', pra='pra')
STATS = sorted(COL)
DATA = os.path.join(ROOT, 'scripts', 'data')
MIN_GAMES = 8
MIN_MINUTES = 5
LOCK_P, PER_DAY, PER_STAT = 0.75, 5, 2
MIN_BACKTEST = 0.72  # a refit that can't do this isn't shipped
# "X+" lines US books post every night. Easier unders are rarely sold, so an under
# only counts at the main line. The live app checks real prices instead.
MILESTONES = {'points': [9.5, 14.5, 19.5, 24.5, 29.5, 34.5], 'pra': [14.5, 19.5, 24.5, 29.5, 34.5, 39.5, 44.5],
              'rebounds': [3.5, 5.5, 7.5, 9.5, 11.5], 'assists': [1.5, 3.5, 5.5, 7.5, 9.5],
              'three_pointers': [.5, 1.5, 2.5, 3.5], 'steals': [.5, 1.5], 'blocks': [.5, 1.5]}


# ---- data ----
def env():
    e = dict(os.environ)
    path = os.path.join(ROOT, '.env.local')
    if os.path.exists(path):
        for line in open(path, encoding='utf-8'):
            if '=' in line and not line.startswith('#'):
                k, v = line.strip().split('=', 1)
                e.setdefault(k, v.strip().strip('"'))
    return e


def fetch(table, select, day):
    e = env()
    key = e.get('SUPABASE_SERVICE_KEY') or e['NEXT_PUBLIC_SUPABASE_ANON_KEY']
    out, off = [], 0
    while True:
        for attempt in range(6):
            try:
                r = requests.get(f"{e['NEXT_PUBLIC_SUPABASE_URL'].rstrip('/')}/rest/v1/{table}?select={select}"
                                 f"&game_date=eq.{day}&order=id&limit=1000&offset={off}",
                                 headers={'apikey': key, 'Authorization': f'Bearer {key}'}, timeout=60)
                r.raise_for_status()
                break
            except requests.RequestException:
                if attempt == 5:
                    raise
                time.sleep(2 * (attempt + 1))
        rows = r.json()
        out += rows
        off += 1000
        if len(rows) < 1000:
            return out


def fetch_range(table, select, start, end):
    days = [(start + timedelta(days=i)).isoformat() for i in range((end - start).days + 1)]
    with ThreadPoolExecutor(6) as ex:
        return pd.DataFrame([x for p in ex.map(lambda d: fetch(table, select, d), days) for x in p])


def name_key():
    """Same canonical name as normalizePlayerName (lib/lineups.ts)."""
    src = open(os.path.join(ROOT, 'lib', 'player-aliases.ts'), encoding='utf-8').read()
    alias = dict(re.findall(r"^\s+'([^']+)':\s+'([^']+)'", src, re.M))

    def key(n):
        p = [x.strip() for x in n.split(',')]
        if len(p) == 2 and not re.match(r'^(jr|sr|ii|iii|iv)\.?$', p[1], re.I):
            n = f'{p[1]} {p[0]}'
        n = ''.join(c for c in unicodedata.normalize('NFKD', alias.get(n, n)) if not unicodedata.combining(c)).lower()
        n = re.sub(r'\s+', ' ', re.sub(r"[.,'‘’]", '', n)).strip()
        return re.sub(r' (jr|sr|ii|iii|iv)$', '', n)
    return key


def with_seed(name, table, select, end):
    """Settled days from scripts/data, newer days from the database.

    Reading the whole history from Supabase is ~9,000 requests, enough to use up the free
    plan's daily disk allowance and take the site down (2026-12-23). Re-seed once a season."""
    seed = pd.read_csv(os.path.join(DATA, name))
    fresh = fetch_range(table, select, date.fromisoformat(seed.game_date.max()) + timedelta(days=1), end)
    return pd.concat([seed, fresh], ignore_index=True)


def load():
    key, end = name_key(), date.today()
    logs = with_seed('lock_logs_seed.csv.gz', 'player_game_logs',
                     'player_name,game_date,minutes,points,rebounds,assists,steals,blocks,fg3m,pra', end)
    logs['k'] = logs.player_name.map({n: key(n) for n in logs.player_name.unique()})
    logs = logs[logs.minutes >= MIN_MINUTES].sort_values(['k', 'game_date', 'minutes']).drop_duplicates(['k', 'game_date'], keep='last')
    # Two-sided prices start in March 2026.
    h = with_seed('lock_lines_seed.csv.gz', 'prop_history',
                  'player_name,stat_type,line,direction,odds,cached_at,commence_time,game_date', end)
    h['k'] = h.player_name.map({n: key(n) for n in h.player_name.unique()})
    for c in ('cached_at', 'commence_time'):
        h[c] = pd.to_datetime(h[c], utc=True, format='ISO8601')
    # March rows were backfilled later at historical prices; from April on, keep pre-tip prices only.
    h = h[h.odds.notna() & ((h.cached_at < h.commence_time) | (h.game_date < '2026-04-01'))]
    h['imp'] = np.where(h.odds < 0, -h.odds / (100 - h.odds), 100 / (100 + h.odds))
    return logs, h


# ---- model ----
def sf(line, mu, a):
    """P(X > line) for a negative binomial with mean mu and variance mu + a*mu^2."""
    r = 1 / a
    return nbinom.sf(np.floor(line), r, r / (r + np.maximum(mu, .02)))


def market_mean(line, p, a):
    try:
        return brentq(lambda m: float(sf(line, m, a)) - p, .02, 90, xtol=1e-4)
    except ValueError:
        return np.nan


def main_lines(h):
    """The latest two-sided line per player and stat, nearest to even money."""
    s = h.sort_values('cached_at').drop_duplicates(['game_date', 'k', 'stat_type', 'line', 'direction'], keep='last')
    ix = ['game_date', 'k', 'stat_type', 'line']
    m = s[s.direction == 'over'][ix + ['imp', 'cached_at']].merge(s[s.direction == 'under'][ix + ['imp', 'cached_at']], on=ix, suffixes=('_o', '_u'))
    m['at'] = m[['cached_at_o', 'cached_at_u']].max(axis=1)
    m = m[m['at'] == m.groupby(ix[:3])['at'].transform('max')]
    m['vig'] = m.imp_o + m.imp_u
    m = m[m.vig.between(1.0, 1.12)]
    m['fair'] = m.imp_o / m.vig
    m['gap'] = (m.fair - .5).abs()
    return m.sort_values('gap').drop_duplicates(ix[:3]).reset_index(drop=True)


def form(stat, minutes):
    """Expected stat from earlier games, oldest first. Mirrors formMean() in lock-model.ts."""
    m20, m40 = stat[-20:].mean(), stat[-40:].mean()
    rate = stat[-20:].sum() / minutes[-20:].sum()
    return max(.05, .5 * m20 + .3 * m40 + .2 * rate * minutes[-5:].mean())


def attach_form(m, logs):
    by = {k: (g.game_date.values, g.minutes.values.astype(float), {s: g[c].values.astype(float) for s, c in COL.items()})
          for k, g in logs.groupby('k')}
    mu, act, past = [], [], []
    for d, k, s in zip(m.game_date, m.k, m.stat_type):
        days, mins, st = by.get(k, (np.array([]), None, None))
        i = np.searchsorted(days, d)
        ok = i >= MIN_GAMES and i < len(days) and days[i] == d
        mu.append(form(st[s][:i], mins[:i]) if ok else np.nan)
        act.append(st[s][i] if ok else np.nan)
        past.append((st[s][max(0, i - 40):i], mins[max(0, i - 40):i]) if ok else None)
    m = m.assign(form=mu, actual=act, past=past)
    return m[m.actual.notna()].reset_index(drop=True)


def dispersion(m):
    return {s: float(minimize_scalar(lambda a: -nbinom.logpmf(g.actual, 1 / a, (1 / a) / (1 / a + g.form)).mean(),
                                     bounds=(.005, 1), method='bounded').x) for s, g in m.groupby('stat_type')}


def ladder(m, disp, lo=.55, hi=.92):
    """Every half-point line within reach of the main one, both sides."""
    a = m.stat_type.map(disp).values
    m = m.assign(a=a, mean=[market_mean(l, p, x) for l, p, x in zip(m.line, m.fair, a)])
    m = m[m['mean'].notna()]
    rows = []
    for off in range(-14, 15):
        alt = np.floor(m.line) + .5 + off
        b, alt = m[alt > 0], alt[alt > 0]
        over, fo = sf(alt, b['mean'], b.a), sf(alt, b.form, b.a)
        for side in ('over', 'under'):
            p, f = (over, fo) if side == 'over' else (1 - over, 1 - fo)
            keep = (p >= lo) & (p <= hi)
            z = b[keep].assign(alt=alt[keep], side=side, p=p[keep], pf=f[keep])
            z['win'] = z.actual > z.alt if side == 'over' else z.actual < z.alt
            rows.append(z)
    r = pd.concat(rows)
    hits = [((v > ln) if sd == 'over' else (v < ln)) for (v, _), ln, sd in zip(r.past, r.alt, r.side)]
    r['h10'], r['h20'] = [x[-10:].mean() for x in hits], [x[-20:].mean() for x in hits]
    return r


def design(r):
    lg = lambda v: logit(np.clip(v, .02, .98))  # noqa: E731
    u = (r.side == 'under').astype(float)
    c = {'fair': lg(r.p), 'form': lg(r.pf), 'h20': r.h20, 'h10': r.h10, 'under': u}
    for s in STATS:
        c[s] = (r.stat_type == s).astype(float)
        c[f'{s}_under'] = c[s] * u
    return pd.DataFrame(c)


def fit(r):
    return LogisticRegression(max_iter=2000).fit(design(r), r.win.astype(int))


# ---- evaluation ----
def offered(r):
    milestone = np.array([a in MILESTONES[s] for a, s in zip(r.alt, r.stat_type)])
    return r[(r.alt == r.line) | ((r.side == 'over') & milestone)]


def picks(r):
    q = r[r.P >= LOCK_P].sort_values('p').drop_duplicates(['game_date', 'k', 'stat_type', 'side'])
    q = q.assign(edge=q.P / q.p).sort_values('edge', ascending=False).drop_duplicates(['game_date', 'k'])
    return q[q.groupby(['game_date', 'stat_type']).cumcount() < PER_STAT].groupby('game_date').head(PER_DAY)


def evaluate(r, windows):
    out = []
    for a, b in windows:
        te = offered(r[(r.game_date >= a) & (r.game_date <= b)]).copy()
        if te.empty:
            continue  # offseason
        te['P'] = fit(r[r.game_date < a]).predict_proba(design(te))[:, 1]
        t = picks(te)
        out.append(t)
        print(f'{a}..{b}: {len(t)} picks, hit {t.win.mean():.1%}, predicted {t.P.mean():.1%}, fair {t.p.mean():.1%}')
    t = pd.concat(out)
    res = dict(start=t.game_date.min(), end=t.game_date.max(), days=int(t.game_date.nunique()), picks=len(t),
               hits=int(t.win.sum()), hit_rate=round(float(t.win.mean()), 4), avg_fair_prob=round(float(t.p.mean()), 4))
    print(res)
    return res


def windows(last):
    """One test window per calendar month since April 2026, each scored by a model fitted on earlier dates."""
    m = pd.period_range('2026-04', last[:7], freq='M')
    return [(str(x.start_time.date()), str(x.end_time.date())) for x in m]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--evaluate', action='store_true')
    args = ap.parse_args()
    logs, h = load()
    m = attach_form(main_lines(h), logs)
    disp = dispersion(m[m.game_date < '2026-04-01'])  # fixed early so no window sees its own spread
    r = ladder(m, disp)
    report = evaluate(r, windows(m.game_date.max()))
    if args.evaluate:
        return
    if report['hit_rate'] < MIN_BACKTEST:
        raise SystemExit(f"backtest hit rate {report['hit_rate']:.1%} is under {MIN_BACKTEST:.0%}: keeping the current model")
    model = fit(r)
    json.dump({'trained_through': m.game_date.max(), 'rows': len(r), 'min_games': MIN_GAMES, 'min_minutes': MIN_MINUTES,
               'dispersion': {k: round(v, 5) for k, v in disp.items()}, 'intercept': round(float(model.intercept_[0]), 5),
               'coef': {k: round(float(v), 5) for k, v in zip(design(r[:1]).columns, model.coef_[0])},
               'backtest': report}, open(OUT, 'w'), indent=2)
    s = r[r.gap < .3].sample(60, random_state=7)
    s = s.assign(P=model.predict_proba(design(s))[:, 1])
    os.makedirs(os.path.dirname(FIXTURE), exist_ok=True)
    json.dump([dict(stat=x.stat_type, main=float(x.line), fairOver=round(float(x.fair), 6), line=float(x.alt), side=x.side,
                    values=[float(v) for v in x.past[0]], minutes=[float(v) for v in x.past[1]], p=round(float(x.P), 5))
               for x in s.itertuples()], open(FIXTURE, 'w'))
    print('wrote', OUT)


if __name__ == '__main__':
    main()
