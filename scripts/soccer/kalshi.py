"""Settled Kalshi soccer contracts with the prices they traded at before kickoff.

    py -3.14 scripts/soccer/kalshi.py     # download or update (kept in scripts/data/soccer_cache/kalshi)
"""
from __future__ import annotations

import difflib
import gzip
import json
import pickle
import re
import time
import unicodedata
from functools import lru_cache
from pathlib import Path

import pandas as pd
import requests

CACHE = Path(__file__).resolve().parents[1] / 'data' / 'soccer_cache' / 'kalshi'
BASE = 'https://api.elections.kalshi.com/trade-api/v2'
#: football-data league code -> Kalshi series prefix
LEAGUES = {'E0': 'EPL', 'E1': 'EFLCHAMPIONSHIP', 'SP1': 'LALIGA', 'I1': 'SERIEA', 'D1': 'BUNDESLIGA', 'F1': 'LIGUE1',
           'N1': 'EREDIVISIE', 'P1': 'LIGAPORTUGAL', 'T1': 'SUPERLIG', 'B1': 'BELGIANPL', 'SC0': 'SCOTTISHPREM',
           'D2': 'BUNDESLIGA2', 'SP2': 'LALIGA2', 'I2': 'SERIEB', 'F2': 'LIGUE2', 'G1': 'SLGREECE',
           'MLS': 'MLS', 'UCL': 'UCL', 'UEL': 'UEL', 'LIGAMX': 'LIGAMX', 'BRA': 'BRASILEIRO'}
KINDS = ('GAME', 'SPREAD', 'TOTAL')
KEEP = ('ticker', 'event_ticker', 'title', 'yes_sub_title', 'floor_strike', 'result', 'occurrence_datetime', 'expected_expiration_time',
        'open_time', 'close_time', 'volume_fp', 'rules_primary')


def get(sess: requests.Session, path: str, **params) -> dict:
    for attempt in range(10):
        try:
            r = sess.get(BASE + path, params=params, timeout=40)
            if r.status_code == 404:
                return {}
            if r.status_code != 429 and r.status_code < 500:
                r.raise_for_status()
                return r.json()
        except (requests.ConnectionError, requests.Timeout):
            pass
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'Kalshi {path} kept failing')


def markets(sess: requests.Session) -> list[dict]:
    CACHE.mkdir(parents=True, exist_ok=True)
    rows = {}
    for lg, prefix in LEAGUES.items():
        for kind in KINDS:
            for source, path, extra in (('hist', '/historical/markets', {}), ('live', '/markets', {'status': 'settled'})):
                file = CACHE / f'{prefix}{kind}_{source}.json.gz'
                if not file.exists() or time.time() - file.stat().st_mtime > 86_400:
                    out, cursor = [], None
                    while True:
                        d = get(sess, path, series_ticker=f'KX{prefix}{kind}', limit=1000, **extra, **({'cursor': cursor} if cursor else {}))
                        out += [{k: m.get(k) for k in KEEP} for m in d.get('markets', [])]
                        cursor = d.get('cursor')
                        if not cursor or not d.get('markets'):
                            break
                    with gzip.open(file, 'wt', encoding='utf-8') as f:
                        json.dump(out, f)
                with gzip.open(file, 'rt', encoding='utf-8') as f:
                    for m in json.load(f):
                        rows.setdefault(m['ticker'], dict(m, league=lg, kind=kind, source=source, series=f'KX{prefix}{kind}'))
    return list(rows.values())


# ── Matching contracts to matches ───────────────────────────────────────────

