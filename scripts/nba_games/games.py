"""NBA results with opening and closing sportsbook odds, cached on disk.

    py -3.14 scripts/nba_games/games.py     # download what's missing (first run about 30 minutes)

Schedule, scores and odds from 2022-23 on: ESPN. Odds for 2011-12 to 2021-22: the SportsbookReview
archive at github.com/flancast90/sportsbookreview-scraper.
"""
from __future__ import annotations

import gzip
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd
import requests

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from kalshi_edges.teams import canon  # noqa: E402

CACHE = Path(__file__).resolve().parents[1] / 'data' / 'nba_cache'
SCOREBOARD = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard'
ODDS = 'https://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/events/{0}/competitions/{0}/odds'
ARCHIVE = 'https://raw.githubusercontent.com/flancast90/sportsbookreview-scraper/main/data/nba_archive_10Y.json'
FIRST, ESPN_ODDS_FROM = 2011, 2022  # season start years
#: Sportsbooks to trust, best first. "Live Odds" rows are in-game prices and never used.
BOOKS = ['DraftKings', 'Draft Kings', 'ESPN BET', 'Caesars Sportsbook (New Jersey)', 'Caesars Sportsbook', 'MGM', 'consensus']
ARCHIVE_TEAMS = {
    'Hawks': 'ATL', 'Celtics': 'BOS', 'Nets': 'BKN', 'NewJersey': 'BKN', 'Hornets': 'CHA', 'Bobcats': 'CHA', 'Bulls': 'CHI', 'Cavaliers': 'CLE', 'Mavericks': 'DAL', 'Nuggets': 'DEN',
    'Pistons': 'DET', 'Warriors': 'GSW', 'Golden State': 'GSW', 'Rockets': 'HOU', 'Pacers': 'IND', 'Clippers': 'LAC', 'Lakers': 'LAL', 'Grizzlies': 'MEM', 'Heat': 'MIA',
    'Bucks': 'MIL', 'Timberwolves': 'MIN', 'Pelicans': 'NOP', 'Knicks': 'NYK', 'Thunder': 'OKC', 'Magic': 'ORL', '76ers': 'PHI', 'Sixers': 'PHI', 'Seventysixers': 'PHI', 'Suns': 'PHX',
    'Trailblazers': 'POR', 'Trail Blazers': 'POR', 'Kings': 'SAC', 'Spurs': 'SAS', 'Raptors': 'TOR', 'Jazz': 'UTA', 'Wizards': 'WAS',
}


def get(url: str, **params) -> dict:
    for attempt in range(6):
        try:
            r = requests.get(url, params=params, timeout=40)
            if r.status_code == 404:
                return {}
            if r.status_code == 200:
                return r.json()
        except (requests.RequestException, ValueError):
            pass
        time.sleep(2 ** attempt)
    raise RuntimeError(f'{url} kept failing')


def season_of(day: pd.Timestamp) -> int:
    """2020-21 ran to July; 2019-20 ran to October 2020."""
    return day.year if day.month >= 10 and not (day.year == 2020 and day.month < 12) else day.year - 1


def month(yyyymm: str) -> list[dict]:
    """Every game ESPN lists for a month, played or not."""
    out = {}
    for e in get(SCOREBOARD, dates=yyyymm, limit=500).get('events', []):
        c = e['competitions'][0]
        side = {t['homeAway']: t for t in c['competitors']}
        out[e['id']] = dict(id=e['id'], tip=e['date'], type=e['season']['type'], done=e['status']['type']['completed'], neutral=c.get('neutralSite', False),
                            home=canon(side['home']['team'].get('abbreviation')), away=canon(side['away']['team'].get('abbreviation')),
                            hs=side['home'].get('score'), as_=side['away'].get('score'))
    return list(out.values())


def schedule() -> list[dict]:
    today, rows = pd.Timestamp.now(tz='America/New_York').tz_localize(None).normalize(), []
    for start in pd.date_range(f'{FIRST}-10-01', today, freq='MS'):
        file = CACHE / 'months' / f'{start:%Y%m}.json.gz'
        settled = (start + pd.offsets.MonthEnd(0) + pd.Timedelta(days=2)).timestamp()
        # A month saved before it was over is refreshed every few hours.
        if not file.exists() or (file.stat().st_mtime < settled and time.time() - file.stat().st_mtime > 3 * 3600):
            file.parent.mkdir(parents=True, exist_ok=True)
            with gzip.open(file, 'wt') as f:
                json.dump(month(f'{start:%Y%m}'), f)
        with gzip.open(file, 'rt') as f:
            rows += json.load(f)
    return rows


def _num(x) -> float:
    try:
        return float(str(x).replace('EVEN', '100').replace('PK', '0'))
    except ValueError:
        return np.nan


