import { describe, it, expect } from 'vitest'
import { etYmd, getGameDay, etDayWindow, isUpcomingOn, minutesToNextTip } from '../game-day'

describe('etYmd', () => {
  it('uses Eastern date, not UTC', () => {
    // 03:00 UTC Dec 20 = 22:00 ET Dec 19
    expect(etYmd(new Date('2026-12-20T03:00:00Z'))).toBe('2026-12-19')
  })
})

describe('getGameDay', () => {
  it("is Today's for a 7pm ET tip seen from a UTC clock already past midnight", () => {
    const now = new Date('2026-12-20T01:00:00Z') // 8pm ET Dec 19
    expect(getGameDay(['2026-12-20T00:00:00Z'], now)).toBe("Today's")
  })

  it("is Today's for a 10:30pm ET tip earlier that ET day", () => {
    const now = new Date('2026-12-19T15:00:00Z') // 10am ET
    expect(getGameDay(['2026-12-20T03:30:00Z'], now)).toBe("Today's")
  })

  it("is Tomorrow's for next ET day", () => {
    const now = new Date('2026-12-19T15:00:00Z')
    expect(getGameDay(['2026-12-21T00:00:00Z'], now)).toBe("Tomorrow's")
  })

  it('shows the ET date further out', () => {
    const now = new Date('2026-12-19T15:00:00Z')
    expect(getGameDay(['2026-12-22T00:30:00Z'], now)).toBe("Dec 21's")
  })

  it("falls back to Today's with no times", () => {
    expect(getGameDay([null], new Date('2026-12-19T15:00:00Z'))).toBe("Today's")
  })

  it('labels a stale earlier slate by its ET date', () => {
    const now = new Date('2026-12-19T15:00:00Z')
    expect(getGameDay(['2026-12-19T00:00:00Z'], now)).toBe("Dec 18's")
  })
})

describe('etDayWindow', () => {
  // Regression: parlay and daily-pick routes filtered by UTC date, so 7 PM ET winter
  // tips (00:00Z the next day) counted as "no scored props" and nothing was saved.
  it('covers a winter evening slate', () => {
    const w = etDayWindow('2026-12-23')
    expect(w).toEqual({ start: '2026-12-23T05:00:00.000Z', end: '2026-12-24T05:00:00.000Z' })
    for (const tip of ['2026-12-23T17:00:00.000Z', '2026-12-24T00:00:00.000Z', '2026-12-24T03:30:00.000Z']) {
      expect(tip >= w.start && tip < w.end).toBe(true)
    }
    expect('2026-12-23T03:00:00.000Z' >= w.start).toBe(false)  // the night before
  })
  it('uses the daylight-time offset in season openers and playoffs', () => {
    expect(etDayWindow('2026-10-21')).toEqual({ start: '2026-10-21T04:00:00.000Z', end: '2026-10-22T04:00:00.000Z' })
  })
  it('handles the 25-hour changeover day', () => {
    expect(etDayWindow('2026-11-01')).toEqual({ start: '2026-11-01T04:00:00.000Z', end: '2026-11-02T05:00:00.000Z' })
  })
})

describe('isUpcomingOn', () => {
  const now = new Date('2026-12-24T01:00:00Z')  // 8 PM ET Dec 23
  it('excludes started games and other days', () => {
    expect(isUpcomingOn('2026-12-24T03:00:00Z', '2026-12-23', now)).toBe(true)
    expect(isUpcomingOn('2026-12-24T00:00:00Z', '2026-12-23', now)).toBe(false)
    expect(isUpcomingOn('2026-12-25T00:00:00Z', '2026-12-23', now)).toBe(false)
    expect(isUpcomingOn(null, '2026-12-23', now)).toBe(false)
  })
})

describe('minutesToNextTip', () => {
  it('ignores tips already past', () => {
    const now = new Date('2026-12-24T00:10:00Z')
    expect(minutesToNextTip(['2026-12-24T00:00:00Z', '2026-12-24T02:10:00Z', null], now)).toBe(120)
    expect(minutesToNextTip(['2026-12-24T00:00:00Z'], now)).toBeNull()
  })
})