GAME_RE = re.compile(r'(?:wins the|result of the|goals? in the|scored in the|in the) (.+?) (vs|at) (.+?) (?:professional|EPL|La Liga|Serie A|Bundesliga|Ligue 1|MLS|UEFA|soccer)')
MONTHS = {m: i + 1 for i, m in enumerate('JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split())}
# Kalshi name -> football-data name, where spelling alone doesn't match them.
ALIAS = {
    'nottingham': "nott'm forest", 'enschede': 'twente', 'heart of midlothian': 'hearts', 'stade rennais': 'rennes', 'stade brest 29': 'brest',
    '1. fc cologne': 'fc koln', '1. fc koln': 'fc koln', 'celta fortuna': 'celta b', 'vicente barcelos': 'gil vicente', 'madeira': 'maritimo',
    'sheffield wed': 'sheffield weds', 'm´gladbach': "m'gladbach", 'mgladbach': "m'gladbach", 'dundee fc': 'dundee',
    'manchester united': 'man united', 'manchester city': 'man city', 'nottingham forest': "nott'm forest", 'wolverhampton': 'wolves',
    'west bromwich albion': 'west brom', 'west bromwich': 'west brom', 'queens park rangers': 'qpr', 'sheffield wednesday': 'sheffield weds', 'bilbao': 'ath bilbao',
    'athletic bilbao': 'ath bilbao', 'athletic club': 'ath bilbao', 'atletico madrid': 'ath madrid', 'atletico': 'ath madrid', 'real sociedad': 'sociedad', 'rayo vallecano': 'vallecano',
    'espanyol': 'espanol', 'celta vigo': 'celta', 'real betis': 'betis', 'deportivo la coruna': 'la coruna', 'sporting gijon': 'sp gijon', 'racing santander': 'santander',
    'inter milan': 'inter', 'internazionale': 'inter', 'ac milan': 'milan', 'as roma': 'roma', 'hellas verona': 'verona',
    'paris saint-germain': 'paris sg', 'psg': 'paris sg', 'saint-etienne': 'st etienne', 'saint etienne': 'st etienne',
    'borussia dortmund': 'dortmund', 'bayer leverkusen': 'leverkusen', 'eintracht frankfurt': 'ein frankfurt', 'frankfurt': 'ein frankfurt',
    "borussia monchengladbach": "m'gladbach", 'monchengladbach': "m'gladbach", 'gladbach': "m'gladbach", 'fc koln': 'fc koln', 'koln': 'fc koln', 'cologne': 'fc koln', 'st. pauli': 'st pauli',
    'hamburger sv': 'hamburg', 'hertha berlin': 'hertha', 'psv eindhoven': 'psv eindhoven', 'psv': 'psv eindhoven', 'az alkmaar': 'az alkmaar', 'alkmaar': 'az alkmaar', 'nec nijmegen': 'nijmegen', 'nec': 'nijmegen',
    'fortuna sittard': 'for sittard', 'sittard': 'for sittard', 'pec zwolle': 'zwolle', 'sporting cp': 'sp lisbon', 'sporting': 'sp lisbon', 'sporting lisbon': 'sp lisbon',
    'braga': 'sp braga', 'vitoria guimaraes': 'guimaraes', 'vitoria de guimaraes': 'guimaraes', 'vitoria sc': 'guimaraes', 'istanbul basaksehir': 'buyuksehyr', 'basaksehir': 'buyuksehyr', 'gaziantep': 'gaziantep',
    'union saint-gilloise': 'st. gilloise', 'union sg': 'st. gilloise', 'royale union saint-gilloise': 'st. gilloise', 'saint-gilloise': 'st. gilloise', 'club brugge': 'club brugge', 'sint-truiden': 'st truiden',
    'standard liege': 'standard', 'oud-heverlee leuven': 'oud-heverlee leuven', 'leuven': 'oud-heverlee leuven', 'paok': 'paok', 'olympiacos': 'olympiakos', 'aek athens': 'aek', 'greuther furth': 'greuther furth',
}


def plain(s: str) -> str:
    s = unicodedata.normalize('NFKD', s.replace('ø', 'o').replace('ß', 'ss').replace('ı', 'i')).encode('ascii', 'ignore').decode().lower().strip()
    return re.sub(r'\s+', ' ', s)


def core(s: str) -> str:
    return re.sub(r'\b(fc|cf|sc|afc|ac|as|sv|vfl|vfb|tsv|1\.|cd|ud|rc|ss|us|ssc|sk|kv|krc|de|the|1899|1846|04|05|96|98)\b|[^a-z ]', ' ', s).strip()


@lru_cache(maxsize=None)
def similar(a: str, b: str) -> float:
    a, b = plain(a), plain(b)
    a = ALIAS.get(a, a)
    if a == b:
        return 1.
    x, y = core(a), core(b)
    if x and y and (x in y or y in x):
        return .9
    # Man United / Man City, Sheffield United / Sheffield Weds: the shared word says nothing.
    v, w = x.split(), y.split()
    if len(v) > 1 and len(w) > 1 and v[0] == w[0]:
        x, y = ' '.join(v[1:]), ' '.join(w[1:])
    return difflib.SequenceMatcher(None, x or a, y or b).ratio()


def teams_of(m: dict) -> tuple[str, str] | None:
    g = GAME_RE.search(m.get('rules_primary') or '')
    return (g[1], g[3]) if g else None


def event_day(ticker: str) -> pd.Timestamp | None:
    g = re.search(r'-(\d\d)([A-Z]{3})(\d\d)', ticker)
    return pd.Timestamp(2000 + int(g[1]), MONTHS[g[2]], int(g[3])) if g else None


def join(ms: list[dict], matches: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    """One row per contract with the match it settles on; also the games that found no match."""
    by_day: dict = {}
    names = dict(zip(matches.index, zip(matches['home'], matches['away'])))
    for r in matches[['league', 'date', 'home', 'away']].itertuples():
        by_day.setdefault((r.league, r.date), []).append((r.Index, r.home, r.away))
    memo, out, lost = {}, [], {}
    for m in ms:
        t, day = teams_of(m), event_day(m['event_ticker'])
        if t is None or day is None:
            continue
        key = (m['league'], day, t)
        if key not in memo:
            best = (0., None)
            for off in (0, 1, -1):
                for i, h, a in by_day.get((m['league'], day + pd.Timedelta(days=off)), []):
                    s1, s2 = min(similar(t[0], h), similar(t[1], a)), min(similar(t[1], h), similar(t[0], a))
                    best = max(best, (max(s1, s2), i), key=lambda z: z[0])
            memo[key] = best[1] if best[0] >= .62 else None
            if memo[key] is None:
                lost[key] = best
        if memo[key] is None:
            continue
        i = memo[key]
        side = None
        if m['kind'] != 'TOTAL':
            who = re.sub(r' wins.*', '', m.get('yes_sub_title') or m['title'])
            if who == 'Tie':
                side = 'draw'
            else:
                h, a = names[i]
                side = 'home' if similar(who, h) > similar(who, a) else 'away'
        out.append(dict(m, i=i, side=side))
    return pd.DataFrame(out), lost


# ── Prices ──────────────────────────────────────────────────────────────────

def add_prices(rows: pd.DataFrame, hours: int = 24) -> dict:
    """ticker -> hourly (minutes before kickoff, yes bid, yes ask), oldest first. `rows` needs ticker, series, source, kick (unix)."""
    file = CACHE / 'candles.pkl'
    have = pickle.loads(file.read_bytes()) if file.exists() else {}
    todo = rows[~rows['ticker'].isin(have)]
    print(f'{len(rows)} contracts, {len(todo)} prices to download', flush=True)

    def val(c, side):
        v = (c.get(side) or {}).get('close_dollars', (c.get(side) or {}).get('close'))
        return None if v is None else float(v)
    with requests.Session() as sess:
        for n, r in enumerate(todo.itertuples(), 1):
            path = f'/historical/markets/{r.ticker}/candlesticks' if r.source == 'hist' else f'/series/{r.series}/markets/{r.ticker}/candlesticks'
            d = get(sess, path, start_ts=r.kick - hours * 3600, end_ts=r.kick, period_interval=60)
            have[r.ticker] = [((r.kick - c['end_period_ts']) // 60, val(c, 'yes_bid'), val(c, 'yes_ask')) for c in d.get('candlesticks', []) if c['end_period_ts'] <= r.kick]
            if n % 500 == 0 or n == len(todo):
                file.write_bytes(pickle.dumps(have))
                print(f'  {n}/{len(todo)}', flush=True)
    return have


if __name__ == '__main__':
    with requests.Session() as s:
        ms = markets(s)
    import collections
    c = collections.Counter((m['league'], m['kind'], m['source']) for m in ms)
    first = {}
    for m in ms:
        first[m['league']] = min(first.get(m['league'], '9'), m['close_time'] or '9')
    for k in sorted(c):
        print(k, c[k], first[k[0]][:10])
