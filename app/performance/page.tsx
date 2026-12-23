// /performance — Live model accuracy tracker
// Reads aggregate hit/miss counts from prop_grades.
// Two lean parallel queries: all-time totals + last 5 game days.

import { supabase } from '@/lib/supabase'
import { cachedUnlessEmpty } from '@/lib/cache-tags'
import { outOfSampleBuckets } from '@/lib/calibration'
import { etYmd } from '@/lib/game-day'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import { LockRecord } from '@/components/LockRecord'
import { loadLockRecord, type LockRecord as LockRecordData } from '@/lib/lock-record'

// Revalidate every 30 min — performance data only changes after nightly grading
export const revalidate = 1800
export const metadata = { title: 'Performance' }

// ── Types ─────────────────────────────────────────────────────────────────────
type Tally = { total: number; hits: number }
type TierMap = Record<string, Tally>

interface GradedLeg {
  player_name: string
  team:        string
  stat_type:   string
  line:        number
  direction:   'over' | 'under'
  actual:      number | null
  hit:         boolean | null
  l10_hits:    number
  l10_total:   number
}

interface GradedParlay {
  id:             string
  title:          string
  game_date:      string
  parlay_type:    string
  est_multiplier: number
  legs:           GradedLeg[]
  hit:            boolean | null
  leg_hit_rate:   number | null
  is_pending:     boolean
  pass?:          number | null
  change_summary?: string | null
  original_legs?: GradedLeg[] | null  // morning pick legs (if this is a Pass 2 update)
  original_hit?:  boolean | null      // what the morning pick would have scored
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function formatDate(dateStr: string): string {
  if (dateStr === etYmd(new Date())) return 'Today'
  if (dateStr === etYmd(new Date(Date.now() - 86_400_000))) return 'Yesterday'
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

function blankTierMap(): TierMap {
  return {
    LOCK: { total: 0, hits: 0 },
    PLAY: { total: 0, hits: 0 },
    LEAN: { total: 0, hits: 0 },
    FADE: { total: 0, hits: 0 },
    ALL:  { total: 0, hits: 0 },
  }
}

function tally(map: TierMap, label: string, hit: boolean) {
  if (map[label]) { map[label].total++; if (hit) map[label].hits++ }
  map.ALL.total++; if (hit) map.ALL.hits++
}

// ── Data loading ──────────────────────────────────────────────────────────────

// All-time totals: paginated lean query — only 3 columns, no date cutoff
async function loadAllTimeTotals(): Promise<{ totals: TierMap; days: number }> {
  const totals = blankTierMap()
  const dates  = new Set<string>()
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data: page } = await supabase
      .from('prop_grades')
      .select('game_date, confidence_label, hit')
      .not('confidence_label', 'is', null)
      .not('hit', 'is', null)
      .range(from, from + PAGE - 1)
    if (!page || page.length === 0) break
    for (const row of page) {
      tally(totals, row.confidence_label as string, row.hit as boolean)
      dates.add(row.game_date as string)
    }
    if (page.length < PAGE) break
    from += PAGE
  }
  return { totals, days: dates.size }
}

// Daily breakdown: reads from prop_results (same source as Model Performance on home page).
// This ensures the daily breakdown always matches the authoritative aggregated results table,
// avoiding stale snapshot data or the 5000-row limit issue from querying prop_grades directly.
const RESULT_TIERS = new Set(['LOCK', 'PLAY', 'LEAN', 'FADE'])

async function loadDailyBreakdownFromResults(): Promise<Map<string, TierMap>> {
  const cutoff = new Date(Date.now() - 7 * 86400000)
    .toLocaleDateString('en-CA', { timeZone: 'America/New_York' }) // 7 calendar days back

  const { data } = await supabase
    .from('prop_results')
    .select('date, confidence_label, total, hits')
    .gte('date', cutoff)
    .order('date', { ascending: false })
    .limit(28) // 4 tiers × 7 days

  const byDate = new Map<string, TierMap>()
  for (const row of (data ?? []) as { date: string; confidence_label: string; total: number; hits: number }[]) {
    // Skip aggregate rows (e.g. confidence_label = 'ALL') — we compute ALL ourselves
    if (!RESULT_TIERS.has(row.confidence_label)) continue
    if (!byDate.has(row.date)) byDate.set(row.date, blankTierMap())
    const tm = byDate.get(row.date)!
    tm[row.confidence_label].total = row.total
    tm[row.confidence_label].hits  = row.hits
    tm.ALL.total += row.total
    tm.ALL.hits  += row.hits
  }

  return new Map([...byDate.keys()].sort((a, b) => b.localeCompare(a)).map((d) => [d, byDate.get(d)!]))
}

// ── Calibration data ──────────────────────────────────────────────────────────
// Pulls confidence_score + direction + stat_type + hit from all graded props.
// Used for: score-bucket calibration, OVER/UNDER split, stat-type accuracy.

interface CalibBucket { label: string; min: number; max: number; hits: number; total: number }
interface DirSplit    { hits: number; total: number }

interface CalibrationData {
  buckets:           CalibBucket[]
  calibAfter?:       string   // buckets only use props graded after this date (out of sample)
  calibSample?:      number
  byDirection:       { over: DirSplit; under: DirSplit }
  byLabelDir:        Record<string, { over: DirSplit; under: DirSplit }>
  byStatType:        Record<string, { hits: number; total: number }>
  // Recommended OVER correction relative to current -3:
  // derived as -round((under_rate - over_rate) * 100 / 2.33)
  // where 2.33 ≈ score-pts per 1% probability shift (empirical)
  recommendedOverAdj: number
  currentOverAdj:     number
  sampleSize:         number
  /** This season at the real odds, by direction × score bucket (nightly snapshot). */
  roi?: { since: string; rows: RoiRow[] } | null
  clv?: { rows: ClvRow[] } | null
}

interface ClvRow { label: string; n: number; toward: number; against: number; sameLine: number; priceShiftPts: number | null; graded: number; hits: number; profit: number }

interface RoiRow { direction: string; bucket: string; n: number; hits: number; profit: number }

const ROI_BUCKETS = ['under 55', '55-64', '65+'] as const

/** Return per $1 staked at the real odds, as a signed percent. */
function RoiCell({ row }: { row: RoiRow | undefined }) {
  if (!row || row.n < 30) return <td className="px-3 py-3 text-right text-xs text-white/35">{row ? `${row.n} props` : '—'}</td>
  const roi = (row.profit / row.n) * 100
  const tone = roi > 3 ? 'text-[var(--color-lock)]' : roi >= -3 ? 'text-white/80' : 'text-[var(--color-fade)]'
  return (
    <td className="px-3 py-3 text-right">
      <div className={`font-mono font-bold ${tone}`}>{roi > 0 ? '+' : ''}{roi.toFixed(1)}%</div>
      <div className="text-[10px] text-white/45 tabular-nums">{Math.round((row.hits / row.n) * 100)}% hit · {row.n.toLocaleString()}</div>
    </td>
  )
}

const CALIB_BUCKETS = [
  { label: '50–54', min: 50, max: 54 },
  { label: '55–59', min: 55, max: 59 },
  { label: '60–64', min: 60, max: 64 },
  { label: '65–69', min: 65, max: 69 },
  { label: '70–74', min: 70, max: 74 },
  { label: '75–79', min: 75, max: 79 },
  { label: '80–84', min: 80, max: 84 },
  { label: '85+',   min: 85, max: 99 },
]

