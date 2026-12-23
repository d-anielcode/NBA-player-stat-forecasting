import { describe, it, expect } from 'vitest'
import { detectChanges } from '../change-detection'

const leg = { player_name: 'A', stat_type: 'points', line: 20.5, direction: 'over', confidence_label: 'PLAY', confidence_score: 57 }
const prop = (o: object) => ({ player_name: 'A', stat_type: 'points', line: 20.5, direction: 'over', confidence_label: 'PLAY', confidence_score: 57, ...o })
const run = (props: ReturnType<typeof prop>[]) =>
  detectChanges('1', 'value', [leg], new Map(props.map((p) => [`${p.player_name}|${p.stat_type}|${p.direction}`, p])), new Map())

describe('detectChanges', () => {
  it('keeps a leg that is still a PLAY, whatever its score', () => {
    expect(run([prop({})]).hasSignificantChange).toBe(false)
  })
  it('replaces a leg that is no longer LOCK or PLAY', () => {
    expect(run([prop({ confidence_label: 'LEAN', confidence_score: 53 })]).hasSignificantChange).toBe(true)
  })
  it('does not let a strong opposite side confirm the pick', () => {
    expect(run([prop({ direction: 'under', confidence_label: 'LOCK', confidence_score: 72 })]).hasSignificantChange).toBe(true)
  })
})
