import { describe, it, expect, vi, beforeEach } from 'vitest'

// Fake Supabase that, like the real one, returns at most 1000 rows per read.
const tables: Record<string, Record<string, unknown>[]> = {}
const upserts: Record<string, unknown>[] = []
function query(table: string) {
  let rows = tables[table] ?? []
  const q = {
    select: () => q,
    order: () => q,
    eq: (col: string, v: unknown) => { rows = rows.filter((r) => r[col] === v); return q },
    not: (col: string) => { rows = rows.filter((r) => r[col] != null); return q },
    range: (a: number, b: number) => { rows = rows.slice(a, b + 1); return q },
    upsert: async (batch: Record<string, unknown>[]) => { upserts.push(...batch); return { error: null } },
    then: (ok: (r: unknown) => unknown) => ok({ data: rows.slice(0, 1000), error: null }),
  }
  return q
}
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: query }) }))
vi.mock('@/lib/api-auth', () => ({ requireCronAuth: () => null }))

import { gradeLeague, GRADE_CONFIGS } from '../grade'

const cfg = { ...GRADE_CONFIGS.nba, refreshPerfSnapshot: false }
const req = new Request('http://x/api/grade?date=2026-12-18')
const prop = (i: number, name = `P${i % 200}`) => ({
  player_name: name, stat_type: 'points', line: i + 0.5, direction: 'over',
  confidence_label: 'LOCK', confidence_score: 70, game_date: '2026-12-18',
})

describe('gradeLeague', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://x'); vi.stubEnv('SUPABASE_SERVICE_KEY', 'k')
    upserts.length = 0
  })

  it('grades every row of a slate past the 1000-row read cap', async () => {
    tables.prop_history = Array.from({ length: 2300 }, (_, i) => prop(i))
    tables.player_game_logs = Array.from({ length: 200 }, (_, i) => ({ player_name: `P${i}`, game_date: '2026-12-18', points: 20, minutes: 30 }))
    const body = await (await gradeLeague(req, cfg)).json()
    expect(body.graded).toBe(2300)
    expect(upserts).toHaveLength(2300)
  })

  it('matches box scores stored under another spelling', async () => {
    tables.prop_history = [prop(1, 'Nikola Jokic')]
    tables.player_game_logs = [{ player_name: 'Nikola Jokić', game_date: '2026-12-18', points: 31, minutes: 35 }]
    await gradeLeague(req, cfg)
    expect(upserts[0]).toMatchObject({ player_name: 'Nikola Jokic', actual_value: 31, hit: true })
  })

  it('writes nothing until that night has box scores', async () => {
    tables.prop_history = [prop(1)]
    tables.player_game_logs = []
    expect((await (await gradeLeague(req, cfg)).json()).graded).toBe(0)
    expect(upserts).toHaveLength(0)
  })
})