async function loadCalibrationData(): Promise<CalibrationData> {
  const rows: { confidence_score: number; confidence_label: string; direction: string; stat_type: string; hit: boolean; game_date: string }[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data: page } = await supabase
      .from('prop_grades')
      .select('confidence_score, confidence_label, direction, stat_type, hit, game_date')
      .not('confidence_score', 'is', null)
      .not('hit', 'is', null)
      .range(from, from + PAGE - 1)
    if (!page || page.length === 0) break
    rows.push(...(page as typeof rows))
    if (page.length < PAGE) break
    from += PAGE
  }

  // Score buckets on the calibrated score, out of sample only (props graded after
  // the calibration window); in-sample props match the curve by construction.
  const { buckets, after: calibAfter, sampleSize: calibSample } = outOfSampleBuckets(rows, CALIB_BUCKETS)

  // OVER vs UNDER split overall
  const byDirection = {
    over:  { hits: rows.filter((r) => r.direction === 'over'  && r.hit).length, total: rows.filter((r) => r.direction === 'over').length },
    under: { hits: rows.filter((r) => r.direction === 'under' && r.hit).length, total: rows.filter((r) => r.direction === 'under').length },
  }

  // By label + direction
  const byLabelDir: CalibrationData['byLabelDir'] = {}
  for (const label of ['LOCK', 'PLAY', 'LEAN', 'FADE']) {
    const sub = rows.filter((r) => r.confidence_label === label)
    byLabelDir[label] = {
      over:  { hits: sub.filter((r) => r.direction === 'over'  && r.hit).length, total: sub.filter((r) => r.direction === 'over').length },
      under: { hits: sub.filter((r) => r.direction === 'under' && r.hit).length, total: sub.filter((r) => r.direction === 'under').length },
    }
  }

  // By stat type (all labels)
  const byStatType: Record<string, { hits: number; total: number }> = {}
  for (const r of rows) {
    if (!byStatType[r.stat_type]) byStatType[r.stat_type] = { hits: 0, total: 0 }
    byStatType[r.stat_type].total++
    if (r.hit) byStatType[r.stat_type].hits++
  }

  // Recommended OVER correction
  const overRate  = byDirection.over.total  > 0 ? byDirection.over.hits  / byDirection.over.total  : null
  const underRate = byDirection.under.total > 0 ? byDirection.under.hits / byDirection.under.total : null
  const gap = (overRate != null && underRate != null) ? underRate - overRate : 0
  // Each model score point ≈ 1% probability shift. Gap in % → score point correction.
  const recommendedOverAdj = gap > 0 ? -Math.round(gap * 100) : 0

  return { buckets, calibAfter, calibSample, byDirection, byLabelDir, byStatType, recommendedOverAdj, currentOverAdj: -3, sampleSize: rows.length }
}

// ── Streak data ───────────────────────────────────────────────────────────────
interface StreakEntry {
  id:        string
  game_date: string
  legs:      GradedLeg[]
  result:    'hit' | 'miss' | 'void' | null
  isPending: boolean
}

interface StreakData {
  currentStreak:      number
  longestStreak:      number
  totalDays:          number
  hitRate:            number | null
  currentStreakPicks: StreakEntry[]
  allHistory:         StreakEntry[]
}

async function loadStreakData(): Promise<StreakData> {
  const { data: raw } = await supabase
    .from('curated_parlays')
    .select('id, game_date, legs, result, pass, change_summary')
    .eq('active', true)
    .or('superseded.is.null,superseded.eq.false')
    .eq('parlay_type', 'streak')
    .order('game_date', { ascending: false })
    .limit(60)

  if (!raw || raw.length === 0) {
    return { currentStreak: 0, longestStreak: 0, totalDays: 0, hitRate: null, currentStreakPicks: [], allHistory: [] }
  }

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

  // Fetch game logs for actual results
  const playerNames = [...new Set(raw.flatMap((p) => ((p.legs as GradedLeg[]) ?? []).map((l) => l.player_name)))]
  const gameDates   = [...new Set(raw.map((p) => p.game_date as string))]

  const { data: logsRaw } = await supabase
    .from('player_game_logs')
    .select('player_name, game_date, points, rebounds, assists, steals, blocks, fg3m, pra, minutes')
    .in('player_name', playerNames)
    .in('game_date', gameDates)

  const logIndex = new Map<string, Record<string, unknown>>()
  for (const log of logsRaw ?? [])
    logIndex.set(`${log.player_name}|${log.game_date}`, log as Record<string, unknown>)

  function getActual(log: Record<string, unknown>, stat: string): number | null {
    const map: Record<string, string> = { points: 'points', rebounds: 'rebounds', assists: 'assists', steals: 'steals', blocks: 'blocks', three_pointers: 'fg3m', pra: 'pra' }
    const f = map[stat]; return f != null && log[f] != null ? Number(log[f]) : null
  }

  const entries: StreakEntry[] = raw.map((p) => {
    const isPending = (p.game_date as string) >= today
    const legs = ((p.legs as Array<Record<string, unknown>>) ?? []).map((l) => {
      const log    = logIndex.get(`${l.player_name}|${p.game_date}`)
      const mins   = log ? Number(log.minutes ?? 0) : null
      const noData = !log || (mins !== null && mins < 5)
      const actual = (noData || isPending) ? null : getActual(log!, l.stat_type as string)
      const hit    = actual === null ? null
        : l.direction === 'over' ? actual > Number(l.line) : actual < Number(l.line)
      return {
        player_name: l.player_name as string,
        team:        (l.team ?? '') as string,
        stat_type:   l.stat_type as string,
        line:        Number(l.line),
        direction:   l.direction as 'over' | 'under',
        actual, hit,
        l10_hits:  Number(l.l10_hits ?? 0),
        l10_total: Number(l.l10_total ?? 1),
      }
    })
    return {
      id:        p.id as string,
      game_date: p.game_date as string,
      legs,
      result:    p.result as 'hit' | 'miss' | 'void' | null,
      isPending,
    }
  })

  // Current streak: consecutive hits from most recent graded day
  let currentStreak = 0
  const currentStreakPicks: StreakEntry[] = []
  for (const e of entries) {
    if (e.isPending) { currentStreakPicks.unshift(e); continue }
    if (e.result === 'hit') { currentStreak++; currentStreakPicks.unshift(e) }
    else break
  }

  // Longest streak ever
  let longestStreak = 0
  let run = 0
  for (const e of [...entries].reverse()) {
    if (e.result === 'hit') { run++; longestStreak = Math.max(longestStreak, run) }
    else if (e.result === 'miss') run = 0
  }

  // Hit rate
  const graded = entries.filter((e) => e.result === 'hit' || e.result === 'miss')
  const hits   = graded.filter((e) => e.result === 'hit')
  const hitRate = graded.length > 0 ? hits.length / graded.length : null

  return {
    currentStreak,
    longestStreak,
    totalDays: entries.length,
    hitRate,
    currentStreakPicks,
    allHistory: entries,
  }
}

