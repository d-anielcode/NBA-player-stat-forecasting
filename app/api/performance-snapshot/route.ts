// /api/performance-snapshot
// Pre-computes and stores the Props History tab data (totals, daily breakdown, calibration).
// Called fire-and-forget at the end of /api/grade so the performance page reads a single
// fast SELECT instead of paginating through thousands of prop_grades rows on every visit.
//
// Table: performance_snapshot (id=1, single upsert)
//   id          integer primary key default 1
//   computed_at timestamptz not null default now()
//   totals      jsonb not null
//   days        integer not null default 0
//   daily_breakdown jsonb not null
//   calibration jsonb

import { NextResponse } from 'next/server'
import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { requireCronAuth } from '@/lib/api-auth'
import { outOfSampleBuckets } from '@/lib/calibration'
import { CURRENT_SEASON } from '@/lib/constants'
import { seasonDateRange } from '@/lib/season'
import { expireResultsCache } from '@/lib/cache-tags'

export const maxDuration = 120

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DB = SupabaseClient<any, any, any>

function getServiceClient(): DB {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('Missing SUPABASE env vars')
  return createClient(url, key, { auth: { persistSession: false } })
}

// ── Types (mirrors performance/page.tsx) ──────────────────────────────────────
type Tally = { total: number; hits: number }
type TierMap = Record<string, Tally>

function blankTierMap(): TierMap {
  return { LOCK: { total: 0, hits: 0 }, PLAY: { total: 0, hits: 0 }, LEAN: { total: 0, hits: 0 }, FADE: { total: 0, hits: 0 }, ALL: { total: 0, hits: 0 } }
}

function tally(map: TierMap, label: string, hit: boolean) {
  if (map[label]) { map[label].total++; if (hit) map[label].hits++ }
  map.ALL.total++; if (hit) map.ALL.hits++
}

const CALIB_BUCKETS = [
  { label: '50–54', min: 50, max: 54 }, { label: '55–59', min: 55, max: 59 },
  { label: '60–64', min: 60, max: 64 }, { label: '65–69', min: 65, max: 69 },
  { label: '70–74', min: 70, max: 74 }, { label: '75–79', min: 75, max: 79 },
  { label: '80–84', min: 80, max: 84 }, { label: '85+',   min: 85, max: 99 },
]

// ── Queries ───────────────────────────────────────────────────────────────────

interface GradeRow {
  confidence_score: number | null; confidence_label: string | null; direction: string; stat_type: string; hit: boolean; game_date: string
}

/** Every graded prop, read once and shared by the totals and the calibration. Pages by id
 *  instead of offset, so the last page costs the database no more than the first. */
async function loadGrades(db: DB): Promise<GradeRow[]> {
  const rows: GradeRow[] = []
  let after: number | string | null = null
  const PAGE = 1000
  while (true) {
    let q = db
      .from('prop_grades')
      .select('id, confidence_score, confidence_label, direction, stat_type, hit, game_date')
      .not('hit', 'is', null)
      .order('id')
      .limit(PAGE)
    if (after != null) q = q.gt('id', after)
    const { data, error } = await q
    // A partial read would be saved as the real record: fail and keep the last good one.
    if (error) throw new Error(`prop_grades: ${error.message}`)
    const page = (data ?? []) as (GradeRow & { id: number | string })[]
    rows.push(...page)
    if (page.length < PAGE) break
    after = page[page.length - 1].id
  }
  return rows
}

function computeAllTimeTotals(grades: GradeRow[]) {
  const totals = blankTierMap()
  const dates  = new Set<string>()
  for (const row of grades) {
    if (row.confidence_label == null) continue
    tally(totals, row.confidence_label, row.hit)
    dates.add(row.game_date)
  }
  return { totals, days: dates.size }
}

