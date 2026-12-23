import { supabase } from '@/lib/supabase'
import { playerNameVariants } from '@/lib/player-aliases'
import { normalizePlayerName } from '@/lib/lineups'
import { ConfidenceBadge } from '@/components/ConfidenceBadge'
import { tierTargets } from '@/lib/calibration'
import Link from 'next/link'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import type { Prop, StatType, Direction, ConfidenceLabel } from '@/types'

// Revalidate every 30 min — streak/accuracy data only changes with daily prop+log refresh
export const revalidate = 1800

// ---- Types ----

interface GameLog {
  player_name: string
  game_date:   string
  points:      number
  rebounds:    number
  assists:     number
  steals:      number
  blocks:      number
  fg3m:        number
  pra:         number
  minutes:     number
}

interface StreakEntry {
  prop:       Prop
  streak:     number
  l10HitRate: number | null
}

interface TierAccuracy {
  label:       ConfidenceLabel
  hitRate:     number
  sampleCount: number
}

// ---- Helpers ----

function getStatValue(log: GameLog, statType: StatType): number {
  switch (statType) {
    case 'points':         return log.points
    case 'rebounds':       return log.rebounds
    case 'assists':        return log.assists
    case 'steals':         return log.steals
    case 'blocks':         return log.blocks
    case 'three_pointers': return log.fg3m
    case 'pra':            return log.pra
    default:               return 0
  }
}

function consecutiveStreak(
  logs: GameLog[],
  statType: StatType,
  line: number,
  direction: Direction,
  wantHit: boolean,  // true = hot streak, false = cold streak
): number {
  let streak = 0
  for (const log of logs) {
    if (log.minutes < 5) continue
    const val = getStatValue(log, statType)
    const hit = direction === 'over' ? val > line : val < line
    if (hit === wantHit) streak++
    else break
  }
  return streak
}

function l10HitRate(
  logs: GameLog[],
  statType: StatType,
  line: number,
  direction: Direction,
): number | null {
  const eligible = logs.filter((g) => g.minutes >= 5).slice(0, 10)
  if (eligible.length < 3) return null
  const hits = eligible.filter((g) => {
    const val = getStatValue(g, statType)
    return direction === 'over' ? val > line : val < line
  }).length
  return hits / eligible.length
}

function deduplicateProps(props: Prop[]): Prop[] {
  const best = new Map<string, Prop>()
  for (const prop of props) {
    const key = `${prop.player_name}|${prop.stat_type}|${prop.line}`
    const existing = best.get(key)
    if (!existing || (prop.confidence_score ?? 0) > (existing.confidence_score ?? 0)) {
      best.set(key, prop)
    }
  }
  return [...best.values()].sort(
    (a, b) => (b.confidence_score ?? 0) - (a.confidence_score ?? 0),
  )
}

function formatGameTime(iso: string | undefined | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return d.toLocaleTimeString('en-US', {
    month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
    timeZone: 'America/New_York',
  } as Intl.DateTimeFormatOptions)
}

const STAT_LABELS: Record<StatType, string> = {
  points: 'PTS', rebounds: 'REB', assists: 'AST',
  steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA',
}

// ---- Data fetching ----

async function loadLogsMap(playerNames: string[]): Promise<Map<string, GameLog[]>> {
  const logsMap = new Map<string, GameLog[]>()
  const PLAYER_BATCH = 50
  const batches: string[][] = []
  for (let i = 0; i < playerNames.length; i += PLAYER_BATCH) batches.push(playerNames.slice(i, i + PLAYER_BATCH))
  // Streaks only need recent games, so the 1000-row cap per batch is enough here.
  const results = await Promise.all(batches.map((batch) => supabase
    .from('player_game_logs')
    .select('player_name, game_date, points, rebounds, assists, steals, blocks, fg3m, pra, minutes')
    .in('player_name', [...new Set(batch.flatMap(playerNameVariants))])
    .order('game_date', { ascending: false })))
  for (const { data: logRows, error } of results) {
    if (error) { console.error('[trends] logs error:', error.message); continue }
    for (const row of (logRows ?? [])) {
      const name = normalizePlayerName(String(row.player_name))
      if (!logsMap.has(name)) logsMap.set(name, [])
      logsMap.get(name)!.push({
        player_name: name,
        game_date:   String(row.game_date),
        points:   Number(row.points   ?? 0),
        rebounds: Number(row.rebounds  ?? 0),
        assists:  Number(row.assists   ?? 0),
        steals:   Number(row.steals    ?? 0),
        blocks:   Number(row.blocks    ?? 0),
        fg3m:     Number(row.fg3m      ?? 0),
        pra:      Number(row.pra       ?? 0),
        minutes:  Number(row.minutes   ?? 0),
      })
    }
  }
  return logsMap
}

