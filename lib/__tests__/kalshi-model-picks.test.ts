import { describe, it, expect } from 'vitest'
import { rungLabel, summarizeBy, summarizeRecord } from '@/lib/kalshi/model-picks'

describe('summarizeRecord', () => {
  it('counts graded non-void rows; ROI = pnl / staked', () => {
    const r = summarizeRecord([
      { result: 'yes', won: true, pnl: 0.4, price: 0.58, fee: 0.02 },
      { result: 'no', won: false, pnl: -0.62, price: 0.6, fee: 0.02 },
      { result: 'void', won: null, pnl: 0, price: 0.5, fee: 0.02 },
      { result: null, won: null, pnl: null, price: 0.5, fee: 0.02 },
    ])
    expect(r.n).toBe(2)
    expect(r.wins).toBe(1)
    expect(r.winRate).toBeCloseTo(0.5)
    expect(r.pnl).toBeCloseTo(-0.22)
    expect(r.roi).toBeCloseTo(-0.22 / 1.22)
  })
  it('empty is zeros with null rates', () => {
    expect(summarizeRecord([])).toEqual({ n: 0, wins: 0, winRate: null, pnl: 0, staked: 0, roi: null })
  })
  it('coerces numeric strings from PostgREST', () => {
    const r = summarizeRecord([{ result: 'yes', won: true, pnl: '0.4', price: '0.58', fee: '0.02' }])
    expect(r.roi).toBeCloseTo(0.4 / 0.6)
  })
})

describe('rungLabel', () => {
  it('reads as plain English', () => {
    expect(rungLabel('points', 25)).toBe('25+ points')
    expect(rungLabel('three_pointers', 3)).toBe('3+ threes')
    expect(rungLabel('pra', 40)).toBe('40+ pts+reb+ast')
    expect(rungLabel('double_double', 1)).toBe('double-double')
  })
})

describe('summarizeBy', () => {
  it('groups and summarizes per key, sorted', () => {
    const row = (tier: string, won: boolean) => ({ tier, result: won ? 'yes' : 'no', won, pnl: won ? 0.5 : -0.5, price: 0.48, fee: 0.02 })
    const g = summarizeBy([row('PLAY', true), row('LOCK', false), row('LOCK', true)], (r) => r.tier)
    expect(g.map((x) => [x.key, x.record.n, x.record.wins])).toEqual([['LOCK', 2, 1], ['PLAY', 1, 1]])
  })
})