def parse_odds(items: list[dict]) -> dict:
    """The best-trusted book's opening and closing line. Home side: negative spread = favourite."""
    by = {i['provider']['name']: i for i in items if 'Live' not in i['provider']['name']}
    for name in BOOKS:
        i = by.get(name)
        if not i or i.get('spread') is None:
            continue
        h, a = i.get('homeTeamOdds') or {}, i.get('awayTeamOdds') or {}

        def at(side, when, key):
            return _num(((side.get(when) or {}).get(key) or {}).get('american'))
        first = lambda *v: next((x for x in v if np.isfinite(x)), np.nan)  # noqa: E731
        return dict(book=name, spread=first(at(h, 'close', 'pointSpread'), _num(i.get('spread'))), hml=first(at(h, 'close', 'moneyLine'), _num(h.get('moneyLine'))),
                    aml=first(at(a, 'close', 'moneyLine'), _num(a.get('moneyLine'))), total=_num(i.get('overUnder')), h_so=first(at(h, 'close', 'spread'), _num(h.get('spreadOdds'))),
                    a_so=first(at(a, 'close', 'spread'), _num(a.get('spreadOdds'))), o_spread=at(h, 'open', 'pointSpread'), o_hml=at(h, 'open', 'moneyLine'), o_aml=at(a, 'open', 'moneyLine'))
    return {}


def espn_odds(ids: list[str]) -> dict[str, dict]:
    file = CACHE / 'espn_odds.json.gz'
    have = json.load(gzip.open(file, 'rt')) if file.exists() else {}
    todo = [i for i in ids if i not in have]
    if todo:
        print(len(todo), 'games need odds', flush=True)
    for s in range(0, len(todo), 400):
        with ThreadPoolExecutor(4) as pool:
            for i, d in zip(todo[s:s + 400], pool.map(lambda i: get(ODDS.format(i), limit=50), todo[s:s + 400])):
                have[i] = parse_odds(d.get('items', []))
        with gzip.open(file, 'wt') as f:
            json.dump(have, f)
        print('  ', s + len(todo[s:s + 400]), flush=True)
    return have


def archive_odds() -> pd.DataFrame:
    file = CACHE / 'archive.json'
    if not file.exists():
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(json.dumps(get(ARCHIVE)))
    a = pd.DataFrame(json.loads(file.read_text()))
    out = pd.DataFrame({'day': pd.to_datetime(a['date'].astype(float).astype(int).astype(str)), 'home': a['home_team'].map(ARCHIVE_TEAMS), 'away': a['away_team'].map(ARCHIVE_TEAMS), 'book': 'archive'})
    for k, c in dict(spread='home_close_spread', o_spread='home_open_spread', hml='home_close_ml', aml='away_close_ml', total='close_over_under', a_hs='home_final', a_as='away_final').items():
        out[k] = pd.to_numeric(a[c], errors='coerce')
    # Some rows have the spread and total swapped, or the wrong team as favourite: the moneyline settles both.
    size, total = np.minimum(out['spread'].abs(), out['total']), np.maximum(out['spread'].abs(), out['total'])
    ok = (size < 35) & total.between(150, 280) & (out['hml'].abs() >= 100) & (out['aml'].abs() >= 100)
    out['spread'] = np.where(out['hml'] < out['aml'], -size, size)
    out['total'] = total
    out.loc[~ok, ['spread', 'o_spread', 'hml', 'aml', 'total']] = np.nan
    return out


def load() -> pd.DataFrame:
    """One row per finished regular-season or playoff game, oldest first."""
    m = pd.DataFrame(schedule())
    m = m[m['done'] & m['type'].isin([2, 3, 5]) & m['home'].isin(ARCHIVE_TEAMS.values()) & m['away'].isin(ARCHIVE_TEAMS.values())].copy()
    m['tip'] = pd.to_datetime(m['tip'], utc=True, format='ISO8601')
    m['day'] = m['tip'].dt.tz_convert('America/New_York').dt.tz_localize(None).dt.normalize()
    m['season'] = m['day'].map(season_of)
    m['hs'], m['as'] = pd.to_numeric(m['hs']), pd.to_numeric(m.pop('as_'))
    m = m.drop_duplicates('id')
    new = m[m['season'] >= ESPN_ODDS_FROM]
    odds = espn_odds(new['id'].tolist())
    new = new.join(pd.DataFrame([odds[i] for i in new['id']], index=new.index))
    old = m[m['season'] < ESPN_ODDS_FROM].merge(archive_odds().drop_duplicates(['day', 'home', 'away']), on=['day', 'home', 'away'], how='left')
    # The archive mixes a few games up; keep its odds only where its final score agrees.
    bad = (old['a_hs'] != old['hs']) | (old['a_as'] != old['as'])
    old.loc[bad, ['spread', 'o_spread', 'hml', 'aml', 'total']] = np.nan
    m = pd.concat([old.drop(columns=['a_hs', 'a_as']), new], ignore_index=True)
    m['margin'] = m['hs'] - m['as']
    return m[m['margin'] != 0].sort_values(['tip', 'id'], kind='stable').reset_index(drop=True)


if __name__ == '__main__':
    d = load()
    print(len(d), d['day'].min().date(), d['day'].max().date())
    print(d.groupby('season')[['id', 'spread', 'hml', 'total', 'o_spread', 'o_hml']].count().to_string())
    print(d.groupby('season')['book'].agg(lambda s: s.value_counts().head(3).to_dict()).to_string())