async function getStreaks(hot: boolean): Promise<StreakEntry[]> {
  const now = new Date().toISOString()
  const allRows: Prop[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data, error } = await supabase
      .from('props')
      .select('*')
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .order('confidence_score', { ascending: false, nullsFirst: false })
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) { console.error('[trends] props error:', error.message); break }
    if (!data || data.length === 0) break
    allRows.push(...(data as Prop[]))
    if (data.length < PAGE) break
    from += PAGE
  }
  const props = deduplicateProps(allRows)
  const playerNames = [...new Set(props.map((p) => p.player_name))]
  const logsMap = await loadLogsMap(playerNames)

  const entries: StreakEntry[] = []
  for (const prop of props) {
    const logs = logsMap.get(normalizePlayerName(prop.player_name)) ?? []
    if (logs.length === 0) continue
    const streak = consecutiveStreak(logs, prop.stat_type, prop.line, prop.direction, hot)
    if (streak >= 5) {
      entries.push({ prop, streak, l10HitRate: l10HitRate(logs, prop.stat_type, prop.line, prop.direction) })
    }
  }

  // Dedupe: per player+stat keep best streak
  const bestPerStat = new Map<string, StreakEntry>()
  for (const entry of entries) {
    const key = `${entry.prop.player_name}|${entry.prop.stat_type}`
    const existing = bestPerStat.get(key)
    if (!existing || entry.streak > existing.streak ||
        (entry.streak === existing.streak && (entry.prop.confidence_score ?? 0) > (existing.prop.confidence_score ?? 0))) {
      bestPerStat.set(key, entry)
    }
  }

  return [...bestPerStat.values()].sort((a, b) => {
    if (b.streak !== a.streak) return b.streak - a.streak
    return (b.prop.confidence_score ?? 0) - (a.prop.confidence_score ?? 0)
  })
}

async function getTierAccuracy(): Promise<TierAccuracy[]> {
  // Read from prop_grades — pre-graded hit/miss records populated by /api/grade
  const cutoff = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10)
  const gradeRows: Record<string, unknown>[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data, error } = await supabase
      .from('prop_grades')
      .select('confidence_label, hit')
      .not('confidence_label', 'is', null)
      .not('hit', 'is', null)
      .gte('game_date', cutoff)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) { console.error('[trends] prop_grades error:', error.message); break }
    if (!data || data.length === 0) break
    gradeRows.push(...data)
    if (data.length < PAGE) break
    from += PAGE
  }
  if (gradeRows.length === 0) return []

  const tally: Record<string, { hits: number; total: number }> = {
    LOCK: { hits: 0, total: 0 },
    PLAY: { hits: 0, total: 0 },
    LEAN: { hits: 0, total: 0 },
    FADE: { hits: 0, total: 0 },
  }

  for (const row of gradeRows) {
    const label = row.confidence_label as string
    if (!(label in tally)) continue
    tally[label].total++
    if (row.hit === true) tally[label].hits++
  }

  const ORDER: ConfidenceLabel[] = ['LOCK', 'PLAY', 'LEAN', 'FADE']
  return ORDER
    .filter((label) => tally[label].total >= 5)
    .map((label) => ({
      label,
      hitRate:     tally[label].hits / tally[label].total,
      sampleCount: tally[label].total,
    }))
}

// ---- UI helpers ----

function hitRateColor(rate: number): string {
  if (rate >= 0.65) return 'text-[var(--color-lock)]'
  if (rate >= 0.52) return 'text-[var(--color-play)]'
  return 'text-[var(--color-fade)]'
}

function tierTargetRate(label: ConfidenceLabel): number | null {
  // The hit-rate targets LOCK/PLAY thresholds are derived from (calibration table).
  // FADE (and legacy LEAN) have no target: FADE means "no pick".
  const t = tierTargets()
  return label === 'LOCK' ? t.LOCK : label === 'PLAY' ? t.PLAY : null
}

