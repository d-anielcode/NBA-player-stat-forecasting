import importlib.util
import json
import sys
from pathlib import Path

import pytest

for dep in ('pandas', 'scipy', 'sklearn', 'requests'):
    if importlib.util.find_spec(dep) is None:
        pytest.skip(f'needs {dep}', allow_module_level=True)

import numpy as np  # noqa: E402

SOCCER = Path(__file__).resolve().parents[1] / 'soccer'


@pytest.fixture(scope='module')
def mods():
    # The folder's module names are generic (data, model), so only expose them while importing.
    sys.path.insert(0, str(SOCCER))
    try:
        import features
        import kalshi
        import model
        import picks
        yield features, kalshi, model, picks
    finally:
        sys.path.remove(str(SOCCER))
        for n in ('data', 'features', 'kalshi', 'model', 'picks'):
            sys.modules.pop(n, None)


def test_scorelines_add_up(mods):
    F = mods[0]
    p = F.bet_probs([1.8, .9], [.8, 2.1])
    assert np.allclose(p['home'] + p['draw'] + p['away'], 1)
    assert np.allclose(p['over2.5'] + p['under2.5'], 1)
    assert np.allclose(p['home-1.5'] + p['away+1.5'], 1)
    assert p['home'][0] > .5 > p['home'][1]


def test_goals_recovered_from_odds(mods):
    F = mods[0]
    lh, la = np.array([2.2, 1.1, .7]), np.array([.6, 1.3, 2.4])
    p = F.bet_probs(lh, la)
    h, a = F.implied_goals(p['home'].values, p['away'].values, p['over2.5'].values)
    assert np.allclose(h, lh, atol=.02) and np.allclose(a, la, atol=.02)


def test_devig(mods):
    p = mods[0].devig(np.array([1.25, np.nan]), np.array([6., 4.]), np.array([12., 4.]))
    assert p[0].sum() == pytest.approx(1)
    assert p[0, 0] > (1 / 1.25) / (1 / 1.25 + 1 / 6 + 1 / 12)  # favourites lose less of the margin
    assert np.isnan(p[1]).all()


def test_contract_sides(mods):
    picks, teams = mods[3], ('Coventry', 'Chelsea')
    spread = {'kind': 'SPREAD', 'floor_strike': 1.5, 'yes_sub_title': 'Coventry wins by more than 1.5 goals'}
    assert picks.contract(spread, teams, 'no') == ('away+1.5', 'Chelsea +1.5')
    assert picks.contract(spread, teams, 'yes') == ('home-1.5', 'Coventry -1.5')
    game = {'kind': 'GAME', 'floor_strike': None, 'yes_sub_title': 'Coventry'}
    assert picks.contract(game, teams, 'no') == ('away_or_draw', 'Chelsea to win or draw')
    assert picks.contract({'kind': 'TOTAL', 'floor_strike': 3.5}, teams, 'no') == ('under3.5', 'Under 3.5 goals')


def test_team_names(mods):
    k = mods[1]
    assert k.similar('Nottingham', "Nott'm Forest") == 1
    assert k.similar('Manchester United', 'Man United') == 1
    assert k.similar('Manchester United', 'Man City') < .62
    assert k.similar('Sheffield United', 'Sheffield Weds') < .62
    assert k.similar('Leeds United', 'Leeds') >= .62
    rules = 'If Tie is the result of the Newcastle vs Everton professional EPL soccer game originally scheduled for Nov 2, 2026'
    assert k.teams_of({'rules_primary': rules}) == ('Newcastle', 'Everton')


def test_saved_model_keeps_opposites_consistent(mods):
    F, _, model, _ = mods
    coef = json.loads(model.OUT.read_text(encoding='utf-8'))['coef']
    assert set(coef) == set(F.BETS)
    p = model.predict([1.9], [.8], coef).iloc[0]
    for a, b in (('home', 'away_or_draw'), ('home-1.5', 'away+1.5'), ('over2.5', 'under2.5')):
        assert p[a] + p[b] == pytest.approx(1, abs=1e-3)