async function loadGradedParlays(): Promise<GradedParlay[]> {
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0]

  const { data: parlays } = await supabase
    .from('curated_parlays')
    .select('id, title, game_date, parlay_type, est_multiplier, legs, result, pass, change_summary, replaces_id')
    .eq('active', true)
    .or('superseded.is.null,superseded.eq.false')
    .gte('game_date', cutoff)
    .order('game_date', { ascending: false })

  if (!parlays || parlays.length === 0) return []

  // Also load superseded (original morning) parlays for Pass 2 comparison display
  const replacesIds = parlays
    .filter((p) => (p as Record<string, unknown>).replaces_id)
    .map((p) => (p as Record<string, unknown>).replaces_id as string)

  const originalMap = new Map<string, Record<string, unknown>>()
  if (replacesIds.length > 0) {
    const { data: originals } = await supabase
      .from('curated_parlays')
      .select('id, legs')
      .in('id', replacesIds)
    for (const o of originals ?? []) {
      originalMap.set(o.id as string, o as Record<string, unknown>)
    }
  }

  const lookups = new Set<string>()
  for (const p of parlays) {
    for (const l of (p.legs as GradedLeg[] | null) ?? [])
      lookups.add(`${l.player_name}|${p.game_date}`)
  }

  const playerNames = [...new Set([...lookups].map((k) => k.split('|')[0]))]
  const gameDates   = [...new Set([...lookups].map((k) => k.split('|')[1]))]

  const { data: logsRaw } = await supabase
    .from('player_game_logs')
    .select('player_name, game_date, points, rebounds, assists, steals, blocks, fg3m, pra, minutes')
    .in('player_name', playerNames)
    .in('game_date', gameDates)

  const logIndex = new Map<string, Record<string, unknown>>()
  for (const log of logsRaw ?? [])
    logIndex.set(`${log.player_name}|${log.game_date}`, log as Record<string, unknown>)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

  function getActual(log: Record<string, unknown>, stat: string): number | null {
    const map: Record<string, string> = { points: 'points', rebounds: 'rebounds', assists: 'assists', steals: 'steals', blocks: 'blocks', three_pointers: 'fg3m', pra: 'pra' }
    const f = map[stat]; return f != null && log[f] != null ? Number(log[f]) : null
  }

  return parlays.map((p) => {
    const legs      = (p.legs as Array<Record<string, unknown>> | null) ?? []
    const isPending = (p.game_date as string) >= today

    const gradedLegs: GradedLeg[] = legs.map((l) => {
      const log    = logIndex.get(`${l.player_name}|${p.game_date}`)
      const mins   = log ? Number(log.minutes ?? 0) : null
      const noData = !log || (mins !== null && mins < 5)
      const actual = noData ? null : getActual(log!, l.stat_type as string)
      const hit    = actual === null ? null
        : l.direction === 'over' ? actual > Number(l.line) : actual < Number(l.line)
      return {
        player_name: l.player_name as string,
        team:        l.team as string,
        stat_type:   l.stat_type as string,
        line:        Number(l.line),
        direction:   l.direction as 'over' | 'under',
        actual, hit,
        l10_hits:  Number(l.l10_hits ?? 0),
        l10_total: Number(l.l10_total ?? 1),
      }
    })

    const playableLegs = gradedLegs.filter((l) => l.hit !== null)
    const settledLegs  = playableLegs
    const hitLegs      = settledLegs.filter((l) => l.hit === true)
    const storedResult = p.result as string | null

    // Sportsbook rules: void legs are removed, remaining legs evaluated normally.
    // Only fully void if no playable legs remain.
    let parlayHit: boolean | null
    if (isPending) {
      parlayHit = null
    } else if (storedResult === 'hit') {
      parlayHit = true
    } else if (storedResult === 'miss') {
      parlayHit = false
    } else if (storedResult === 'void' && playableLegs.length > 0) {
      // Re-evaluate voided parlays: if playable legs exist, use sportsbook rules
      parlayHit = playableLegs.some((l) => l.hit === false) ? false
        : playableLegs.every((l) => l.hit === true) ? true
        : null
    } else if (storedResult === 'void') {
      parlayHit = null // truly void — no playable legs
    } else {
      // No stored result — compute from legs (sportsbook void rules)
      parlayHit = playableLegs.length === 0 ? null
        : playableLegs.some((l) => l.hit === false) ? false
        : playableLegs.every((l) => l.hit === true) ? true
        : null
    }

    // If this is a Pass 2 update, grade the original morning legs too
    const replacesId = (p as Record<string, unknown>).replaces_id as string | null
    let originalLegs: GradedLeg[] | null = null
    let originalHit: boolean | null = null

    if (replacesId && originalMap.has(replacesId)) {
      const origParlay = originalMap.get(replacesId)!
      const origRawLegs = (origParlay.legs as Array<Record<string, unknown>> | null) ?? []
      originalLegs = origRawLegs.map((l) => {
        const log    = logIndex.get(`${l.player_name}|${p.game_date}`)
        const mins   = log ? Number(log.minutes ?? 0) : null
        const noData = !log || (mins !== null && mins < 5)
        const actual = noData ? null : getActual(log!, l.stat_type as string)
        const hit    = actual === null ? null
          : l.direction === 'over' ? actual > Number(l.line) : actual < Number(l.line)
        return {
          player_name: l.player_name as string,
          team:        l.team as string,
          stat_type:   l.stat_type as string,
          line:        Number(l.line),
          direction:   l.direction as 'over' | 'under',
          actual, hit,
          l10_hits:  Number(l.l10_hits ?? 0),
          l10_total: Number(l.l10_total ?? 1),
        }
      })
      const origPlayable = originalLegs.filter((l) => l.hit !== null)
      originalHit = origPlayable.length === 0 ? null
        : origPlayable.some((l) => l.hit === false) ? false
        : origPlayable.every((l) => l.hit === true) ? true
        : null
    }

    return {
      id:             p.id as string,
      title:          p.title as string,
      game_date:      p.game_date as string,
      parlay_type:    (p.parlay_type as string) ?? 'sgp',
      est_multiplier: Number(p.est_multiplier),
      legs:           gradedLegs,
      hit:            parlayHit,
      leg_hit_rate:   settledLegs.length > 0 ? hitLegs.length / settledLegs.length : null,
      is_pending:     isPending,
      pass:           (p as Record<string, unknown>).pass as number | null,
      change_summary: (p as Record<string, unknown>).change_summary as string | null,
      original_legs:  originalLegs,
      original_hit:   originalHit,
    }
  })
}

// ── UI helpers ─────────────────────────────────────────────────────────────────
const TIER_COLORS = {
  LOCK: { bar: 'bg-[var(--color-lock)]',  text: 'text-[var(--color-lock)]',  badge: 'bg-[var(--color-lock)]/12 border-[var(--color-lock)]/30 text-[var(--color-lock)]',  glow: 'shadow-[0_0_12px_rgba(0,214,143,0.25)]' },
  PLAY: { bar: 'bg-[var(--color-play)]', text: 'text-[var(--color-play)]', badge: 'bg-[var(--color-play)]/12 border-[var(--color-play)]/30 text-[var(--color-play)]', glow: 'shadow-[0_0_12px_rgba(255,184,0,0.2)]' },
  LEAN: { bar: 'bg-[var(--color-lean)]', text: 'text-[var(--color-lean)]',  badge: 'bg-[var(--color-lean)]/12 border-[var(--color-lean)]/30 text-[var(--color-lean)]',     glow: 'shadow-[0_0_12px_rgba(59,130,246,0.2)]'  },
  FADE: { bar: 'bg-[var(--color-fade)]',    text: 'text-[var(--color-fade)]',      badge: 'bg-[var(--color-fade)]/12 border-[var(--color-fade)]/30 text-[var(--color-fade)]',           glow: '' },
}

