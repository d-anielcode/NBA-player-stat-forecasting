"""Replay the Kalshi LOCK rule (lib/kalshi/locks.ts) on every settled NBA prop.

    pip install numpy pandas scipy scikit-learn requests
    python scripts/kalshi_edges/lock_backtest.py              # update, report, write lock-backtest.json
    python scripts/kalshi_edges/lock_backtest.py --evaluate   # report only

Prices come from Kalshi's public API and box scores from scripts/data, so this never
touches the database for settled days in the seed file. Downloads are kept in --cache.

A pick is bought at the ask `ENTRY_MIN` minutes before tip (the last hourly quote by then)
and pays Kalshi's fee. Form uses only earlier games. Contracts Kalshi voided are left out.
"""
import argparse
import gzip
import json
import os
import pickle
import sys
import time
from datetime import date, datetime, timedelta

import numpy as np
import pandas as pd
import requests

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'scripts'))
import train_lock_model as lock  # noqa: E402
from kalshi_edges.espn import fetch_tip_index  # noqa: E402
from kalshi_edges.market_data import _extract_player, _game_of  # noqa: E402
from kalshi_edges.teams import ticker_teams  # noqa: E402

BASE = 'https://api.elections.kalshi.com/trade-api/v2'
# No threes: "1+ threes" hit 91% at a 93% break-even over both seasons, the one stat that lagged.
SERIES = {'KXNBAPTS': 'points', 'KXNBAREB': 'rebounds', 'KXNBAAST': 'assists', 'KXNBAPRA': 'pra'}
OUT = os.path.join(ROOT, 'lib', 'kalshi', 'lock-backtest.json')
FIXTURE = os.path.join(ROOT, 'lib', '__tests__', 'fixtures', 'kalshi-lock-cases.json')
# Same numbers as RULE in lib/kalshi/locks.ts.
MIN_PRICE, MAX_PRICE, MAX_SPREAD, MIN_SHARE, MIN_GAMES = .90, .97, .04, .95, 20
PER_DAY, PER_STAT = 5, 2
ENTRY_MIN = 120
KEEP = ('ticker', 'title', 'floor_strike', 'result', 'occurrence_datetime')


def get(sess, path, **params):
    for attempt in range(7):
        try:
            r = sess.get(BASE + path, params=params, timeout=40)
            if r.status_code != 429 and r.status_code < 500:
                r.raise_for_status()
                return r.json()
        except requests.ConnectionError:
            pass
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'Kalshi {path} kept failing')


def settled(sess, cache):
    """Every settled contract. Kalshi moves old ones to /historical, so ask both."""
    rows = {}
    for series in SERIES:
        for source, path, extra in (('hist', '/historical/markets', {}), ('live', '/markets', {'status': 'settled'})):
            file = os.path.join(cache, f'{series}_{source}.json.gz')
            if not os.path.exists(file) or time.time() - os.path.getmtime(file) > 43_200:
                out, cursor = [], None
                while True:
                    d = get(sess, path, series_ticker=series, limit=1000, **extra, **({'cursor': cursor} if cursor else {}))
                    out += [{k: m.get(k) for k in KEEP} for m in d.get('markets', [])]
                    cursor = d.get('cursor')
                    if not cursor:
                        break
                with gzip.open(file, 'wt', encoding='utf-8') as f:
                    json.dump(out, f)
            with gzip.open(file, 'rt', encoding='utf-8') as f:
                for m in json.load(f):
                    rows.setdefault(m['ticker'], dict(m, source=source, series=series))
    return rows.values()


def tip_times(sess, cache):
    """Contract -> tip. Kalshi lists tip + 3 h; contracts before April 2026 have no time, so those use ESPN's."""
    file = os.path.join(cache, 'espn_tips.json')
    tips = json.load(open(file)) if os.path.exists(file) else {}

    def tip(m, day):
        if m['occurrence_datetime']:
            return datetime.fromisoformat(m['occurrence_datetime'].replace('Z', '+00:00')) - timedelta(hours=3)
        if day.isoformat() not in tips:
            for attempt in range(5):
                try:
                    found = fetch_tip_index(day, sess)
                    break
                except requests.RequestException:
                    if attempt == 4:
                        raise
                    time.sleep(2 * (attempt + 1))
            tips[day.isoformat()] = {k: t.isoformat() for k, t in found.items()}
            json.dump(tips, open(file, 'w'))
        t = tips[day.isoformat()].get(ticker_teams(m['ticker']))
        return datetime.fromisoformat(t) if t else None
    return tip


def candidates(markets, logs, disp, tip_of):
    """Contracts that pass the form half of the rule; only these need prices."""
    key, names = lock.name_key(), {}
    by = {k: (g.game_date.astype(str).values, g.minutes.values.astype(float),
              {s: g[c].values.astype(float) for s, c in lock.COL.items()}) for k, g in logs.groupby('k')}
    out = []
    for m in markets:
        day = _game_of(m['ticker'])[0]
        if m['result'] not in ('yes', 'no') or m['floor_strike'] is None or day is None:
            continue
        player = _extract_player(m['title'] or '')
        if not player:
            continue
        g = by.get(names.setdefault(player, key(player)))
        i = np.searchsorted(g[0], day.isoformat()) if g else 0
        if i < MIN_GAMES:
            continue
        stat, strike = SERIES[m['series']], int(np.floor(float(m['floor_strike']))) + 1
        values, minutes = g[2][stat][max(0, i - 40):i], g[1][max(0, i - 40):i]
        hit = values >= strike
        if hit[-10:].mean() < 1 or hit[-20:].mean() < MIN_SHARE or hit.mean() < MIN_SHARE:
            continue
        chance = float(lock.sf(strike - .5, lock.form(values, minutes), disp[stat]))
        if chance < .85:
            continue
        tip = tip_of(m, day)
        if tip is None:
            continue
        out.append(dict(ticker=m['ticker'], source=m['source'], series=m['series'], date=day.isoformat(), k=names[player], stat=stat,
                        strike=strike, win=float(m['result'] == 'yes'), share40=hit.mean(), chance=chance, tip=int(tip.timestamp()),
                        values=values, minutes=minutes))
    return pd.DataFrame(out)


