import { describe, it, expect } from 'vitest'
import { getGameDay, etYmd } from '../game-day'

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
