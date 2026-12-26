import { describe, it, expect } from 'vitest'
import { espnSlateDates, parseEspnSpreads } from '../espn-odds'

describe('espnSlateDates', () => {
  it('returns ET today and tomorrow as YYYYMMDD', () => {
    // 14:40 UTC = 09:40 ET on Dec 19
    expect(espnSlateDates(new Date('2026-12-19T14:40:00Z'))).toEqual(['20261219', '20261220'])
  })
  it('uses the ET date late at night (UTC already next day)', () => {
    // 04:50 UTC Dec 20 = 23:50 ET Dec 19
    expect(espnSlateDates(new Date('2026-12-20T04:50:00Z'))).toEqual(['20261219', '20261220'])
  })
  it('crosses a year boundary', () => {
    expect(espnSlateDates(new Date('2026-12-31T20:00:00Z'))).toEqual(['20261231', '20270101'])
  })
})

const ev = (away: string, home: string, odds?: { details?: string; overUnder?: number }) => ({
  competitions: [{
    competitors: [
      { homeAway: 'home', team: { abbreviation: home } },
      { homeAway: 'away', team: { abbreviation: away } },
    ],
    odds: odds ? [odds] : [],
  }],
})

describe('parseEspnSpreads', () => {
  it('reads spread and total for both key orders, normalizing ESPN codes', () => {
    const m = parseEspnSpreads([{ events: [ev('POR', 'GS', { details: 'POR -4.5', overUnder: 211.5 })] }])
    expect(m.get('GSW|POR')).toEqual({ spread: 4.5, total: 211.5 })
    expect(m.get('POR|GSW')).toEqual({ spread: 4.5, total: 211.5 })
  })
  it('skips games without odds (finished games)', () => {
    expect(parseEspnSpreads([{ events: [ev('OKC', 'CHA')] }]).size).toBe(0)
  })
  it('treats a pick-em as spread 0', () => {
    expect(parseEspnSpreads([{ events: [ev('ORL', 'ATL', { details: 'EVEN', overUnder: 216 })] }]).get('ATL|ORL'))
      .toEqual({ spread: 0, total: 216 })
  })
  it('earlier scoreboard wins when the same matchup appears twice', () => {
    const m = parseEspnSpreads([
      { events: [ev('LAL', 'DEN', { details: 'DEN -6', overUnder: 230 })] },
      { events: [ev('LAL', 'DEN', { details: 'DEN -2', overUnder: 225 })] },
    ])
    expect(m.get('DEN|LAL')?.spread).toBe(6)
  })
})
