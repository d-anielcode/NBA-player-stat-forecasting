import sys
from pathlib import Path

import pytest

pd = pytest.importorskip('pandas')
np = pytest.importorskip('numpy')
pytest.importorskip('scipy')
pytest.importorskip('requests')
sys.path.append(str(Path(__file__).resolve().parents[1] / 'nba_games'))
import contracts  # noqa: E402
import game_picks  # noqa: E402
import winners_backtest as winners  # noqa: E402
import games  # noqa: E402
import margins  # noqa: E402

COEF = [0, .5, .5, np.log(12.6), 0, 0]


def game(spread=-6.5, hml=-250, aml=205, total=225):
    return pd.DataFrame({'spread': [spread], 'hml': [hml], 'aml': [aml], 'total': [total]})


def test_fair_home_removes_the_margin():
    assert margins.fair_home([-110], [-110])[0] == pytest.approx(.5)
    p, q = margins.fair_home([-400], [320])[0], margins.fair_home([320], [-400])[0]
    assert p + q == pytest.approx(1) and .75 < p < .8


def test_chances_fall_as_the_line_rises_and_sides_mirror():
    x, y = margins.inputs(game()), margins.inputs(game(6.5, 205, -250))
    p = [margins.chance(x, l, COEF)[0] for l in margins.LINES]
    assert p == sorted(p, reverse=True) and len(set(p)) == len(p)
    assert margins.chance(x, 0, COEF)[0] == pytest.approx(1 - margins.chance(y, 0, COEF)[0])
    assert margins.chance(x, 5.5, COEF)[0] == pytest.approx(1 - margins.chance(y, -5.5, COEF)[0])


def test_missing_moneyline_uses_the_spread():
    assert margins.chance(margins.inputs(game(hml=np.nan, aml=np.nan)), 0, COEF)[0] == pytest.approx(.70, abs=.03)


def test_live_odds_are_never_used():
    row = lambda name, spread: {'provider': {'name': name}, 'spread': spread, 'homeTeamOdds': {'moneyLine': -200}, 'awayTeamOdds': {'moneyLine': 170}}  # noqa: E731
    assert games.parse_odds([row('ESPN Bet - Live Odds', -20)]) == {}
    assert games.parse_odds([row('ESPN Bet - Live Odds', -20), row('DraftKings', -4.5)])['spread'] == -4.5


def test_join_finds_the_game_and_side():
    g = pd.DataFrame({'day': [pd.Timestamp('2026-12-23')], 'home': ['LAL'], 'away': ['GSW']})
    ms = [{'ticker': f'KXNBA{k}', 'event_ticker': 'KXNBAGAME-26DEC23GSWLAL', 'kind': 'GAME'} for k in ('GAME-26DEC23GSWLAL-LAL', 'SPREAD-26DEC23GSWLAL-GSW7', 'GAME-26DEC22GSWLAL-LAL')]
    ms[2]['event_ticker'] = 'KXNBAGAME-26DEC22GSWLAL'
    j, lost = contracts.join(ms, g)
    assert j['side'].tolist() == ['home', 'away'] and lost == {'26DEC22GSWLAL'}


def test_choose_takes_one_pick_a_game_and_prefers_the_winner():
    d = pd.DataFrame([
        dict(i=1, kind='GAME', p=.93, bid=.92, ask=.93, line=0), dict(i=1, kind='SPREAD', p=.85, bid=.84, ask=.85, line=3.5),
        dict(i=2, kind='GAME', p=.88, bid=.87, ask=.88, line=0), dict(i=2, kind='SPREAD', p=.83, bid=.81, ask=.82, line=3.5), dict(i=2, kind='SPREAD', p=.85, bid=.84, ask=.85, line=1.5),
        dict(i=3, kind='GAME', p=.70, bid=.91, ask=.92, line=0),
        dict(i=4, kind='GAME', p=.95, bid=.80, ask=.94, line=0),
    ])
    got = game_picks.choose(d)
    assert got[['i', 'kind', 'line']].values.tolist() == [[1, 'GAME', 0], [2, 'SPREAD', 1.5]]
    assert (got['cost'] > got['ask']).all()


def test_plays_ignore_late_corrections(monkeypatch):
    import ingame
    play = lambda t, clock, per, h, a: {'wallclock': f'2026-12-23T03:{t}:00Z', 'clock': {'displayValue': clock}, 'period': {'number': per}, 'homeScore': h, 'awayScore': a}  # noqa: E731
    monkeypatch.setattr(ingame.games, 'get', lambda *a, **k: {'plays': [play('00', '12:00', 1, 0, 0), play('50', '6:00', 1, 10, 8), play('20', '45.5', 1, 20, 18)]})
    got = ingame.plays('x')
    assert [p[0] for p in got] == sorted(p[0] for p in got)
    assert [p[1] for p in got] == [2880, 2520, 2205.5]


def test_site_checks_only_count_in_the_last_three_hours():
    tip = int(pd.Timestamp('2026-12-26T00:30Z').timestamp())  # 7:30 PM ET
    assert [(tip - t) // 60 for t in winners.check_times(tip)] == [84]
    early = int(pd.Timestamp('2026-12-25T17:00Z').timestamp())  # noon ET
    assert [(early - t) // 60 for t in winners.check_times(early)] == [121]


def test_winner_replay_buys_at_the_first_check_that_passes():
    tip = 1_000_000
    d = pd.DataFrame([dict(ticker='A', date='x', season=2026, p=.9, tip=tip, result='yes')])
    prices = {'A': [(tip - 7300, .85, .88), (tip - 3700, .90, .92), (tip - 60, .95, .96)]}
    q = winners.replay(d, prices, lambda t: [t - 7200, t - 3600, t - 30])
    assert list(q['ask']) == [.92] and list(q['before']) == [60] and q['won'].all()
    assert not winners.passes((.80, .92)) and not winners.passes((.97, .98)) and not winners.passes(None)