function HitBar({ rate, colorClass }: { rate: number; colorClass: string }) {
  const pct = Math.round(rate * 100)
  return (
    <div className="flex items-center gap-3">
      <div className="flex-1 h-2 bg-white/[0.06] rounded-full overflow-hidden">
        <div className={`meter-fill origin-left h-full rounded-full ${colorClass}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-sm font-black w-10 text-right tabular-nums">{pct}%</span>
    </div>
  )
}

// ── Snapshot reader ───────────────────────────────────────────────────────────
// Reads the pre-computed Props History snapshot (populated by /api/performance-snapshot
// after each grading run). Falls back to live queries if the snapshot is missing or stale.

interface SnapshotRow {
  computed_at:     string
  totals:          TierMap
  days:            number
  daily_breakdown: Array<{ date: string; tiers: TierMap }>
  calibration:     CalibrationData
}

async function loadPropsDataFromSnapshot(): Promise<{
  totals: TierMap; days: number; dailyBreakdown: Map<string, TierMap>; calibration: CalibrationData
} | null> {
  const { data, error } = await supabase
    .from('performance_snapshot')
    .select('computed_at, totals, days, daily_breakdown, calibration')
    .eq('id', 1)
    .single()

  if (error || !data) return null

  const row = data as unknown as SnapshotRow
  // The snapshot is rebuilt once a night, right after grading, and nothing it
  // holds changes in between. Accept it for 30 hours (one nightly cycle plus
  // slack); a 6-hour limit sent most of the day to the slow live scan below.
  const ageMs = Date.now() - new Date(row.computed_at).getTime()
  if (ageMs > SNAPSHOT_MAX_AGE_MS) return null

  const dailyBreakdown = new Map<string, TierMap>()
  for (const { date, tiers } of row.daily_breakdown ?? [])
    dailyBreakdown.set(date, tiers)

  return { totals: row.totals, days: row.days, dailyBreakdown, calibration: row.calibration }
}

const SNAPSHOT_MAX_AGE_MS = 30 * 3600 * 1000

// ── Cached loaders ────────────────────────────────────────────────────────────
// This page reads ?tab=, so it renders on every request and `revalidate` above
// does not cache it. The loaders are cached instead (30 min, and expired by the
// grading routes), so the live prop_grades scan runs at most once per window.
// Maps are stored as entry arrays because the cache keeps JSON.

type PropsData = { totals: TierMap; days: number; dailyBreakdown: [string, TierMap][]; calibration: CalibrationData }

const getPropsData = cachedUnlessEmpty<PropsData>(
  async () => {
    // Try snapshot first (single fast SELECT). Fall back to live paginated queries.
    const snap = await loadPropsDataFromSnapshot()
    if (snap) return { ...snap, dailyBreakdown: [...snap.dailyBreakdown] }
    const [a, c] = await Promise.all([loadAllTimeTotals(), loadCalibrationData()])
    return { totals: a.totals, days: a.days, dailyBreakdown: [], calibration: c }
  },
  (d) => d.totals.ALL.total === 0,
  'performance-props-v1',
)

const getDailyBreakdown = cachedUnlessEmpty<[string, TierMap][]>(
  async () => [...(await loadDailyBreakdownFromResults())],
  (d) => d.length === 0,
  'performance-daily-v1',
)

const getGradedParlays = cachedUnlessEmpty<GradedParlay[]>(
  loadGradedParlays,
  (d) => d.length === 0,
  'performance-parlays-v1',
)

const NO_LOCKS: LockRecordData = { hits: 0, total: 0, breakEven: null, roi: null }
const getLockRecord = cachedUnlessEmpty<LockRecordData>(
  () => loadLockRecord().catch(() => NO_LOCKS),
  (r) => r.total === 0,
  'performance-lock-model-v1',
)

const getStreakData = cachedUnlessEmpty<StreakData>(
  loadStreakData,
  (d) => d.totalDays === 0,
  'performance-streaks-v1',
)

// ── Page ──────────────────────────────────────────────────────────────────────
export default async function PerformancePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab: rawTab } = await searchParams
  const tab = rawTab === 'parlays' ? 'parlays' : rawTab === 'streaks' ? 'streaks' : 'props'

  // Only load data needed for the active tab
  const [
    propsData,
    gradedParlays,
    streakData,
    dailyBreakdownLive,
    lockRecord,
  ] = await Promise.all([
    tab === 'props' ? getPropsData() : Promise.resolve(null),
    tab === 'parlays' ? getGradedParlays() : Promise.resolve([] as GradedParlay[]),
    tab === 'streaks' ? getStreakData()    : Promise.resolve(null as StreakData | null),
    // Always load daily breakdown from prop_results (same source as Model Performance on home page).
    // This bypasses snapshot staleness and the prop_grades 5000-row limit.
    tab === 'props' ? getDailyBreakdown() : Promise.resolve([] as [string, TierMap][]),
    tab === 'props' ? getLockRecord() : Promise.resolve(NO_LOCKS),
  ])

  const totals        = propsData?.totals        ?? null
  const days          = propsData?.days          ?? 0
  // Prefer live prop_results data; snapshot daily_breakdown only as last resort
  const dailyBreakdown = new Map<string, TierMap>(
    dailyBreakdownLive.length > 0 ? dailyBreakdownLive : propsData?.dailyBreakdown ?? [],
  )
  const calibration   = propsData?.calibration   ?? null
  const hasData       = (totals?.ALL.total ?? 0) > 0

  const valueParlays   = gradedParlays.filter((p) => p.parlay_type === 'value')
  const comboParlays   = gradedParlays.filter((p) => p.parlay_type === 'combo')
  const premiumParlays = gradedParlays.filter((p) => p.parlay_type === 'premium')
  const jackpotParlays = gradedParlays.filter((p) => p.parlay_type === 'jackpot')

  const tabs = [
    { key: 'props',   label: 'Prop History' },
    { key: 'parlays', label: 'Parlays'      },
    { key: 'streaks', label: 'Streaks'      },
  ] as const

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-8">

      <PageHero
        eyebrow="Track record"
        title="Performance"
        accent="teal"
        description="How Prizm's picks have actually done: every graded prop, the daily pick streak, and each parlay size."
      >
        {tab === 'props' && hasData && (() => {
          const lock = totals!.LOCK, play = totals!.PLAY
          const ph = (lock?.hits ?? 0) + (play?.hits ?? 0), pt = (lock?.total ?? 0) + (play?.total ?? 0)
          const pct = (h: number, t: number) => (t > 0 ? Math.round((h / t) * 100) : null)
          return (
            <div className="grid grid-cols-3 gap-2 sm:gap-3 max-w-xl">
              <StatTile value={pct(ph, pt)} suffix="%" label="All picks" hint={`${ph.toLocaleString()}/${pt.toLocaleString()} hit`} tone="primary" />
              <StatTile value={lock ? pct(lock.hits, lock.total) : null} suffix="%" label="LOCK, all time" hint={lock ? `${lock.hits.toLocaleString()}/${lock.total.toLocaleString()}` : undefined} tone="lock" />
              <StatTile value={play ? pct(play.hits, play.total) : null} suffix="%" label="PLAY" hint={play ? `${play.hits.toLocaleString()}/${play.total.toLocaleString()}` : undefined} tone="play" />
            </div>
          )
        })()}
        <nav aria-label="Performance views" className="inline-flex w-fit items-center gap-1 rounded-full border border-white/[0.08] bg-[#0F1117]/60 p-1">
          {tabs.map(({ key, label }) => (
            <a
              key={key}
              href={`/performance${key === 'props' ? '' : `?tab=${key}`}`}
              aria-current={tab === key ? 'page' : undefined}
              className={[
                'px-4 py-1.5 rounded-full text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                tab === key ? 'bg-white/[0.12] text-white' : 'text-white/50 hover:text-white/80',
              ].join(' ')}
            >
              {label}
            </a>
          ))}
        </nav>
      </PageHero>

      {/* ═══ PROP HISTORY TAB ═══ */}
      {tab === 'props' && (!hasData ? (
        <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-16 flex flex-col items-center gap-4 text-center">
          <div className="w-14 h-14 rounded-2xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center">
            <svg className="w-7 h-7 text-white/40" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
            </svg>
          </div>
          <div>
            <p className="text-white/50 font-semibold">No graded results yet</p>
            <p className="text-white/45 text-sm mt-1 max-w-sm">
              Results appear automatically once today&apos;s games finish and game logs are fetched.
            </p>
          </div>
        </div>
      ) : (
        <>
          <LockRecord record={lockRecord} />

          {/* ── All-time rolling stats ── */}
          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <h2 className="text-lg font-bold text-white">All-time</h2>
              <span className="text-xs text-white/45">{days} day{days !== 1 ? 's' : ''} tracked · {totals!.ALL.total.toLocaleString()} props graded · picks shown above</span>
            </div>
            {(() => {
              // Lead with the picks (LOCK + PLAY); every-prop rates are context, not the record.
              const card = (key: string, title: string, t: { hits: number; total: number } | undefined, color: string | null, muted = false) =>
                !t || t.total === 0 ? null : (
                  <div key={key} className={`rounded-2xl border border-white/[0.07] p-4 flex flex-col gap-1 ${muted ? 'bg-transparent' : 'bg-white/[0.02]'}`}>
                    <span className={`text-[10px] font-black uppercase tracking-wider ${muted ? 'text-white/35' : color ?? 'text-white/60'}`}>{title}</span>
                    <span className={`${muted ? 'text-xl text-white/50' : `text-3xl ${color ?? 'text-white'}`} font-black mt-1`}>{Math.round((t.hits / t.total) * 100)}%</span>
                    <span className="text-xs text-white/45">{t.hits.toLocaleString()}/{t.total.toLocaleString()} hit</span>
                  </div>
                )
              return (
                <>
                  <p className="text-xs text-white/45">Not picks, shown for context:</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {card('fade', 'FADE (scored, not picked)', totals!.FADE, null, true)}
                    {card('lean', 'LEAN (retired tier)', totals!.LEAN, null, true)}
                    {card('all', 'Every scored prop', totals!.ALL, null, true)}
                  </div>
                </>
              )
            })()}
          </div>

          {/* ── Results at real odds (this season) ── */}
          {calibration!.roi && calibration!.roi.rows.length > 0 && (() => {
            const { since, rows } = calibration!.roi!
            const get = (dir: string, b: string) => rows.find((r) => r.direction === dir && r.bucket === b)
            const sum = (dir: string) => rows.filter((r) => r.direction === dir).reduce((a, r) => ({ n: a.n + r.n, profit: a.profit + r.profit }), { n: 0, profit: 0 })
            const over = sum('over'), under = sum('under')
            const pct = (t: { n: number; profit: number }) => (t.n ? (t.profit / t.n) * 100 : 0)
            return (
              <div className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <h2 className="text-lg font-bold text-white">Results at real odds</h2>
                  <span className="text-xs text-white/45">Since {formatDate(since)} · return per $1 bet at the listed price</span>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-white/[0.07] bg-white/[0.02] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                        <th className="px-4 py-3 text-left font-semibold">Side</th>
                        {ROI_BUCKETS.map((b) => (
                          <th key={b} className="px-3 py-3 text-right font-semibold">Score {b}</th>
                        ))}
                        <th className="px-4 py-3 text-right font-semibold">All</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {(['over', 'under'] as const).map((dir) => {
                        const t = dir === 'over' ? over : under
                        const r = pct(t)
                        return (
                          <tr key={dir}>
                            <td className={`px-4 py-3 font-semibold ${dir === 'over' ? 'text-blue-400' : 'text-orange-400'}`}>{dir === 'over' ? 'Overs' : 'Unders'}</td>
                            {ROI_BUCKETS.map((b) => <RoiCell key={b} row={get(dir, b)} />)}
                            <td className={`px-4 py-3 text-right font-mono font-bold ${r > 3 ? 'text-[var(--color-lock)]' : r >= -3 ? 'text-white/80' : 'text-[var(--color-fade)]'}`}>
                              {r > 0 ? '+' : ''}{r.toFixed(1)}%
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-xs text-white/45 leading-relaxed max-w-3xl">
                  Hit rate alone hides the price: books charge more on popular sides, so a prop can hit more than half the
                  time and still lose money. Overs are priced worse than unders. Anything within about ±3% is break-even at these sample sizes;
                  cells under 30 props are not shown. Past results, not a promise.
                </p>
              </div>
            )
          })()}

          {/* ── Closing line value of logged picks ── */}
          {calibration!.clv && (() => {
            const all = calibration!.clv!.rows.find((r) => r.label === 'ALL')
            const n = all?.n ?? 0
            const moves = all ? all.toward + all.against : 0
            const towardPct = moves > 0 ? Math.round((all!.toward / moves) * 100) : null
            const shift = all?.priceShiftPts ?? null
            const enough = n >= 200
            return (
              <div className="flex flex-col gap-3">
                <div className="flex items-baseline justify-between gap-3 flex-wrap">
                  <h2 className="text-lg font-bold text-white">Do picks beat the closing price?</h2>
                  <span className="text-xs text-white/45">{n > 0 ? `${n.toLocaleString()} LOCK + PLAY picks since Dec 20` : 'LOCK + PLAY picks'}</span>
                </div>
                {n === 0 ? (
                  <div className="rounded-2xl border border-dashed border-white/[0.1] bg-white/[0.02] px-5 py-6 text-sm text-white/60">
                    Tracking started Dec 20. The first results show up after tonight&apos;s games close.
                  </div>
                ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <StatTile value={towardPct} suffix="%" label="Line moves toward the pick" hint={moves > 0 ? `${all!.toward} of ${moves} moves · 50% = no edge` : 'No line moves yet'} tone={towardPct == null ? 'neutral' : towardPct > 55 ? 'lock' : towardPct < 45 ? 'fade' : 'neutral'} />
                  <StatTile value={shift} decimals={1} prefix={shift != null && shift > 0 ? '+' : ''} suffix=" pts" label="Price change, same line" hint="Positive = the price got worse after the pick" tone={shift == null ? 'neutral' : shift > 0.5 ? 'lock' : shift < -0.5 ? 'fade' : 'neutral'} />
                  <StatTile value={all && all.graded > 0 ? (all.profit / all.graded) * 100 : null} decimals={1} suffix="%" label="Return at the pick price" hint={all ? `${all.graded.toLocaleString()} graded` : undefined} tone="neutral" />
                </div>
                )}
                <p className="text-xs text-white/45 leading-relaxed max-w-3xl">
                  Each pick is frozen with its line and price the first time it shows up, then compared with the last line
                  before tip-off. Beating the closing price shows real skill much sooner than win/loss records do.
                  {enough ? '' : ' Still collecting: wait for a few hundred picks before reading much into it.'}
                </p>
              </div>
            )
          })()}

          {/* ── OVER vs UNDER breakdown ── */}
          {calibration!.sampleSize >= 20 && (() => {
            const STAT_SHORT: Record<string, string> = { points: 'PTS', rebounds: 'REB', assists: 'AST', steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA' }
            const { over, under } = calibration!.byDirection
            const overRate  = over.total  > 0 ? over.hits  / over.total  : null
            const underRate = under.total > 0 ? under.hits / under.total : null
            const gap = overRate != null && underRate != null ? Math.round((underRate - overRate) * 100) : null

            return (
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-lg font-bold text-white">Overs vs unders</h2>
                  <span className="text-xs text-white/45">{calibration!.sampleSize.toLocaleString()} graded props · hit rate</span>
                </div>

                {/* Direction cards */}
                <div className="grid grid-cols-2 gap-3">
                  {([
                    { dir: 'Overs',  d: over,  rate: overRate,  color: 'text-blue-400',   border: 'border-blue-400/20',   bg: 'bg-blue-400/[0.04]'   },
                    { dir: 'Unders', d: under, rate: underRate, color: 'text-orange-400', border: 'border-orange-400/20', bg: 'bg-orange-400/[0.04]' },
                  ] as const).map(({ dir, d, rate, color, border, bg }) => (
                    <div key={dir} className={`rounded-2xl border ${border} ${bg} p-4 flex flex-col gap-1`}>
                      <span className={`text-[11px] font-bold uppercase tracking-wider ${color}`}>{dir}</span>
                      <span className={`text-3xl font-black mt-1 tabular-nums ${color}`}>
                        {rate != null ? `${Math.round(rate * 100)}%` : '—'}
                      </span>
                      <span className="text-xs text-white/45">{d.hits.toLocaleString()}/{d.total.toLocaleString()} hit</span>
                    </div>
                  ))}
                </div>

                {/* Gap + model note */}
                {gap != null && (
                  <p className="text-xs text-white/50 leading-relaxed">
                    {gap === 0 ? 'Overs and unders hit equally often.' : <>{gap > 0 ? 'Unders' : 'Overs'} hit <span className="font-bold text-white/80">{Math.abs(gap)} points</span> more often.</>}{' '}
                    Hit rate ignores the price; see Results at real odds above for what that means for money.
                  </p>
                )}

                {/* By label: OVER vs UNDER hit rate */}
                <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.05] flex items-center justify-between">
                    <span className="text-xs text-white/60 font-semibold">Hit rate by tier</span>
                    <div className="flex items-center gap-4 text-[11px] text-white/50">
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-blue-400" />Over</span>
                      <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-orange-400" />Under</span>
                    </div>
                  </div>
                  <div className="divide-y divide-white/[0.04]">
                    {(['LOCK', 'PLAY', 'LEAN', 'FADE'] as const).map((label) => {
                      const d = calibration!.byLabelDir[label]
                      if (!d) return null
                      const oRate = d.over.total  > 0 ? d.over.hits  / d.over.total  : null
                      const uRate = d.under.total > 0 ? d.under.hits / d.under.total : null
                      if (d.over.total + d.under.total === 0) return null
                      const c = TIER_COLORS[label]
                      return (
                        <div key={label} className="px-4 py-3 flex items-center gap-3">
                          <span className={`text-[10px] font-black w-10 shrink-0 px-1.5 py-0.5 rounded border text-center ${c.badge}`}>{label}</span>
                          <div className="flex-1 grid grid-cols-2 gap-3">
                            {([['OVER', oRate, d.over] , ['UNDER', uRate, d.under]] as [string, number | null, {hits:number;total:number}][]).map(([dir, rate, split]) => (
                              <div key={dir} className="flex items-center gap-2">
                                <div className="hidden sm:block flex-1 h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                                  <div className={`meter-fill origin-left h-full rounded-full ${dir === 'OVER' ? 'bg-blue-400' : 'bg-orange-400'}`}
                                    style={{ width: rate != null ? `${Math.round(rate * 100)}%` : '0%' }} />
                                </div>
                                <span className={`text-sm font-bold tabular-nums w-10 sm:text-right ${dir === 'OVER' ? 'text-blue-400' : 'text-orange-400'}`}>
                                  {rate != null ? `${Math.round(rate * 100)}%` : '—'}
                                </span>
                                <span className="text-[10px] text-white/40 tabular-nums sm:w-20 text-right">{split.hits.toLocaleString()}/{split.total.toLocaleString()}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>

                {/* Stat type hit rates */}
                <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.05]">
                    <span className="text-xs text-white/60 font-semibold">Hit rate by stat</span>
                  </div>
                  <div className="divide-y divide-white/[0.04]">
                    {Object.entries(calibration!.byStatType)
                      .sort((a, b) => (b[1].total) - (a[1].total))
                      .map(([stat, d]) => {
                        if (d.total < 5) return null
                        const rate = d.hits / d.total
                        const pct  = Math.round(rate * 100)
                        return (
                          <div key={stat} className="px-4 py-2.5 flex items-center gap-3">
                            <span className="text-xs text-white/50 w-10 shrink-0">{STAT_SHORT[stat] ?? stat}</span>
                            <div className="flex-1 h-1.5 bg-white/[0.06] rounded-full overflow-hidden">
                              <div className={`meter-fill origin-left h-full rounded-full ${pct >= 60 ? 'bg-[var(--color-lock)]' : pct >= 50 ? 'bg-[var(--color-play)]' : 'bg-white/30'}`}
                                style={{ width: `${pct}%` }} />
                            </div>
                            <span className="text-xs font-bold tabular-nums text-white/50 w-10 text-right">{pct}%</span>
                            <span className="text-[10px] text-white/40 tabular-nums w-20 text-right">{d.hits.toLocaleString()}/{d.total.toLocaleString()}</span>
                          </div>
                        )
                      })}
                  </div>
                </div>
              </div>
            )
          })()}

          {/* ── Score calibration ── */}
          {calibration!.sampleSize >= 20 && (() => {
            const filledBuckets = calibration!.buckets.filter((b) => b.total >= 5)
            if (filledBuckets.length === 0) return null
            return (
              <div className="flex flex-col gap-4">
                <div className="flex items-center justify-between">
                  <div className="flex flex-col gap-0.5">
                    <h2 className="text-lg font-bold text-white">Score calibration</h2>
                    <p className="text-xs text-white/50">Does a score of 70 really hit 70% of the time?</p>
                    <p className="text-xs text-white/40">
                      {calibration!.calibAfter
                        ? `Only props graded after ${formatDate(calibration!.calibAfter)} (${(calibration!.calibSample ?? 0).toLocaleString()}), which the calibration wasn't fitted on.`
                        : 'Includes the props the calibration was fitted on, so it can look better than it is.'}
                    </p>
                  </div>
                </div>
                <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/[0.05] grid grid-cols-4 text-[10px] text-white/45 font-semibold uppercase tracking-wider">
                    <span>Score</span>
                    <span className="text-center">Expected</span>
                    <span className="text-center">Actual</span>
                    <span className="text-right">Sample</span>
                  </div>
                  <div className="divide-y divide-white/[0.04]">
                    {filledBuckets.map((b) => {
                      const expected = Math.round((b.min + b.max) / 2)
                      const actual   = Math.round((b.hits / b.total) * 100)
                      const delta    = actual - expected
                      const deltaColor = Math.abs(delta) <= 5 ? 'text-[var(--color-lock)]'
                        : Math.abs(delta) <= 12 ? 'text-[var(--color-play)]' : 'text-[var(--color-fade)]'
                      return (
                        <div key={b.label} className="px-4 py-2.5 grid grid-cols-4 items-center">
                          <span className="text-xs text-white/60 font-semibold">{b.label}</span>
                          <span className="text-center text-xs text-white/50 tabular-nums">{expected}%</span>
                          <div className="flex items-center justify-center gap-1.5">
                            <span className={`text-xs font-bold ${deltaColor}`}>{actual}%</span>
                            {delta !== 0 && (
                              <span className={`text-[10px] ${deltaColor}`}>
                                {delta > 0 ? `+${delta}` : delta}
                              </span>
                            )}
                          </div>
                          <span className="text-right text-[11px] text-white/45 tabular-nums">{b.total.toLocaleString()}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
                <p className="text-xs text-white/45 leading-relaxed">
                  The small number is actual minus expected. Green: within 5 points. Yellow: off by 6–12.
                  Red: off by more than 12, so scores in that range overstate or understate the real odds.
                  {calibration!.buckets.length > filledBuckets.length &&
                    ` Score ranges with fewer than 5 graded props are hidden (${calibration!.buckets.length - filledBuckets.length} of ${calibration!.buckets.length}).`}
                </p>
              </div>
            )
          })()}

          {/* ── Per-day breakdown (last 5 game days) ── */}
          <div className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between gap-3 flex-wrap">
              <h2 className="text-lg font-bold text-white">Last {dailyBreakdown.size} game days</h2>
              <span className="text-xs text-white/45">Hit rate of LOCK + PLAY picks each day</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

            {[...dailyBreakdown.entries()].map(([date, dayTotals]) => {
              const picks = {
                hits: (dayTotals.LOCK?.hits ?? 0) + (dayTotals.PLAY?.hits ?? 0),
                total: (dayTotals.LOCK?.total ?? 0) + (dayTotals.PLAY?.total ?? 0),
              }
              const overallPct = picks.total > 0 ? Math.round((picks.hits / picks.total) * 100) : null

              return (
                <div key={date} className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                  <div className="p-4 flex flex-col gap-3">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-white/80">{formatDate(date)}</p>
                      {overallPct !== null && (
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] text-white/45">Picks</span>
                          <span className={`text-sm font-black tabular-nums ${overallPct >= 55 ? 'text-[var(--color-lock)]' : overallPct >= 45 ? 'text-white/80' : 'text-[var(--color-fade)]'}`}>
                            {overallPct}%
                          </span>
                          <span className="text-xs text-white/45 tabular-nums">
                            {picks.hits}/{picks.total}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-3">
                      {(['LOCK', 'PLAY', 'LEAN', 'FADE'] as const).map((label) => {
                        const row = dayTotals[label]
                        if (!row || row.total === 0) return null
                        const c = TIER_COLORS[label]
                        return (
                          <div key={label} className="flex items-center gap-3">
                            <span className={`text-[10px] font-black w-14 shrink-0 px-1.5 py-0.5 rounded border text-center ${c.badge}`}>
                              {label}
                            </span>
                            <div className="flex-1">
                              <HitBar rate={row.hits / row.total} colorClass={c.bar} />
                            </div>
                            <span className="text-xs text-white/45 shrink-0 w-14 text-right tabular-nums">
                              {row.hits}/{row.total}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                </div>
              )
            })}
            </div>
          </div>
        </>
      ))}

      {/* ═══ STREAKS TAB ═══ */}
      {tab === 'streaks' && streakData && (() => {
        const { currentStreak, longestStreak, totalDays, hitRate, currentStreakPicks, allHistory } = streakData
        const STAT_SHORT: Record<string, string> = { points: 'PTS', rebounds: 'REB', assists: 'AST', steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA' }

        // Last-10 tracker: newest on the right, today's pick (pending) last.
        // Voids are skipped so the row only shows decided days and today.
        const TOTAL = 10
        const recent = allHistory
          .filter((e) => e.isPending || e.result === 'hit' || e.result === 'miss')
          .slice(0, TOTAL)
          .reverse()
          .map((e): 'hit' | 'miss' | 'pending' => (e.isPending ? 'pending' : e.result === 'hit' ? 'hit' : 'miss'))
        const bubbles: Array<'hit' | 'miss' | 'pending' | 'empty'> = [
          ...Array<'empty'>(TOTAL - recent.length).fill('empty'),
          ...recent,
        ]

        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-lg font-bold text-white">Daily pick streak</h2>
              </div>
              <span className="text-[10px] text-white/40">{totalDays} day{totalDays !== 1 ? 's' : ''} tracked</span>
            </div>

            {/* Stat cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <StatTile value={currentStreak} label="Current streak" tone={currentStreak >= 3 ? 'lock' : currentStreak > 0 ? 'play' : 'neutral'} />
              <StatTile value={longestStreak} label="Longest streak" tone="primary" />
              <StatTile value={hitRate !== null ? Math.round(hitRate * 100) : null} suffix="%" label="Hit rate" tone={hitRate !== null && hitRate >= 0.6 ? 'lock' : 'neutral'} />
              <StatTile value={totalDays} label="Days tracked" tone="neutral" />
            </div>

            {/* 10-bubble tracker */}
            <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs text-white/60 font-semibold">Last 10 days</span>
                <span className="text-[11px] text-white/45">one pick a day</span>
              </div>
              <div className="flex items-center gap-2">
                {bubbles.map((state, i) => (
                  <div
                    key={i}
                    className={`flex-1 h-4 rounded-full transition-all ${
                      state === 'hit'     ? 'bg-[var(--color-lock)] shadow-[0_0_8px_rgba(0,214,143,0.5)]'
                      : state === 'miss' ? 'bg-[var(--color-fade)]'
                      : state === 'pending' ? 'bg-[var(--color-play)] animate-pulse'
                      : 'bg-white/[0.08]'
                    }`}
                  />
                ))}
              </div>
              <div className="flex items-center gap-4 flex-wrap">
                {[
                  { color: 'bg-[var(--color-lock)]', label: 'Hit' },
                  { color: 'bg-[var(--color-fade)]',     label: 'Miss' },
                  { color: 'bg-[var(--color-play)] animate-pulse', label: 'Pending' },
                  { color: 'bg-white/[0.08]', label: 'Empty' },
                ].map(({ color, label }) => (
                  <div key={label} className="flex items-center gap-1.5">
                    <div className={`w-2.5 h-2.5 rounded-full ${color}`} />
                    <span className="text-[10px] text-white/50">{label}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Current streak picks */}
            {currentStreakPicks.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-white/75">
                  {currentStreak > 0 ? `Current Streak · ${currentStreak} day${currentStreak !== 1 ? 's' : ''}` : 'Today\'s Pick'}
                </h3>
                {currentStreakPicks.map((entry) => (
                  <div key={entry.id} className={`rounded-2xl border overflow-hidden ${entry.isPending ? 'border-orange-400/20 bg-orange-400/[0.03]' : 'border-[var(--color-lock)]/20 bg-[var(--color-lock)]/[0.03]'}`}>
                    <div className="px-4 py-2.5 flex items-center justify-between border-b border-white/[0.05]">
                      <span className="text-xs text-white/50 font-semibold">{formatDate(entry.game_date)}</span>
                      <span className={`text-[10px] font-black uppercase ${entry.isPending ? 'text-orange-400' : 'text-[var(--color-lock)]'}`}>
                        {entry.isPending ? '⏳ Pending' : '✓ Hit'}
                      </span>
                    </div>
                    <div className="px-4 py-3 flex flex-col gap-2">
                      {entry.legs.map((leg, i) => (
                        <div key={i} className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className={`w-1.5 h-1.5 rounded-full shrink-0 ${leg.hit === null ? 'bg-orange-400 animate-pulse' : leg.hit ? 'bg-[var(--color-lock)]' : 'bg-[var(--color-fade)]'}`} />
                            <span className="text-sm text-white/70 font-medium truncate">{leg.player_name}</span>
                            <span className="text-xs text-white/35 shrink-0">
                              {leg.direction === 'over' ? 'O' : 'U'}{leg.line} {STAT_SHORT[leg.stat_type] ?? leg.stat_type}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            {leg.actual !== null && (
                              <span className="text-xs font-mono text-white/50">actual: {leg.actual}</span>
                            )}
                            <span className={`text-xs font-bold ${leg.hit === null ? 'text-orange-400' : leg.hit ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>
                              {leg.hit === null ? '—' : leg.hit ? '✓' : '✗'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Full history */}
            {allHistory.length > 0 && (
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-white/75">Full History</h3>
                {allHistory.map((entry) => {
                  const statusColor = entry.isPending ? 'text-orange-400' : entry.result === 'hit' ? 'text-[var(--color-lock)]' : entry.result === 'miss' ? 'text-[var(--color-fade)]' : 'text-white/45'
                  const statusText  = entry.isPending ? 'PENDING' : entry.result === 'hit' ? 'HIT' : entry.result === 'miss' ? 'MISS' : 'VOID'
                  const dotColor    = entry.isPending ? 'bg-orange-400 animate-pulse' : entry.result === 'hit' ? 'bg-[var(--color-lock)]' : entry.result === 'miss' ? 'bg-[var(--color-fade)]' : 'bg-white/20'

                  return (
                    <details key={entry.id} className="group rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                      <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer select-none hover:bg-white/[0.02] transition-colors list-none">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                          <span className="text-sm font-semibold text-white/60 truncate">
                            {entry.legs.map((l) => l.player_name).join(' · ')}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="text-xs text-white/45">{formatDate(entry.game_date)}</span>
                          <span className={`text-xs font-black ${statusColor}`}>{statusText}</span>
                        </div>
                      </summary>
                      <div className="border-t border-white/[0.05] px-4 py-3 flex flex-col gap-1.5">
                        {entry.legs.map((leg, i) => (
                          <div key={i} className="flex items-center justify-between gap-2 py-0.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-xs text-white/50 truncate">{leg.player_name}</span>
                              <span className="text-xs text-white/45 shrink-0">
                                {leg.direction === 'over' ? 'O' : 'U'}{leg.line} {STAT_SHORT[leg.stat_type] ?? leg.stat_type}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {leg.actual !== null && (
                                <span className="text-xs font-mono text-white/50">actual: {leg.actual}</span>
                              )}
                              <span className={`text-xs font-bold ${leg.hit === null ? 'text-white/40' : leg.hit ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>
                                {leg.hit === null ? (entry.isPending ? '—' : 'VOID') : leg.hit ? '✓' : '✗'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )
                })}
              </div>
            )}

            {totalDays === 0 && (
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] p-8 text-center">
                <p className="text-sm text-white/45">No streak data yet — picks appear after games are scheduled</p>
              </div>
            )}
          </div>
        )
      })()}

      {/* ═══ PARLAYS TAB ═══ */}
      {tab === 'parlays' && ([
        { label: '2-leg', sublabel: 'The two strongest picks of the day', parlays: valueParlays,   accent: 'text-[var(--color-lock)]', dot: 'bg-[var(--color-lock)]', minHitPct: 35 },
        { label: '3-leg', sublabel: 'Three picks, about 4x payout',      parlays: comboParlays,   accent: 'text-cyan-400',            dot: 'bg-cyan-400',            minHitPct: 15 },
        { label: '4-leg', sublabel: 'Four picks, about 6x payout',       parlays: premiumParlays, accent: 'text-[var(--color-play)]', dot: 'bg-[var(--color-play)]', minHitPct: 12 },
        { label: '5-leg', sublabel: 'Five picks, about 11x payout',      parlays: jackpotParlays, accent: 'text-[#A29BFE]',           dot: 'bg-[#A29BFE]',           minHitPct: 5 },
      ] as const).map(({ label, sublabel, parlays, accent, dot, minHitPct }) => {
        const settled   = parlays.filter((p) => p.hit !== null)
        const hits      = settled.filter((p) => p.hit === true)
        const allLegs   = parlays.flatMap((p) => p.legs).filter((l) => l.hit !== null)
        const legHits   = allLegs.filter((l) => l.hit === true)
        const parlayPct = settled.length > 0 ? Math.round(hits.length / settled.length * 100) : null
        const legPct    = allLegs.length  > 0 ? Math.round(legHits.length / allLegs.length * 100) : null
        const STAT_SHORT: Record<string, string> = { points: 'PTS', rebounds: 'REB', assists: 'AST', steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA' }

        return (
          <div key={label} className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex flex-col gap-0.5">
                <h2 className="text-lg font-bold text-white">{label}</h2>
                <p className="text-[10px] text-white/40">{sublabel}</p>
              </div>
              <span className="text-[10px] text-white/40">{parlays.length} parlay{parlays.length !== 1 ? 's' : ''} · last 30 days</span>
            </div>

            {parlays.length === 0 ? (
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.01] p-8 text-center">
                <p className="text-sm text-white/45">No {label.toLowerCase()} tracked yet</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-3 gap-3">
                  {[
                    { stat: 'Parlay Hit Rate', value: parlayPct !== null ? `${parlayPct}%` : '—', sub: `${hits.length}/${settled.length} settled`, color: parlayPct !== null && parlayPct >= minHitPct ? accent : 'text-white' },
                    { stat: 'Leg Hit Rate',    value: legPct    !== null ? `${legPct}%`    : '—', sub: `${legHits.length}/${allLegs.length} legs`,   color: legPct    !== null && legPct    >= 60       ? accent : 'text-white' },
                    { stat: 'Pending',         value: String(parlays.filter((p) => p.is_pending).length), sub: 'awaiting results', color: 'text-[var(--color-play)]' },
                  ].map(({ stat, value, sub, color }) => (
                    <div key={stat} className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4 flex flex-col gap-1">
                      <span className="text-[10px] font-black uppercase tracking-wider text-white/50">{stat}</span>
                      <span className={`text-2xl font-black mt-1 ${color}`}>{value}</span>
                      <span className="text-xs text-white/45">{sub}</span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-2">
                  {parlays.map((parlay) => {
                    const statusColor = parlay.is_pending ? 'text-[var(--color-play)]'
                      : parlay.hit === null ? 'text-white/45'
                      : parlay.hit ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'
                    const statusText  = parlay.is_pending ? 'PENDING'
                      : parlay.hit === null ? 'VOID'
                      : parlay.hit ? `HIT ~${parlay.est_multiplier}×` : 'MISS'
                    const settledLegs = parlay.legs.filter((l) => l.hit !== null)
                    const hitCount    = settledLegs.filter((l) => l.hit).length

                    return (
                      <details key={parlay.id} className="group rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 overflow-hidden">
                        <summary className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer select-none hover:bg-white/[0.02] transition-colors list-none">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-2 h-2 rounded-full shrink-0 ${
                              parlay.is_pending ? `${dot} animate-pulse`
                              : parlay.hit === null ? 'bg-white/20'
                              : parlay.hit ? 'bg-[var(--color-lock)]' : 'bg-[var(--color-fade)]'
                            }`} />
                            <span className="text-sm font-semibold text-white/80 truncate">{formatDate(parlay.game_date)}</span>
                            {parlay.pass === 2 && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full border text-amber-400 bg-amber-400/10 border-amber-400/25 shrink-0">UPDATED</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {!parlay.is_pending && settledLegs.length > 0 && (
                              <span className="text-xs text-white/50">{hitCount}/{settledLegs.length} legs</span>
                            )}
                            <span className={`text-xs font-black ${statusColor}`}>{statusText}</span>
                          </div>
                        </summary>

                        <div className="border-t border-white/[0.05] px-4 py-3 flex flex-col gap-1.5">
                          {parlay.legs.map((leg, i) => (
                            <div key={i} className="flex items-center justify-between gap-2 py-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs text-white/50 truncate">{leg.player_name}</span>
                                <span className="text-xs text-white/45 shrink-0">
                                  {leg.direction === 'over' ? 'O' : 'U'}{leg.line} {STAT_SHORT[leg.stat_type] ?? leg.stat_type}
                                </span>
                                <span className="text-[10px] text-white/40 shrink-0">{leg.l10_hits}/{leg.l10_total} L{leg.l10_total}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {leg.actual !== null && (
                                  <span className="text-xs font-mono text-white/50">actual: {leg.actual}</span>
                                )}
                                <span className={`text-xs font-bold ${leg.hit === null ? 'text-white/40' : leg.hit ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>
                                  {leg.hit === null ? (parlay.is_pending ? '—' : 'VOID') : leg.hit ? '✓' : '✗'}
                                </span>
                              </div>
                            </div>
                          ))}

                          {/* Original morning pick (for Pass 2 updated parlays) */}
                          {parlay.pass === 2 && parlay.original_legs && parlay.original_legs.length > 0 && (
                            <div className="mt-3 pt-3 border-t border-white/[0.05]">
                              <div className="flex items-center gap-2 mb-2 flex-wrap">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-white/45">Original Morning Pick</span>
                                {parlay.change_summary && (
                                  <span className="text-[10px] text-amber-400/60 italic">{parlay.change_summary}</span>
                                )}
                                <span className={`text-[10px] font-bold ml-auto ${
                                  parlay.original_hit === null ? 'text-white/40'
                                  : parlay.original_hit ? 'text-[var(--color-lock)]/60' : 'text-[var(--color-fade)]/60'
                                }`}>
                                  {parlay.original_hit === null ? 'VOID' : parlay.original_hit ? 'WOULD HAVE HIT' : 'WOULD HAVE MISSED'}
                                </span>
                              </div>
                              {parlay.original_legs.map((leg, i) => (
                                <div key={i} className="flex items-center justify-between gap-2 py-0.5 opacity-50">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-[11px] text-white/40 truncate line-through">{leg.player_name}</span>
                                    <span className="text-[11px] text-white/40 shrink-0">
                                      {leg.direction === 'over' ? 'O' : 'U'}{leg.line} {STAT_SHORT[leg.stat_type] ?? leg.stat_type}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    {leg.actual !== null && (
                                      <span className="text-[11px] font-mono text-white/40">actual: {leg.actual}</span>
                                    )}
                                    <span className={`text-[11px] font-bold ${leg.hit === null ? 'text-white/15' : leg.hit ? 'text-[var(--color-lock)]/50' : 'text-[var(--color-fade)]/50'}`}>
                                      {leg.hit === null ? 'VOID' : leg.hit ? '\u2713' : '\u2717'}
                                    </span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </details>
                    )
                  })}
                </div>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
