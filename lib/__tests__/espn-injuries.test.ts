import { describe, it, expect } from 'vitest'
import { parseEspnInjuries } from '../espn-injuries'

describe('parseEspnInjuries', () => {
  it('reads the per-team lists ESPN sends (a flat read matched nobody all season)', () => {
    const map = parseEspnInjuries({
      injuries: [
        { injuries: [{ status: 'Out', athlete: { displayName: 'Nikola Jokić' } }, { status: 'Day-To-Day', athlete: { displayName: 'Jamal Murray' } }] },
        { injuries: [{ status: 'Doubtful', athlete: { displayName: 'Derrick Jones Jr.' } }] },
      ],
    })
    expect([...map].map(([k, v]) => [k, v.status])).toEqual([['nikola jokic', 'out'], ['derrick jones', 'doubtful']])
  })
  it('is empty for an unexpected payload', () => {
    expect(parseEspnInjuries({}).size).toBe(0)
  })
})