const TIER_COLORS: Record<ConfidenceLabel, string> = {
  LOCK: 'text-[var(--color-lock)]',
  PLAY: 'text-[var(--color-play)]',
  LEAN: 'text-[var(--color-lean)]',
  FADE: 'text-[var(--color-fade)]',
}

// ---- Page ----

const STREAK_GROUPS = [10, 9, 8, 7, 6, 5]

export default async function TrendsPage() {
  const [hotEntries, coldEntries, tierAccuracy] = await Promise.all([
    getStreaks(true),
    getStreaks(false),
    getTierAccuracy(),
  ])

  const grouped = (entries: StreakEntry[]) => {
    const map = new Map<number, StreakEntry[]>()
    for (const entry of entries) {
      const key = Math.min(entry.streak, 10)
      if (!map.has(key)) map.set(key, [])
      map.get(key)!.push(entry)
    }
    return map
  }

  const hotGrouped  = grouped(hotEntries)
  const coldGrouped = grouped(coldEntries)

  const lockAcc = tierAccuracy.find((t) => t.label === 'LOCK')

  const streakColumn = (hot: boolean, entries: StreakEntry[], groups: Map<number, StreakEntry[]>) => (
    <section className="flex flex-col gap-4 min-w-0" aria-labelledby={hot ? 'hot-heading' : 'cold-heading'}>
      <div className="flex items-start gap-3">
        <div className={`mt-0.5 w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${hot ? 'bg-orange-500/15 text-orange-400' : 'bg-blue-500/15 text-blue-400'}`}>
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={hot ? 'M13 7h8m0 0v8m0-8l-8 8-4-4-6 6' : 'M13 17h8m0 0v-8m0 8l-8-8-4 4-6-6'} />
          </svg>
        </div>
        <div className="min-w-0">
          <h2 id={hot ? 'hot-heading' : 'cold-heading'} className="text-lg font-bold text-white">
            {hot ? 'Hot streaks' : 'Cold streaks'} <span className="text-sm font-normal text-white/35">{entries.length}</span>
          </h2>
          <p className="text-xs text-white/45 leading-relaxed">
            {hot
              ? 'Cleared tonight\'s line in each of their most recent games.'
              : 'Missed tonight\'s line in each of their most recent games.'}
          </p>
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="py-10 text-center text-sm text-white/35 rounded-2xl border border-dashed border-[var(--border-default)]">
          No {hot ? 'hot' : 'cold'} streaks of 5+ games tonight.
        </div>
      ) : STREAK_GROUPS.map((n) => {
        const group = groups.get(n)
        if (!group || group.length === 0) return null
        return (
          <div key={n} className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold text-white/80">{n === STREAK_GROUPS[0] ? `${n}+` : n} in a row</span>
              <span className="h-px flex-1 bg-gradient-to-r from-white/10 to-transparent" />
              <span className="text-white/35 tabular-nums">{group.length}</span>
            </div>
            {group.map(({ prop, streak, l10HitRate: l10 }, i) => (
              <StreakCard key={`${hot ? 'hot' : 'cold'}-${prop.id ?? i}-${streak}`} prop={prop} streak={streak} l10={l10} hot={hot} />
            ))}
          </div>
        )
      })}
    </section>
  )

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-8">
      <PageHero
        eyebrow="Streaks and accuracy"
        title="Trends"
        accent="blue"
        description="Who keeps clearing (or missing) tonight's lines, and how each confidence tier has actually hit over the last 45 days. A streak on its own is not a pick; the badge is the model's tier for tonight."
      >
        <div className="grid grid-cols-3 gap-2 sm:gap-3 max-w-xl">
          <StatTile value={hotEntries.length} label="Hot streaks" hint={<span className="hidden sm:inline">5+ straight hits</span>} tone="play" />
          <StatTile value={coldEntries.length} label="Cold streaks" hint={<span className="hidden sm:inline">5+ straight misses</span>} tone="blue" />
          <StatTile
            value={lockAcc ? Math.round(lockAcc.hitRate * 100) : null}
            suffix="%"
            label="LOCK hit rate"
            hint={<span className="hidden sm:inline">{lockAcc ? `${lockAcc.sampleCount} props, 45 days` : 'Not enough graded'}</span>}
            tone="lock"
          />
        </div>
      </PageHero>

      {/* ── Tier Accuracy ── */}
      {tierAccuracy.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="acc-heading">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="acc-heading" className="text-lg font-bold text-white">Model accuracy</h2>
            <span className="text-xs text-white/40">Actual hit rate vs. target, last 45 days</span>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {tierAccuracy.map(({ label, hitRate, sampleCount }) => {
              const target  = tierTargetRate(label)
              const delta   = target == null ? 0 : hitRate - target
              const onTrack = Math.abs(delta) <= 0.05
              const above   = delta > 0.05
              return (
                <div key={label} className="flex flex-col gap-2 rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 px-4 py-3.5">
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold tracking-wide ${TIER_COLORS[label]}`}>{label}</span>
                    <span className="text-[10px] text-white/35 tabular-nums">{sampleCount} props</span>
                  </div>
                  <span className={`text-3xl font-bold font-mono ${label === 'FADE' ? 'text-white/70' : hitRateColor(hitRate)}`}>
                    {Math.round(hitRate * 100)}%
                  </span>
                  <div className="relative h-1.5 rounded-full bg-white/[0.07]" aria-hidden="true">
                    <div className="meter-fill absolute inset-y-0 left-0 rounded-full origin-left bg-current opacity-80"
                      style={{ width: `${Math.round(hitRate * 100)}%`, color: label === 'LOCK' ? 'var(--color-lock)' : label === 'PLAY' ? 'var(--color-play)' : 'rgba(255,255,255,0.35)' }} />
                    {target != null && (
                      <div className="absolute -top-1 -bottom-1 w-0.5 rounded bg-white/70" style={{ left: `${Math.round(target * 100)}%` }} title={`Target ${Math.round(target * 100)}%`} />
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    {target == null ? (
                      <span className="text-white/35">No target (not a pick)</span>
                    ) : (
                      <>
                        <span className="text-white/40">Target {Math.round(target * 100)}%</span>
                        <span className={`font-bold ${onTrack ? 'text-white/45' : above ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>
                          {onTrack ? 'on track' : above ? `+${Math.round(delta * 100)} pts` : `${Math.round(delta * 100)} pts`}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-6 items-start">
        {streakColumn(true, hotEntries, hotGrouped)}
        {streakColumn(false, coldEntries, coldGrouped)}
      </div>
    </div>
  )
}

function StreakCard({ prop, streak, l10, hot }: { prop: Prop; streak: number; l10: number | null; hot: boolean }) {
  const dots = Math.min(streak, 10)
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[var(--bg-surface)] px-4 py-3 hover:border-white/15 transition-colors">
      <div className="flex flex-col gap-1 min-w-0">
        <Link
          href={`/player/${encodeURIComponent(prop.player_name)}`}
          className="font-semibold text-white hover:text-primary transition-colors truncate"
        >
          {prop.player_name}
        </Link>
        <span className="text-xs text-white/50">
          <span className={prop.direction === 'over' ? 'text-blue-400 font-semibold' : 'text-orange-400 font-semibold'}>
            {prop.direction === 'over' ? 'Over' : 'Under'}
          </span>{' '}
          <span className="font-mono text-white/85">{prop.line}</span> {STAT_LABELS[prop.stat_type]}
          {prop.commence_time && <span className="text-white/30"> · {formatGameTime(prop.commence_time)}</span>}
        </span>
        <div className="flex items-center gap-1.5" aria-label={`${streak} in a row${l10 != null ? `, last 10 ${Math.round(l10 * 100)}%` : ''}`}>
          <div className="flex gap-0.5" aria-hidden="true">
            {Array.from({ length: 10 }, (_, i) => (
              <span key={i} className={`w-1.5 h-1.5 rounded-full ${i < dots ? (hot ? 'bg-orange-400' : 'bg-blue-400') : 'bg-white/10'}`} />
            ))}
          </div>
          <span className={`text-[11px] font-bold ${hot ? 'text-orange-400' : 'text-blue-400'}`}>{streak} straight</span>
          {l10 != null && (
            <span className={`text-[11px] font-semibold ${hitRateColor(hot ? l10 : 1 - l10)}`}>· L10 {Math.round(l10 * 100)}%</span>
          )}
        </div>
      </div>
      {prop.confidence_label && prop.confidence_score != null && (
        <div className="shrink-0">
          <ConfidenceBadge label={prop.confidence_label} score={prop.confidence_score} statType={prop.stat_type} />
        </div>
      )}
    </div>
  )
}
