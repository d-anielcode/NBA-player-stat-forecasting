import { describe, it, expect } from 'vitest'
import { applyLocks, LOCK_ALT_SOURCE, type AltOffer, type SavedLock } from '../lock-picks'
import type { GameLog } from '@/lib/confidence'
import type { Prop } from '@/types'

const now = new Date('2026-12-23T20:00:00Z')
const tip = '2026-12-24T00:00:00+00:00' // 7 PM ET on the 23rd

const prop = (over: Partial<Prop>): Prop => ({
  id: 'main-over', player_id: 0, player_name: 'Luka Dončić', team: 'TBD', opponent: 'TBD', game_id: 'g1', stat_type: 'points',
  line: 29.5, direction: 'over', odds: -112, sportsbook: 'FanDuel', commence_time: tip,
  confidence_score: 78, confidence_label: 'LOCK', risk_tier: 'PRIME', ...over,
})
const mains = [prop({}), prop({ id: 'main-under', direction: 'under', confidence_score: 30, confidence_label: 'FADE' })]
const alt = (line: number, odds: number, over: Partial<AltOffer> = {}): AltOffer =>
  ({ player_name: 'Luka Doncic', stat_type: 'points', line, direction: 'over', odds, sportsbook: 'DraftKings', commence_time: tip, ...over })
const log = (points: number): GameLog => ({
  game_date: '2026-12-01', matchup: 'LAL vs. BOS', is_home: true, points, rebounds: 8, assists: 8, steals: 1, blocks: 0, fg3m: 3, minutes: 36, pra: points + 16,
})
const logs = new Map([['luka doncic', Array.from({ length: 20 }, () => log(31))]])
const run = (over: Partial<Parameters<typeof applyLocks>[0]> = {}) =>
  applyLocks({ scored: mains, alts: [alt(19.5, -340)], saved: [], logs, blocked: new Set(), now, ...over })

describe('applyLocks', () => {
  it('replaces the old score LOCK with a real alternate line at its own price', () => {
    const { rows, locks } = run()
    expect(rows.find((r) => r.id === 'main-over')?.confidence_label).toBe('PLAY')
    const lock = rows.filter((r) => r.confidence_label === 'LOCK')
    expect(locks).toBe(1)
    expect(lock).toHaveLength(1)
    expect(lock[0]).toMatchObject({ line: 19.5, odds: -340, sportsbook: 'DraftKings', player_name: 'Luka Dončić', score_factors: { source: LOCK_ALT_SOURCE } })
    expect(lock[0].confidence_score).toBeGreaterThanOrEqual(75)
    expect(lock[0].confidence_reason).toMatch(/has gone over 19.5 points in 20 of their last 20 games/)
  })

  it('gives the same pick the same uuid every run', () => {
    const id = () => run().rows.find((r) => r.confidence_label === 'LOCK')!.id
    expect(id()).toBe(id())
    expect(id()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  })

  it('withdraws a saved LOCK when the player is ruled out, but never one already in play', () => {
    const first = run().rows.find((r) => r.confidence_label === 'LOCK')!
    const saved = [{ ...first, sportsbook: null, odds: -340, commence_time: tip } as SavedLock]
    expect(run({ saved }).dropped).toEqual([])
    const out = run({ saved, blocked: new Set(['luka doncic']) })
    expect(out.dropped).toEqual([first.id])
    expect(out.locks).toBe(0)
    const later = new Date('2026-12-24T01:00:00Z')
    expect(run({ saved, now: later }).dropped).toEqual([])
  })

  it('keeps a saved LOCK whose exact line the books have since pulled', () => {
    const first = run().rows.find((r) => r.confidence_label === 'LOCK')!
    const saved = [{ ...first, sportsbook: null, odds: -340, commence_time: tip } as SavedLock]
    const again = run({ saved, alts: [] })
    expect(again.rows.find((r) => r.confidence_label === 'LOCK')).toMatchObject({ id: first.id, line: 19.5, odds: -340 })
  })

  it('does not carry over a saved LOCK that was rated below the bar last run', () => {
    const first = run().rows.find((r) => r.confidence_label === 'LOCK')!
    const saved = [{ ...first, sportsbook: null, odds: -340, commence_time: tip, confidence_score: 72 } as SavedLock]
    expect(run({ saved, alts: [] })).toMatchObject({ locks: 0, dropped: [first.id] })
  })

  it('makes no LOCK without a two-sided price', () => {
    expect(run({ scored: [mains[0]] }).locks).toBe(0)
  })
})
