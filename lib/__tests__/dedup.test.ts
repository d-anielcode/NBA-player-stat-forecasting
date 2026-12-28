import { describe, it, expect } from 'vitest'
import { bestAlternates, uniqueProps } from '../dedup'
import type { Prop } from '@/types'

const p = (over: Partial<Prop>): Prop => ({
  player_id: 0, player_name: 'A', team: '', opponent: '', game_id: 'g', stat_type: 'points', line: 19.5, direction: 'over', odds: -110, ...over,
})

describe('bestAlternates', () => {
  it('keeps each priced line once, at the best price, without the main props', () => {
    const main = p({})
    const alts = bestAlternates([main, p({ line: 14.5, odds: -330 }), p({ line: 14.5, odds: -290 }), p({ line: 9.5, odds: undefined }),
      p({ line: 4.5, odds: -480 }), p({ line: 24.5, odds: 150 }), p({ line: 24.5, odds: 165 })], [main])
    expect(alts.map((a) => [a.line, a.odds])).toEqual([[14.5, -290], [24.5, 165]])
  })
})

describe('uniqueProps', () => {
  it('a LOCK outranks a higher raw score, and over and under both stay', () => {
    const out = uniqueProps([p({ confidence_label: 'PLAY', confidence_score: 88 }), p({ confidence_label: 'LOCK', confidence_score: 76 }),
      p({ direction: 'under', confidence_label: 'FADE', confidence_score: 20 })])
    expect(out.map((x) => [x.direction, x.confidence_label])).toEqual([['over', 'LOCK'], ['under', 'FADE']])
  })
})
