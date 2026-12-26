"""Today's confident NBA winner and spread picks at live Kalshi prices.

    py -3.14 scripts/nba_games/game_picks.py            # games in the next 24 hours
    py -3.14 scripts/nba_games/game_picks.py --save     # also add them to picks.csv
    py -3.14 scripts/nba_games/game_picks.py --grade    # settle saved picks and show the record

Best run 10 to 60 minutes before tip-off, once injuries are in the price: that is when the rule was tested.
Nothing here places a bet.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contracts as kalshi  # noqa: E402
import games  # noqa: E402
import margins  # noqa: E402

LEDGER = Path(__file__).resolve().parent / 'picks.csv'
MIN_CHANCE, MAX_GAP = .80, .05
WINNER, SPREAD = (.90, .97), (.80, .95)  # price paid


def cost(price):
    """Price plus Kalshi's fee, per $1 contract."""
    return price + .07 * price * (1 - price)


def choose(d: pd.DataFrame) -> pd.DataFrame:
    """At most one pick a game: the favourite to win at 90-97c, else the favourite to win by more than
    X points at 80-95c (dearest line). `d` holds YES contracts: i, kind, p, bid, ask, line."""
    d = d[(d['p'] >= MIN_CHANCE) & (d['ask'] - d['bid']).between(.001, MAX_GAP)]
    win = d[(d['kind'] == 'GAME') & d['ask'].between(*WINNER)].assign(rank=0)
    spread = d[(d['kind'] == 'SPREAD') & d['ask'].between(*SPREAD)].assign(rank=1)
    out = pd.concat([win, spread]).sort_values(['rank', 'ask', 'line'], ascending=[True, False, True], kind='stable').drop_duplicates('i')
    return out.assign(cost=cost(out['ask'])).drop(columns='rank')


def upcoming(hours: float) -> pd.DataFrame:
    now = pd.Timestamp.now(tz='UTC')
    rows = [e for month in {f'{now.tz_convert("America/New_York") + pd.Timedelta(hours=h):%Y%m}' for h in (-6, hours)} for e in games.month(month)]
    m = pd.DataFrame(rows).drop_duplicates('id')
    m['tip'] = pd.to_datetime(m['tip'], utc=True, format='ISO8601')
    m = m[m['tip'].between(now, now + pd.Timedelta(hours=hours)) & m['type'].isin([2, 3, 5])].reset_index(drop=True)
    m['day'] = m['tip'].dt.tz_convert('America/New_York').dt.tz_localize(None).dt.normalize()
    odds = [games.parse_odds(games.get(games.ODDS.format(i), limit=50).get('items', [])) for i in m['id']]
    return m.join(pd.DataFrame(odds, index=m.index, columns=['book', 'spread', 'hml', 'aml', 'total']))


def live(m: pd.DataFrame, coef: list[float]) -> pd.DataFrame:
    with requests.Session() as s:
        ms = []
        for kind in ('GAME', 'SPREAD'):
            cursor = None
            while True:
                d = kalshi.get(s, '/markets', series_ticker=f'KXNBA{kind}', status='open', limit=1000, **({'cursor': cursor} if cursor else {}))
                ms += [dict(x, kind=kind) for x in d.get('markets', [])]
                cursor = d.get('cursor')
                if not cursor or not d.get('markets'):
                    break
    j, _ = kalshi.join(ms, m)
    if j.empty:
        return j
    g = m.loc[j['i']].reset_index(drop=True)
    home = (j['side'] == 'home').values
    j['line'] = pd.to_numeric(j['floor_strike'], errors='coerce').fillna(0) if 'floor_strike' in j else 0.
    x = margins.inputs(g)
    j['p'] = np.where(home, margins.chance(x, j['line'].values, coef), 1 - margins.chance(x, -j['line'].values, coef))
    j['bid'], j['ask'] = pd.to_numeric(j['yes_bid_dollars']), pd.to_numeric(j['yes_ask_dollars'])
    j['tip'], j['game'], j['team'] = g['tip'], g['away'] + ' at ' + g['home'], np.where(home, g['home'], g['away'])
    return j


def grade() -> None:
    if not LEDGER.exists():
        print('No saved picks yet.')
        return
    d = pd.read_csv(LEDGER, dtype={'result': 'object'})
    with requests.Session() as s:
        for n in d.index[d['result'].isna()]:
            r = kalshi.get(s, f"/markets/{d.at[n, 'ticker']}").get('market') or kalshi.get(s, f"/historical/markets/{d.at[n, 'ticker']}").get('market') or {}
            if r.get('result') in ('yes', 'no'):
                d.at[n, 'result'] = r['result']
    d.to_csv(LEDGER, index=False)
    for name, q in [*d[d['result'].notna()].groupby('kind'), ('ALL', d[d['result'].notna()])]:
        if len(q):
            won = q['result'] == 'yes'
            print(f"{name:7} {won.sum()} of {len(q)} hit ({won.mean():.1%}), {q['cost'].mean():.1%} to break even, return {(won - q['cost']).sum() / q['cost'].sum():+.1%}")
    print(d['result'].isna().sum(), 'still open')


def main() -> None:
    a = argparse.ArgumentParser()
    a.add_argument('--hours', type=float, default=24)
    a.add_argument('--save', action='store_true')
    a.add_argument('--grade', action='store_true')
    a = a.parse_args()
    if a.grade:
        return grade()
    m = upcoming(a.hours)
    print(len(m), 'games,', int(m['spread'].notna().sum()), 'with sportsbook odds')
    m = m[m['spread'].notna()]
    j = live(m, json.loads(margins.OUT.read_text())['coef']) if len(m) else pd.DataFrame()
    d = choose(j) if len(j) else j
    if d.empty:
        print('No confident picks at the prices showing now.')
        return
    for r in d.sort_values('tip').itertuples():
        bet = 'to win' if r.kind == 'GAME' else f'to win by more than {r.line:g}'
        print(f"{r.tip.tz_convert('America/New_York'):%a %I:%M %p} ET  {r.game:11}  {r.team} {bet:26} {r.ask * 100:.0f}c, our chance {r.p:.0%}, {r.cost:.1%} to break even")
    if a.save:
        new = d.assign(saved=pd.Timestamp.now(tz='UTC').strftime('%Y-%m-%dT%H:%MZ'), result=np.nan)[['saved', 'tip', 'game', 'kind', 'team', 'line', 'ticker', 'p', 'ask', 'cost', 'result']]
        old = pd.read_csv(LEDGER) if LEDGER.exists() else new.iloc[:0]
        # One pick a game, first save wins, even if a different line qualifies later.
        new = new[~new['ticker'].str.split('-').str[1].isin(old['ticker'].astype(str).str.split('-').str[1])]
        pd.concat([old, new]).to_csv(LEDGER, index=False) if len(old) else new.to_csv(LEDGER, index=False)
        print('saved', len(new), 'new')


if __name__ == '__main__':
    main()
