import { describe, it, expect } from 'vitest'
import cases from './fixtures/lock-model-cases.json'
import { linePricer, mainLine, marketMean, offerKey, probOver, selectLocks, type GameSample, type Offer } from '../lock-model'
import type { StatType } from '@/types'

const games = (values: number[], minutes = 32): GameSample[] => values.map((value) => ({ value, minutes }))

describe('parity with scripts/train_lock_model.py', () => {
  it('gives the same probability on every exported case', () => {
    expect(cases.length).toBeGreaterThan(50)
    for (const c of cases) {
      const samples = c.values.map((value, i) => ({ value, minutes: c.minutes[i] })).reverse()
      const price = linePricer(c.stat as StatType, c.main, c.fairOver, samples)!
      expect(price(c.line, c.side as 'over' | 'under').p, JSON.stringify([c.stat, c.line, c.side])).toBeCloseTo(c.p, 3)
    }
  })
})

describe('probabilities', () => {
  it('marketMean inverts probOver', () => {
    expect(probOver(19.5, marketMean(19.5, 0.52, 0.17)!, 0.17)).toBeCloseTo(0.52, 6)
  })
  it('easier lines are likelier, and over + under = 1 before the form correction', () => {
    const price = linePricer('points', 19.5, 0.5, games(Array(20).fill(20)))!
    expect(price(14.5, 'over').fair).toBeGreaterThan(price(19.5, 'over').fair)
    expect(price(14.5, 'over').fair + price(14.5, 'under').fair).toBeCloseTo(1, 9)
  })
  it('needs 8 games', () => {
    expect(linePricer('points', 19.5, 0.5, games(Array(7).fill(20)))).toBeNull()
  })
})

const offers = (player: string, stat: StatType, main: number, easy: number, odds = -260): Offer[] => [
  { player, stat, line: main, side: 'over', odds: -112 },
  { player, stat, line: main, side: 'under', odds: -112 },
  { player, stat, line: easy, side: 'over', odds },
]

describe('mainLine', () => {
  it('takes the two-sided line nearest even money and removes the margin', () => {
    const m = mainLine([...offers('a', 'points', 20.5, 14.5), { player: 'a', stat: 'points', line: 22.5, side: 'over', odds: 150 },
      { player: 'a', stat: 'points', line: 22.5, side: 'under', odds: -190 }])!
    expect(m.line).toBe(20.5)
    expect(m.fairOver).toBeCloseTo(0.5, 9)
  })
  it('is null when no line has both sides', () => {
    expect(mainLine([{ player: 'a', stat: 'points', line: 9.5, side: 'over', odds: -300 }])).toBeNull()
  })
})

describe('selectLocks', () => {
  const hot = () => games(Array(20).fill(22))
  it('picks the easier line of a player who clears it, never the coin-flip main line', () => {
    const picks = selectLocks(offers('a', 'points', 20.5, 14.5), hot)
    expect(picks.map((p) => [p.offer.line, p.offer.side])).toEqual([[14.5, 'over']])
    expect(picks[0].p).toBeGreaterThanOrEqual(0.75)
    expect(picks[0].hits20).toBe(20)
  })
  it('caps the card at 5, 2 per stat and 1 per player', () => {
    const stats: StatType[] = ['points', 'points', 'points', 'rebounds', 'rebounds', 'assists', 'assists', 'pra']
    const all = stats.flatMap((s, i) => offers(`p${i}`, s, 20.5, 14.5))
    const picks = selectLocks([...all, ...offers('p0', 'assists', 20.5, 14.5)], hot)
    expect(picks).toHaveLength(5)
    expect(new Set(picks.map((p) => p.offer.player)).size).toBe(5)
    expect(picks.filter((p) => p.offer.stat === 'points').length).toBeLessThanOrEqual(2)
  })
  it('counts LOCKs already in play toward the caps', () => {
    const locked = ['x', 'y', 'z', 'w'].map((player) => ({ player, stat: 'blocks' }))
    const all = ['a', 'b', 'c'].flatMap((p) => offers(p, 'points', 20.5, 14.5))
    expect(selectLocks(all, hot, { locked })).toHaveLength(1)
  })
  it('skips players who are out, prices too heavy to lay and quotes that look wrong', () => {
    const o = offers('a', 'points', 20.5, 14.5)
    expect(selectLocks(o, hot, { blocked: new Set(['a']) })).toEqual([])
    expect(selectLocks(offers('a', 'points', 20.5, 14.5, -480), hot)).toEqual([])
    expect(selectLocks(offers('a', 'points', 20.5, 14.5, -110), hot)).toEqual([])
  })
  it('keeps a held pick ahead of better value, but drops it once it falls below the hold bar', () => {
    const held = offers('a', 'points', 20.5, 14.5, -440)
    const rivals = ['b', 'c'].flatMap((p) => offers(p, 'points', 20.5, 14.5, -230))
    const key = offerKey(held[2])
    const picks = selectLocks([...rivals, ...held], hot, { held: new Set([key]) })
    expect(picks.map((p) => p.offer.player)).toEqual(['a', expect.any(String)])
    const cold = selectLocks(held, () => games(Array(20).fill(8)), { held: new Set([key]) })
    expect(cold).toEqual([])
  })
})
