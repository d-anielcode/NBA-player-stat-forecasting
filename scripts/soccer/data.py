"""Soccer results with bookmaker odds from football-data.co.uk, cached on disk.

    py -3.14 scripts/soccer/data.py            # download what's missing, refresh the current season
"""
from __future__ import annotations

import io
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd

CACHE = Path(__file__).resolve().parents[1] / 'data' / 'soccer_cache'
BASE = 'https://football-data.co.uk'
LEAGUES = ['E0', 'E1', 'E2', 'E3', 'EC', 'SC0', 'SC1', 'SC2', 'SC3', 'D1', 'D2', 'I1', 'I2', 'SP1', 'SP2',
           'F1', 'F2', 'N1', 'B1', 'P1', 'T1', 'G1']
FIRST, CURRENT = 2005, 2026  # season start years


def fetch(path: str, dest: Path, refresh: bool = False) -> Path | None:
    if dest.exists() and not refresh:
        return dest
    for attempt in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(f'{BASE}/{path}', headers={'User-Agent': 'python'}), timeout=60) as r:
                body = r.read()
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(body)
            return dest
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
        except OSError:
            pass
        time.sleep(2 ** attempt)
    raise RuntimeError(f'could not download {path}')


def download(refresh: bool = True) -> None:
    for y in range(FIRST, CURRENT + 1):
        season = f'{y % 100:02d}{(y + 1) % 100:02d}'
        for lg in LEAGUES:
            fetch(f'mmz4281/{season}/{lg}.csv', CACHE / season / f'{lg}.csv', refresh and y == CURRENT)


ODDS = {
    # name: column candidates, best first. "open" = collected days before, "close" = at kickoff.
    'oh': ['PSH', 'B365H', 'AvgH', 'BbAvH'], 'od': ['PSD', 'B365D', 'AvgD', 'BbAvD'], 'oa': ['PSA', 'B365A', 'AvgA', 'BbAvA'],
    'ah_h': ['AvgH', 'BbAvH', 'B365H'], 'ah_d': ['AvgD', 'BbAvD', 'B365D'], 'ah_a': ['AvgA', 'BbAvA', 'B365A'],
    'mh': ['MaxH', 'BbMxH'], 'md': ['MaxD', 'BbMxD'], 'ma': ['MaxA', 'BbMxA'],
    'ch': ['PSCH', 'AvgCH', 'B365CH'], 'cd': ['PSCD', 'AvgCD', 'B365CD'], 'ca': ['PSCA', 'AvgCA', 'B365CA'],
    'o25': ['Avg>2.5', 'BbAv>2.5', 'B365>2.5', 'P>2.5'], 'u25': ['Avg<2.5', 'BbAv<2.5', 'B365<2.5', 'P<2.5'],
    'co25': ['AvgC>2.5', 'PC>2.5', 'B365C>2.5'], 'cu25': ['AvgC<2.5', 'PC<2.5', 'B365C<2.5'],
    'hcap': ['AHh', 'BbAHh'], 'hcap_h': ['AvgAHH', 'BbAvAHH', 'B365AHH'], 'hcap_a': ['AvgAHA', 'BbAvAHA', 'B365AHA'],
    'chcap': ['AHCh'], 'chcap_h': ['AvgCAHH', 'PCAHH', 'B365CAHH'], 'chcap_a': ['AvgCAHA', 'PCAHA', 'B365CAHA'],
}
STATS = ['HTHG', 'HTAG', 'HS', 'AS', 'HST', 'AST', 'HC', 'AC', 'HR', 'AR']


def load() -> pd.DataFrame:
    """One row per match, oldest first."""
    frames = []
    for f in sorted(CACHE.glob('*/*.csv')):
        raw = f.read_bytes()
        text = raw.decode('utf-8-sig', 'replace') if raw[:3] == b'\xef\xbb\xbf' else raw.decode('latin-1')
        df = pd.read_csv(io.StringIO(text), on_bad_lines='skip', low_memory=False)
        df.columns = [str(c).strip() for c in df.columns]
        if 'HomeTeam' not in df or 'FTHG' not in df:
            continue
        df = df.dropna(subset=['HomeTeam', 'AwayTeam', 'Date', 'FTHG', 'FTAG'])
        d = df['Date'].astype(str).str.strip()
        out = pd.DataFrame({
            'league': f.stem, 'season': 2000 + int(f.parent.name[:2]),
            'date': pd.to_datetime(d, format='%d/%m/%Y', errors='coerce').fillna(pd.to_datetime(d, format='%d/%m/%y', errors='coerce')),
            'home': df['HomeTeam'].astype(str).str.strip(), 'away': df['AwayTeam'].astype(str).str.strip(),
            'time': df['Time'].astype(str).str.strip() if 'Time' in df else '',
            'hg': pd.to_numeric(df['FTHG'], errors='coerce'), 'ag': pd.to_numeric(df['FTAG'], errors='coerce'),
        })
        for c in STATS:
            out[c] = pd.to_numeric(df[c], errors='coerce') if c in df else np.nan
        for name, cands in ODDS.items():
            s = pd.Series(np.nan, index=df.index)
            for c in cands:
                if c in df:
                    v = pd.to_numeric(df[c], errors='coerce')
                    s = s.fillna(v if name.endswith('hcap') else v.where(v > 1))
            out[name] = s
        frames.append(out)
    m = pd.concat(frames, ignore_index=True).dropna(subset=['date', 'hg', 'ag'])
    m = m.drop_duplicates(['league', 'date', 'home', 'away'])
    return m.sort_values(['date', 'league', 'home'], kind='stable').reset_index(drop=True)


if __name__ == '__main__':
    download('--offline' not in sys.argv)
    m = load()
    print(len(m), m['date'].min().date(), m['date'].max().date())
    print(m.groupby('season')[['hg', 'HST', 'oh', 'ch', 'o25', 'co25', 'hcap', 'chcap']].count())