def add_prices(sess, c, cache):
    file = os.path.join(cache, 'lock_candles.pkl')
    have = pickle.load(open(file, 'rb')) if os.path.exists(file) else {}
    todo = [r for r in c.itertuples() if r.ticker not in have]
    print(f'{len(c)} candidates, {len(todo)} prices to download')
    close = lambda x, side: (lambda v: None if v is None else float(v))(  # noqa: E731
        (x.get(side) or {}).get('close_dollars', (x.get(side) or {}).get('close')))
    for n, r in enumerate(todo, 1):
        path = f'/historical/markets/{r.ticker}/candlesticks' if r.source == 'hist' else f'/series/{r.series}/markets/{r.ticker}/candlesticks'
        d = get(sess, path, start_ts=r.tip - 12 * 3600, end_ts=r.tip, period_interval=60)
        have[r.ticker] = [((r.tip - x['end_period_ts']) // 60, close(x, 'yes_bid'), close(x, 'yes_ask'))
                          for x in d.get('candlesticks', []) if x['end_period_ts'] <= r.tip]
        time.sleep(.05)
        if n % 200 == 0 or n == len(todo):
            pickle.dump(have, open(file, 'wb'))
            print(f'  {n}/{len(todo)}', flush=True)
    return have


def pick(c, candles, entry):
    def quote(t):
        q = [x for x in candles.get(t, []) if x[0] >= entry and x[1] and x[2] and x[2] < 1]
        return q[-1][1:] if q else (np.nan, np.nan)
    c = c.assign(**dict(zip(('bid', 'ask'), np.array([quote(t) for t in c.ticker]).T)))
    c = c[c.ask.between(MIN_PRICE - 1e-6, MAX_PRICE + 1e-6) & (c.ask - c.bid <= MAX_SPREAD + 1e-6) & (c.chance >= c.ask)]
    c = c.assign(cost=c.ask + .07 * c.ask * (1 - c.ask))
    c = c.sort_values(['share40', 'chance', 'ticker'], ascending=False).drop_duplicates(['date', 'k'])
    return c[c.groupby(['date', 'stat']).cumcount() < PER_STAT].groupby('date').head(PER_DAY)


def summary(p):
    return dict(start=p.date.min(), end=p.date.max(), days=int(p.date.nunique()), picks=len(p), hits=int(p.win.sum()),
                hit_rate=round(float(p.win.mean()), 4), break_even=round(float(p.cost.mean()), 4),
                roi=round(float((p.win - p.cost).sum() / p.cost.sum()), 4), perfect_days=int(p.groupby('date').win.min().sum()))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--evaluate', action='store_true')
    ap.add_argument('--offline', action='store_true', help='box scores from scripts/data only')
    ap.add_argument('--cache', default=os.path.join(ROOT, 'scripts', 'data', 'kalshi_cache'))
    args = ap.parse_args()
    os.makedirs(args.cache, exist_ok=True)
    sess = requests.Session()
    disp = json.load(open(os.path.join(ROOT, 'lib', 'lock-model.json')))['dispersion']
    key = lock.name_key()
    if args.offline:
        logs = pd.read_csv(os.path.join(lock.DATA, 'lock_logs_seed.csv.gz'))
    else:
        logs = lock.with_seed('lock_logs_seed.csv.gz', 'player_game_logs',
                              'player_name,game_date,minutes,points,rebounds,assists,steals,blocks,fg3m,pra', date.today())
    logs['k'] = logs.player_name.map({n: key(n) for n in logs.player_name.unique()})
    logs = logs[logs.minutes >= lock.MIN_MINUTES].sort_values(['k', 'game_date', 'minutes']).drop_duplicates(['k', 'game_date'], keep='last')
    c = candidates(settled(sess, args.cache), logs, disp, tip_times(sess, args.cache))
    # Without a box score for the day before, "last 10 games" would be out of date.
    c = c[c.date <= (date.fromisoformat(logs.game_date.max()) + timedelta(days=1)).isoformat()]
    candles = add_prices(sess, c, args.cache)
    for entry in (0, 60, 120, 180, 300, 480):
        print(f'{entry:3d} min before tip', summary(pick(c, candles, entry)))
    p = pick(c, candles, ENTRY_MIN)
    print(p.assign(month=p.date.str[:7]).groupby('month').agg(n=('win', 'size'), hit=('win', 'mean'), cost=('cost', 'mean')).round(3))
    print(p.assign(season=np.where(p.date < '2026-10-01', '2025-26', '2026-27')).groupby(['stat', 'season']).agg(n=('win', 'size'), hit=('win', 'mean'), cost=('cost', 'mean')).round(3))
    if args.evaluate:
        return
    json.dump(dict(summary(p), entry_minutes=ENTRY_MIN), open(OUT, 'w'), indent=2)
    s = c.sample(40, random_state=7)
    json.dump([dict(stat=r.stat, strike=int(r.strike), values=[float(v) for v in r.values_], minutes=[float(v) for v in r.minutes],
                    chance=round(r.chance, 5), share40=round(float(r.share40), 5))
               for r in s.rename(columns={'values': 'values_'}).itertuples()], open(FIXTURE, 'w'))
    print('wrote', OUT)


if __name__ == '__main__':
    main()
