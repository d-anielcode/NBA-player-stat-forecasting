import { supabase, paginatedSelect } from '@/lib/supabase'
import { implied, LOCK_MODEL_START } from '@/lib/lock-model'

export interface LockRecord {
  hits: number
  total: number
  /** Average chance the prices paid for: the hit rate needed to break even. */
  breakEven: number | null
  /** Profit per $1 staked on every graded LOCK at its saved price. */
  roi: number | null
}

interface Row { game_date: string; player_name: string; stat_type: string; line: number; direction: string }

/** The live record of the current LOCK model, at real prices. Older LOCKs used another rule. */
export async function loadLockRecord(): Promise<LockRecord> {
  const cols = 'game_date, player_name, stat_type, line, direction'
  const [grades, saved] = await Promise.all([
    paginatedSelect<Row & { hit: boolean }>((from, to) => supabase.from('prop_grades').select(`${cols}, hit`)
      .eq('confidence_label', 'LOCK').gte('game_date', LOCK_MODEL_START).not('hit', 'is', null)
      .order('id').range(from, to), { context: 'lock record: grades' }),
    paginatedSelect<Row & { odds: number | null }>((from, to) => supabase.from('prop_history').select(`${cols}, odds`)
      .eq('confidence_label', 'LOCK').gte('game_date', LOCK_MODEL_START).not('odds', 'is', null)
      .order('id').range(from, to), { context: 'lock record: prices' }),
  ])
  const key = (r: Row) => `${r.game_date}|${r.player_name}|${r.stat_type}|${Number(r.line)}|${r.direction}`
  const odds = new Map(saved.map((r) => [key(r), Number(r.odds)]))
  const priced = grades.filter((g) => odds.has(key(g))).map((g) => ({ hit: g.hit, p: implied(odds.get(key(g))!) }))
  return {
    hits: grades.filter((g) => g.hit).length,
    total: grades.length,
    breakEven: priced.length ? priced.reduce((s, x) => s + x.p, 0) / priced.length : null,
    roi: priced.length ? priced.reduce((s, x) => s + (x.hit ? 1 / x.p - 1 : -1), 0) / priced.length : null,
  }
}
