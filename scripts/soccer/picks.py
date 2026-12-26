"""Confident soccer picks for upcoming games, at live Kalshi prices.

    py -3.14 scripts/soccer/picks.py            # list the next 3 days
    py -3.14 scripts/soccer/picks.py --days 7
    py -3.14 scripts/soccer/picks.py --save     # also add today's picks to picks.csv
    py -3.14 scripts/soccer/picks.py --grade    # settle saved picks and print the record

The chance comes from bookmaker odds (football-data's fixture list) through model.json. Games it
doesn't list yet use the goals Kalshi's own prices imply, marked "kalshi": those can be confident
but can't show that a price is good.
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests

import data
import features as F
import kalshi
import model

HERE = Path(__file__).resolve().parent
LOG = HERE / 'picks.csv'
MIN_CHANCE, MIN_PRICE, MAX_PRICE, MAX_SPREAD = .80, .75, .93, .04
FAIR = -.01               # cost may exceed the chance by at most a cent
PER_DAY, PER_KIND = 5, 2  # and one per match
LEFT_OUT = ('away', 'home-1.5', 'away-1.5')  # under 80% or barely tested on unseen seasons
FIELDS = ['saved_at', 'kickoff', 'match', 'pick', 'kind', 'ticker', 'side', 'chance', 'price', 'cost', 'odds_from', 'result', 'won']


def cost(price: float) -> float:
    return price + .07 * price * (1 - price)


def fixtures() -> pd.DataFrame:
    """Upcoming matches with the expected goals their bookmaker odds imply."""
    text = requests.get(f'{data.BASE}/fixtures.csv', timeout=60).content.decode('utf-8-sig', 'replace')
    d = pd.read_csv(io.StringIO(text))
    odds = {k: pd.to_numeric(d[c], errors='coerce') for k, c in {'h': 'AvgH', 'd': 'AvgD', 'a': 'AvgA', 'o': 'Avg>2.5', 'u': 'Avg<2.5'}.items()}
    p, t = F.devig(odds['h'].values, odds['d'].values, odds['a'].values), F.devig(odds['o'].values, odds['u'].values)
    lh, la = F.implied_goals(p[:, 0], p[:, 2], t[:, 0])
    out = pd.DataFrame({'league': d['Div'], 'date': pd.to_datetime(d['Date'], format='%d/%m/%Y'), 'home': d['HomeTeam'].str.strip(), 'away': d['AwayTeam'].str.strip(), 'lh': lh, 'la': la})
    return out[out['lh'].notna()].reset_index(drop=True)


def quote(m: dict, side: str) -> float | None:
    v = m.get(f'{side}_dollars')
    return float(v) if v not in (None, '') and 0 < float(v) < 1 else None


def games(sess: requests.Session, until: datetime) -> dict:
    """(league, event suffix) -> kickoff, teams and open contracts."""
    out: dict = {}
    for lg, prefix in kalshi.LEAGUES.items():
        for kind in kalshi.KINDS:
            cursor = None
            while True:
                d = kalshi.get(sess, '/markets', series_ticker=f'KX{prefix}{kind}', status='open', limit=1000, **({'cursor': cursor} if cursor else {}))
                for m in d.get('markets', []):
                    g = out.setdefault((lg, m['event_ticker'].split('-', 1)[1]), {'league': lg, 'markets': [], 'kick': None, 'teams': None})
                    g['markets'].append(dict(m, kind=kind))
                    if kind == 'GAME':
                        g['teams'] = kalshi.teams_of(m)
                        if m.get('occurrence_datetime'):  # listed as kickoff + 3 hours
                            g['kick'] = datetime.fromisoformat(m['occurrence_datetime'].replace('Z', '+00:00')) - timedelta(hours=3)
                cursor = d.get('cursor')
                if not cursor or not d.get('markets'):
                    break
    now = datetime.now(timezone.utc)
    return {k: g for k, g in out.items() if g['kick'] and g['teams'] and now < g['kick'] < until}


def goals_from_kalshi(g: dict) -> tuple[float, float] | None:
    mid = {}
    for m in g['markets']:
        b, a = quote(m, 'yes_bid'), quote(m, 'yes_ask')
        if b is None or a is None or a - b > .06:
            continue
        who = m.get('yes_sub_title') or ''
        if m['kind'] == 'GAME':
            mid['d' if who == 'Tie' else 'h' if kalshi.similar(who, g['teams'][0]) > kalshi.similar(who, g['teams'][1]) else 'a'] = (a + b) / 2
        elif m['kind'] == 'TOTAL' and m.get('floor_strike') == 2.5:
            mid['o'] = (a + b) / 2
    if len(mid) < 4:
        return None
    s = mid['h'] + mid['d'] + mid['a']
    lh, la = F.implied_goals(np.array([mid['h'] / s]), np.array([mid['a'] / s]), np.array([mid['o']]))
    return (float(lh[0]), float(la[0])) if np.isfinite(lh[0]) else None


def contract(m: dict, teams: tuple[str, str], side: str) -> tuple[str, str] | None:
    """(model bet, plain-English pick) for one side of a contract, if the model prices it."""
    line = m.get('floor_strike')
    if m['kind'] == 'TOTAL':
        return (f'over{line}', f'Over {line} goals') if side == 'yes' else (f'under{line}', f'Under {line} goals')
    who = re.sub(r' wins.*', '', m.get('yes_sub_title') or '')
    if who == 'Tie':
        return ('draw', 'Draw') if side == 'yes' else None
    home = kalshi.similar(who, teams[0]) > kalshi.similar(who, teams[1])
    me, other, them = ('home', 'away', teams[1]) if home else ('away', 'home', teams[0])
    if m['kind'] == 'GAME':
        return (me, f'{who} to win') if side == 'yes' else (f'{other}_or_draw', f'{them} to win or draw')
    return (f'{me}-{line}', f'{who} -{line}') if side == 'yes' else (f'{other}+{line}', f'{them} +{line}')


def find(sess: requests.Session, days: int) -> pd.DataFrame:
    coef = {b: tuple(v) for b, v in json.loads(model.OUT.read_text(encoding='utf-8'))['coef'].items()}
    book, rows = fixtures(), []
    for g in games(sess, datetime.now(timezone.utc) + timedelta(days=days)).values():
        home, away = g['teams']
        near = book[(book['league'] == g['league']) & ((book['date'] - pd.Timestamp(g['kick'].date())).abs() <= pd.Timedelta(days=1))]
        hit = [r for r in near.itertuples() if min(kalshi.similar(home, r.home), kalshi.similar(away, r.away)) >= .62]
        goals, src = ((hit[0].lh, hit[0].la), 'bookmakers') if hit else (goals_from_kalshi(g), 'kalshi')
        if goals is None:
            continue
        p = model.predict([goals[0]], [goals[1]], coef).iloc[0]
        for m in g['markets']:
            bid, ask = quote(m, 'yes_bid'), quote(m, 'yes_ask')
            if bid is None or ask is None or ask - bid > MAX_SPREAD + 1e-9:
                continue
            for side, price in (('yes', ask), ('no', round(1 - bid, 4))):
                c = contract(m, g['teams'], side)
                if c is None or c[0] not in p or c[0] in LEFT_OUT or p[c[0]] < MIN_CHANCE or not MIN_PRICE <= price <= MAX_PRICE:
                    continue
                rows.append({'kickoff': g['kick'].isoformat(), 'match': f'{home} vs {away}', 'pick': c[1], 'kind': model.KIND[c[0]], 'ticker': m['ticker'], 'side': side,
                             'chance': round(float(p[c[0]]), 3), 'price': price, 'cost': round(cost(price), 4), 'odds_from': src})
    if not rows:
        return pd.DataFrame(columns=FIELDS)
    d = pd.DataFrame(rows)
    d['value'] = d['chance'] - d['cost']
    d['day'] = pd.to_datetime(d['kickoff']).dt.tz_convert('America/New_York').dt.date
    d = d.sort_values(['value', 'chance', 'ticker'], ascending=False).drop_duplicates('match')
    d = d[d.groupby(['day', 'kind']).cumcount() < PER_KIND].groupby('day').head(PER_DAY)
    d['fair'] = (d['value'] >= FAIR) & (d['odds_from'] == 'bookmakers')
    return d.sort_values('kickoff').reset_index(drop=True)


def saved() -> list[dict]:
    if not LOG.exists():
        return []
    with LOG.open(encoding='utf-8', newline='') as f:
        return list(csv.DictReader(f))


def write(rows: list[dict]) -> None:
    with LOG.open('w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, FIELDS, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


def grade(sess: requests.Session) -> None:
    rows = saved()
    for r in rows:
        if not r['result']:
            m = kalshi.get(sess, f"/markets/{r['ticker']}").get('market') or {}
            if m.get('result') in ('yes', 'no'):
                r.update(result=m['result'], won=int(m['result'] == r['side']))
            elif m.get('result'):
                r['result'] = 'void'
    write(rows)
    done = [r for r in rows if r['won'] != '']
    if not done:
        return print('No settled picks yet.')
    won, paid = sum(int(r['won']) for r in done), sum(float(r['cost']) for r in done)
    print(f'{won} of {len(done)} hit ({won / len(done):.1%}); {paid / len(done):.1%} needed to break even; return {(won - paid) / paid:+.1%}')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=int, default=3)
    ap.add_argument('--save', action='store_true')
    ap.add_argument('--grade', action='store_true')
    a = ap.parse_args()
    with requests.Session() as sess:
        if a.grade:
            return grade(sess)
        d = find(sess, a.days)
    if d.empty:
        return print('No confident picks at a usable price in this window.')
    for day, g in d.groupby('day'):
        print(f'\n{day:%a %b %d}')
        for r in g.itertuples():
            note = 'fair price' if r.fair else 'no bookmaker odds yet' if r.odds_from == 'kalshi' else f'{-r.value * 100:.0f}c too expensive'
            print(f'  {r.chance:.0%}  {r.pick:32} {r.match:38} buy {r.side.upper():3} at {r.price * 100:.0f}c  ({note})')
    if a.save:
        old = saved()
        have = {(r['ticker'], r['side']) for r in old}
        now = datetime.now(timezone.utc).isoformat(timespec='seconds')
        new = [dict(r, saved_at=now, result='', won='') for r in d[d['fair']].to_dict('records') if (r['ticker'], r['side']) not in have]
        write(old + new)
        print(f'\nSaved {len(new)} fairly priced picks to {LOG.name}.')


if __name__ == '__main__':
    main()
