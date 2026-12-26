// Record and label helpers for Kalshi picks. The picks themselves come from lib/kalshi/locks.ts.
import type { MarketStat } from '@/lib/kalshi/ladder'

type Num = number | string | null
export interface GradedRow { result: string | null; won: boolean | null; pnl: Num; price: Num; fee: Num }
export interface RecordSummary { n: number; wins: number; winRate: number | null; pnl: number; staked: number; roi: number | null }

/** Graded, non-void rows only. ROI = sum pnl / sum (price + fee). */
export function summarizeRecord(rows: GradedRow[]): RecordSummary {
  let n = 0, wins = 0, pnl = 0, staked = 0
  for (const r of rows) {
    if (r.result !== 'yes' && r.result !== 'no') continue
    n++
    if (r.won) wins++
    pnl += Number(r.pnl ?? 0)
    staked += Number(r.price ?? 0) + Number(r.fee ?? 0)
  }
  return { n, wins, winRate: n ? wins / n : null, pnl, staked, roi: staked > 0 ? pnl / staked : null }
}

const RUNG_NOUN: Record<MarketStat, string> = {
  points: 'points', rebounds: 'rebounds', assists: 'assists', three_pointers: 'threes',
  pra: 'pts+reb+ast', double_double: 'double-double', triple_double: 'triple-double',
}

/** "25+ points". */
export function rungLabel(stat: MarketStat, strike: number): string {
  if (stat === 'double_double' || stat === 'triple_double') return RUNG_NOUN[stat]
  return `${strike}+ ${RUNG_NOUN[stat] ?? stat}`
}

/** summarizeRecord per group key, groups sorted by key. */
export function summarizeBy<T extends GradedRow>(rows: T[], keyOf: (r: T) => string): { key: string; record: RecordSummary }[] {
  const groups = new Map<string, T[]>()
  for (const r of rows) {
    const k = keyOf(r)
    const list = groups.get(k)
    if (list) list.push(r)
    else groups.set(k, [r])
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, rs]) => ({ key, record: summarizeRecord(rs) }))
}
