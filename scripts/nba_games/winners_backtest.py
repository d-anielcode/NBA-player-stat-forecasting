"""Replay the site's NBA winner rule (lib/kalshi/winners.ts) on every settled Kalshi winner contract.

    py -3.14 scripts/nba_games/winners_backtest.py              # update, report, write winners-backtest.json
    py -3.14 scripts/nba_games/winners_backtest.py --evaluate   # report only

The site looks at prices a few times a day and saves a team the first time it qualifies in the last
three hours before tip. The replay does the same at the times those jobs really run, buys at the ask
showing then and pays Kalshi's fee.
"""
from __future__ import annotations

import json
import pickle
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contracts as kalshi  # noqa: E402
import games  # noqa: E402
import margins  # noqa: E402
from game_picks import cost  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / 'lib' / 'kalshi' / 'winners-backtest.json'
# Same numbers as WINNER_RULE in lib/kalshi/winners.ts.
MIN_PRICE, MAX_PRICE, MAX_SPREAD, WINDOW_HOURS = .90, .97, .04, 3
# When the Vercel jobs in vercel.json ran on Dec 25-26, 2026 (UTC minutes into the day). They fire up to an hour late.
CHECKS = [14 * 60 + 59, 17 * 60 + 27, 20 * 60 + 3, 23 * 60 + 6, 60 + 9]


def favourites(sess: requests.Session) -> pd.DataFrame:
    """Each game's favourite: its winner contract, tip and result. A team under 75% is never near 90c."""
    m = games.load()
    m['fair'] = margins.fair_home(m['hml'].values.astype(float), m['aml'].values.astype(float))
    j, _ = kalshi.join([c for c in kalshi.contracts(sess) if c['kind'] == 'GAME'], m)
    j = j[j['result'].isin(['yes', 'no'])]
    g = m.loc[j['i']].reset_index(drop=True)
    j = j.reset_index(drop=True).assign(season=g['season'], date=g['day'].dt.strftime('%Y-%m-%d'),
                                        tip=(g['tip'] - pd.Timestamp(0, tz='UTC')).dt.total_seconds().astype(int))
    j['p'] = np.where(j['side'] == 'home', g['fair'], 1 - g['fair'])
    return j[~(j['p'] < .75)].reset_index(drop=True)


def add_prices(sess: requests.Session, d: pd.DataFrame) -> dict:
    """ticker -> [(unix time, yes bid, yes ask)] by the minute over the last four hours, oldest first."""
    file = kalshi.CACHE / 'winners.pkl'
    have = pickle.loads(file.read_bytes()) if file.exists() else {}
    todo = d[~d['ticker'].isin(have)]
    print(f'{len(d)} favourites, {len(todo)} prices to download', flush=True)

    def close(c, side):
        v = (c.get(side) or {}).get('close_dollars', (c.get(side) or {}).get('close'))
        return None if v is None else float(v)
    for n, r in enumerate(todo.itertuples(), 1):
        path = f'/historical/markets/{r.ticker}/candlesticks' if r.source == 'hist' else f'/series/{r.series}/markets/{r.ticker}/candlesticks'
        got = kalshi.get(sess, path, start_ts=r.tip - 4 * 3600, end_ts=r.tip, period_interval=1).get('candlesticks', [])
        have[r.ticker] = [(c['end_period_ts'], close(c, 'yes_bid'), close(c, 'yes_ask')) for c in got if c['end_period_ts'] <= r.tip]
        if n % 100 == 0 or n == len(todo):
            file.write_bytes(pickle.dumps(have))
            print(f'  {n}', flush=True)
    return have


def quote(candles: list, at: float) -> tuple[float, float] | None:
    past = [c for c in candles if c[0] <= at and c[1] is not None and c[2] is not None]
    return past[-1][1:] if past else None


def passes(q: tuple[float, float] | None) -> bool:
    return q is not None and q[0] > 0 and MIN_PRICE - 1e-9 <= q[1] <= MAX_PRICE + 1e-9 and q[1] - q[0] <= MAX_SPREAD + 1e-9


def check_times(tip: int, checks: list[int] = CHECKS, hours: float = WINDOW_HOURS) -> list[int]:
    """Unix times of the site's checks in the last `hours` before `tip`, oldest first."""
    day = tip - tip % 86_400
    return sorted(t for c in checks for t in (day - 86_400 + c * 60, day + c * 60) if 0 < tip - t <= hours * 3600)


def replay(d: pd.DataFrame, prices: dict, when) -> pd.DataFrame:
    """Buys each contract at the first time in `when(tip)` its price passes."""
    out = []
    for r in d.itertuples():
        for t in when(r.tip):
            q = quote(prices.get(r.ticker, []), t)
            if passes(q):
                out.append(dict(ticker=r.ticker, date=r.date, season=r.season, p=r.p, ask=q[1], cost=cost(q[1]), won=r.result == 'yes', before=(r.tip - t) / 60))
                break
    return pd.DataFrame(out)


def line(name: str, q: pd.DataFrame) -> None:
    if len(q):
        gain = q['won'] - q['cost']
        print(f"{name:34} {q['won'].sum():3} of {len(q):3} ({q['won'].mean():.1%}), {q['cost'].mean():.1%} to break even, "
              f"return {gain.sum() / q['cost'].sum():+.1%} ± {1.96 * gain.std() * len(q) ** .5 / q['cost'].sum():.1%}")


def main() -> None:
    with requests.Session() as sess:
        d = favourites(sess)
        prices = add_prices(sess, d)
    q = replay(d, prices, check_times)
    line('THE RULE', q)
    for season, x in q.groupby('season'):
        line(f'  {season}-{(season + 1) % 100} season', x)
    line('  sportsbooks also 80%+', q[q['p'] >= .8])
    line('  sportsbooks below that, or none', q[~(q['p'] >= .8)])
    print('for comparison')
    for late in (-30, 30):
        line(f'  jobs {late:+} minutes', replay(d, prices, lambda tip: check_times(tip, [c + late for c in CHECKS])))
    for before in (180, 120, 60, 10):
        line(f'  one check {before} minutes before', replay(d, prices, lambda tip: [tip - before * 60]))
    print(q[~q['won']][['ticker', 'ask', 'before']].to_string())
    print(f"{len(q) / q['date'].nunique():.1f} on days with any; {q['before'].median():.0f} minutes before tip at the median")
    if '--evaluate' not in sys.argv:
        OUT.write_text(json.dumps(dict(
            start=q['date'].min(), end=max(d['date']), picks=len(q), hits=int(q['won'].sum()), hit_rate=round(q['won'].mean(), 4),
            spring=int(q['date'].str[5:7].isin(['03', '04']).sum()),  # late in the season, when weak teams stop competing
            break_even=round(q['cost'].mean(), 4), roi=round(float((q['won'] - q['cost']).sum() / q['cost'].sum()), 4)), indent=2) + '\n')


if __name__ == '__main__':
    main()