async function computeDailyBreakdown(db: DB) {
  const today  = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const cutoff = new Date(Date.now() - 10 * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/New_York' })

  const { data } = await db
    .from('prop_grades')
    .select('game_date, confidence_label, hit')
    .not('confidence_label', 'is', null)
    .not('hit', 'is', null)
    .gte('game_date', cutoff)
    .lte('game_date', today)
    .order('game_date', { ascending: false })
    .limit(5000)

  const byDate = new Map<string, TierMap>()
  for (const row of (data ?? []) as { game_date: string; confidence_label: string; hit: boolean }[]) {
    if (!byDate.has(row.game_date)) byDate.set(row.game_date, blankTierMap())
    tally(byDate.get(row.game_date)!, row.confidence_label, row.hit)
  }

  const top5 = [...byDate.keys()].sort((a, b) => b.localeCompare(a)).slice(0, 5)
  return top5.map((d) => ({ date: d, tiers: byDate.get(d)! }))
}

function computeCalibration(grades: GradeRow[]) {
  const rows = grades.filter((r): r is GradeRow & { confidence_score: number; confidence_label: string } => r.confidence_score != null)

  // Bucketize on the CALIBRATED score, using only props graded after the calibration
  // window: the curve was fitted on the earlier props, so they'd match by construction.
  const { buckets, after: calibAfter, sampleSize: calibSample } = outOfSampleBuckets(rows, CALIB_BUCKETS)

  const byDirection = {
    over:  { hits: rows.filter((r) => r.direction === 'over'  && r.hit).length, total: rows.filter((r) => r.direction === 'over').length },
    under: { hits: rows.filter((r) => r.direction === 'under' && r.hit).length, total: rows.filter((r) => r.direction === 'under').length },
  }

  const byLabelDir: Record<string, { over: { hits: number; total: number }; under: { hits: number; total: number } }> = {}
  for (const label of ['LOCK', 'PLAY', 'LEAN', 'FADE']) {
    const sub = rows.filter((r) => r.confidence_label === label)
    byLabelDir[label] = {
      over:  { hits: sub.filter((r) => r.direction === 'over'  && r.hit).length, total: sub.filter((r) => r.direction === 'over').length },
      under: { hits: sub.filter((r) => r.direction === 'under' && r.hit).length, total: sub.filter((r) => r.direction === 'under').length },
    }
  }

  const byStatType: Record<string, { hits: number; total: number }> = {}
  for (const r of rows) {
    if (!byStatType[r.stat_type]) byStatType[r.stat_type] = { hits: 0, total: 0 }
    byStatType[r.stat_type].total++
    if (r.hit) byStatType[r.stat_type].hits++
  }

  const overRate  = byDirection.over.total  > 0 ? byDirection.over.hits  / byDirection.over.total  : null
  const underRate = byDirection.under.total > 0 ? byDirection.under.hits / byDirection.under.total : null
  const gap = (overRate != null && underRate != null) ? underRate - overRate : 0
  const recommendedOverAdj = gap > 0 ? -Math.round(gap * 100) : 0

  return { buckets, calibAfter, calibSample, byDirection, byLabelDir, byStatType, recommendedOverAdj, currentOverAdj: -3, sampleSize: rows.length }
}

/** This season's results at the real odds, by direction × score bucket (SQL fn
 *  prop_roi_by_bucket). Null when the function isn't installed or errors, so
 *  the page just hides the section. */
async function computeRealOddsRoi(db: DB) {
  const since = seasonDateRange(CURRENT_SEASON).start
  const { data, error } = await db.rpc('prop_roi_by_bucket', { since })
  if (error || !data) {
    if (error) console.warn('[performance-snapshot] roi skipped:', error.message)
    return null
  }
  const rows = (data as { direction: string; bucket: string; n: number; hits: number; profit: number }[])
    .map((r) => ({ direction: r.direction, bucket: r.bucket, n: Number(r.n), hits: Number(r.hits), profit: Number(r.profit) }))
  return { since, rows }
}

/** Closing line value of logged picks (SQL fn pick_clv). Null if unavailable. */
async function computePickClv(db: DB) {
  const since = seasonDateRange(CURRENT_SEASON).start
  const { data, error } = await db.rpc('pick_clv', { since })
  if (error || !data) {
    if (error) console.warn('[performance-snapshot] clv skipped:', error.message)
    return null
  }
  const num = (v: unknown) => (v == null ? null : Number(v))
  const rows = (data as Record<string, unknown>[]).map((r) => ({
    label: String(r.label), n: Number(r.n), toward: Number(r.toward), against: Number(r.against),
    sameLine: Number(r.same_line), priceShiftPts: num(r.price_shift_pts),
    graded: Number(r.graded), hits: Number(r.hits), profit: Number(r.profit),
  }))
  return { rows }
}

// ── Handler ───────────────────────────────────────────────────────────────────

export async function GET(req: Request) {
  const authError = requireCronAuth(req)
  if (authError) return authError

  try {
    const db = getServiceClient()

    const [grades, dailyBreakdown, roi, clv] = await Promise.all([
      loadGrades(db),
      computeDailyBreakdown(db),
      computeRealOddsRoi(db),
      computePickClv(db),
    ])
    const { totals, days } = computeAllTimeTotals(grades)
    const calibrationBase = computeCalibration(grades)
    // Stored inside the calibration jsonb so no schema change is needed.
    const calibration = { ...calibrationBase, roi, clv }

    const { error } = await db
      .from('performance_snapshot')
      .upsert({
        id: 1,
        computed_at: new Date().toISOString(),
        totals,
        days,
        daily_breakdown: dailyBreakdown,
        calibration,
      })

    if (error) {
      console.error('[performance-snapshot] upsert error:', error.message)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    console.log(`[performance-snapshot] stored: ${totals.ALL.total} props graded, ${days} days`)
    expireResultsCache()
    return NextResponse.json({ ok: true, total: totals.ALL.total, days })
  } catch (err) {
    console.error('[performance-snapshot] error:', err)
    return NextResponse.json({ error: String(err) }, { status: 500 })
  }
}
