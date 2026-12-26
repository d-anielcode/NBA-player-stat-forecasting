import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { applyCalibration, calibratedPct } from '@/lib/calibration'
import { loadLineupMap, lineupBadgeFor } from '@/lib/lineups'
import { LineupBadge } from '@/components/LineupBadge'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import { etYmd } from '@/lib/game-day'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Feed' }

const STAT_LABELS: Record<string, string> = {
  points:         'PTS',
  rebounds:       'REB',
  assists:        'AST',
  steals:         'STL',
  blocks:         'BLK',
  three_pointers: '3PM',
  pra:            'PRA',
}

interface FeedLeg {
  player_name:       string
  team:              string
  stat_type:         string
  line:              number
  direction:         'over' | 'under'
  odds?:             number
  confidence_label?: string
  confidence_score?: number
  l10_hits?:         number
  l10_total?:        number
  l5_hits?:          number
  l5_total?:         number
}

interface CuratedParlay {
  id:             string
  title:          string
  description?:   string | null
  parlay_type:    'sgp' | 'multi' | 'premium' | 'value' | 'combo' | 'jackpot' | 'streak'
  game_date:      string
  est_multiplier?: number | null
  legs:           FeedLeg[]
  created_at:     string
  active:         boolean
  result?:        'hit' | 'miss' | 'void' | null
  pass?:          1 | 2 | null
  replaces_id?:   string | null
  change_summary?: string | null
  superseded?:    boolean
}

interface FeedAnnouncement {
  id:         string
  game_date:  string
  message:    string
  type:       string
  created_at: string
}

interface StreakState {
  currentStreak: number          // consecutive days both picks hit
  history:       CuratedParlay[] // last 10 streak entries, newest first
  todayPick:     CuratedParlay | null
}

async function getFeedData(): Promise<{ parlays: CuratedParlay[]; streakState: StreakState; announcements: FeedAnnouncement[] }> {
  // Only show the final version of each parlay (non-superseded)
  const [parlayRes, announcementRes] = await Promise.all([
    supabase
      .from('curated_parlays')
      .select('*')
      .eq('active', true)
      .or('superseded.is.null,superseded.eq.false')
      .in('parlay_type', ['value', 'combo', 'premium', 'jackpot', 'streak'])
      .order('game_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(70),
    supabase
      .from('feed_announcements')
      .select('*')
      .order('game_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(30),
  ])

  const { data, error } = parlayRes
  const emptyState = { parlays: [], streakState: { currentStreak: 0, history: [], todayPick: null }, announcements: [] }

  if (error) {
    if (error.code === '42P01') return emptyState
    console.error('[feed] Supabase error:', error.message)
    return emptyState
  }

  const announcements = (announcementRes?.data ?? []) as FeedAnnouncement[]
  const all     = (data ?? []) as CuratedParlay[]
  const parlays = all.filter((p) => p.parlay_type !== 'streak')
  const streaks = all.filter((p) => p.parlay_type === 'streak')
    .sort((a, b) => b.game_date.localeCompare(a.game_date))

  // Compute streak: walk history from most recent graded day, count consecutive hits
  const today    = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const todayPick = streaks.find((s) => s.game_date === today) ?? null
  const graded   = streaks.filter((s) => s.game_date < today && s.result != null)

  let currentStreak = 0
  for (const s of graded) {
    if (s.result === 'hit') currentStreak++
    else break  // miss or void resets streak
  }

  return {
    parlays,
    streakState: { currentStreak, history: streaks.slice(0, 10), todayPick },
    announcements,
  }
}

function formatDate(dateStr: string): string {
  const today = etYmd(new Date())
  const yesterday = etYmd(new Date(Date.now() - 86_400_000))
  if (dateStr === today) return 'Today'
  if (dateStr === yesterday) return 'Yesterday'
  return new Date(dateStr + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** "No parlays posted Nov 9 – Nov 14" when whole days separate two posted dates, else null. */
function gapLabel(older: string, newer: string): string | null {
  const day = 86_400_000
  const a = Date.parse(older + 'T12:00:00Z') + day
  const b = Date.parse(newer + 'T12:00:00Z') - day
  if (!(b >= a)) return null
  const f = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  return a === b ? `No parlays posted ${f(a)}` : `No parlays posted ${f(a)} – ${f(b)}`
}

/** Older stored notices use the retired tier names; show them by leg count. */
function legacyNames(text: string): string {
  return text.replace(/Safe Pick/g, '2-leg').replace(/Combo/g, '3-leg')
    .replace(/High Roller/g, '4-leg').replace(/Jackpot/g, '5-leg')
}

/** Product of each leg's calibrated hit rate, or null when a leg has no score. */
function modelParlayProb(legs: FeedLeg[], gameDate: string): number | null {
  if (!legs.length) return null
  let p = 1
  for (const l of legs) {
    if (l.confidence_score == null) return null
    p *= applyCalibration(l.confidence_score, l.stat_type, l.confidence_label, gameDate) / 100
  }
  return p
}

function formatPostedAt(iso: string): string {
  const d = new Date(iso)
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) + ' ET'
}

function labelStyle(label: string | undefined) {
  if (label === 'LOCK') return 'text-[var(--color-lock)] bg-[var(--color-lock)]/10 border-[var(--color-lock)]/25'
  if (label === 'PLAY') return 'text-[var(--color-play)] bg-[var(--color-play)]/10 border-[var(--color-play)]/25'
  if (label === 'LEAN') return 'text-[var(--color-lean)] bg-[var(--color-lean)]/10 border-[var(--color-lean)]/25'
  return 'text-[var(--text-tertiary)] bg-[var(--bg-surface-2)] border-[var(--border-default)]'
}

function oddsStr(odds: number | undefined): string {
  if (odds == null) return '−110'
  return odds > 0 ? `+${odds}` : `${odds}`
}

function resultBadge(result?: 'hit' | 'miss' | 'void' | null) {
  if (!result) return null
  if (result === 'hit')  return <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border text-[var(--color-lock)] bg-[var(--color-lock)]/10 border-[var(--color-lock)]/25">HIT</span>
  if (result === 'miss') return <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border text-[var(--color-fade)] bg-[var(--color-fade)]/10 border-[var(--color-fade)]/25">MISS</span>
  return <span className="text-[10px] font-bold px-2 py-0.5 rounded-md border text-[var(--text-tertiary)] bg-[var(--bg-surface-2)] border-[var(--border-default)]">VOID</span>
}

export default async function FeedPage() {
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [{ parlays, streakState, announcements }, lineupMap] = await Promise.all([
    getFeedData(),
    loadLineupMap(supabase, todayET),
  ])
  const { currentStreak, history, todayPick } = streakState

  // Group announcements by game_date
  const announcementsByDate = new Map<string, FeedAnnouncement[]>()
  for (const a of announcements) {
    if (!announcementsByDate.has(a.game_date)) announcementsByDate.set(a.game_date, [])
    announcementsByDate.get(a.game_date)!.push(a)
  }

  // Group parlays by game_date
  const byDate = new Map<string, CuratedParlay[]>()
  for (const p of parlays) {
    if (!byDate.has(p.game_date)) byDate.set(p.game_date, [])
    byDate.get(p.game_date)!.push(p)
  }
  const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a))

  // Last-10 tracker: the most recent graded daily picks, oldest on the left,
  // then today's pick (pending) on the far right. Same rule as currentStreak:
  // ungraded past days are skipped, not counted as misses.
  const TOTAL = 10
  const todayState: 'pending' | 'hit' | 'miss' | null =
    !todayPick ? null
    : todayPick.result === 'hit' ? 'hit'
    : todayPick.result === 'miss' ? 'miss'
    : todayPick.result == null ? 'pending' : null
  const pastResults = history
    .filter((s) => s.game_date < todayET && (s.result === 'hit' || s.result === 'miss'))
    .slice(0, TOTAL - (todayState ? 1 : 0))
    .reverse()
    .map((s) => s.result as 'hit' | 'miss')
  const bars: Array<'hit' | 'miss' | 'pending' | 'empty'> = [
    ...Array<'empty'>(Math.max(0, TOTAL - pastResults.length - (todayState ? 1 : 0))).fill('empty'),
    ...pastResults,
    ...(todayState ? [todayState] : []),
  ]

  const todayCount = byDate.get(todayET)?.length ?? 0
  const graded = parlays.filter((p) => p.result === 'hit' || p.result === 'miss')
  const gradedCount = graded.length
  const hitCount = graded.filter((p) => p.result === 'hit').length

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">

      <PageHero
        eyebrow="Model-built parlays"
        title="Feed"
        accent="teal"
        description="The daily pick and the parlays the model builds from the strongest props each morning, with its estimated chance that every leg hits."
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 max-w-2xl">
          <StatTile value={currentStreak} label="Daily pick streak" hint="Hits in a row" tone="lock" />
          <StatTile value={todayCount} label="Today's parlays" hint={todayCount ? 'Posted this morning' : 'Posted by about 5 AM ET'} tone="primary" />
          <div className="col-span-2 sm:col-span-1">
            <StatTile
              value={gradedCount ? Math.round((hitCount / gradedCount) * 100) : null}
              suffix="%"
              label="Parlays hit"
              hint={gradedCount ? `${hitCount} of ${gradedCount} graded in the feed below` : 'None graded yet'}
              tone="play"
            />
          </div>
        </div>
        <div className="flex items-center gap-3" aria-label={`Daily pick: ${currentStreak} hits in a row`}>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/45">Last 10</span>
          <div className="flex items-center gap-1">
            {bars.map((state, i) => (
              <div
                key={i}
                className={`w-5 h-2 rounded-full ${
                  state === 'hit'       ? 'bg-[var(--color-lock)] shadow-[0_0_8px_rgba(0,214,143,0.5)]'
                  : state === 'miss'    ? 'bg-[var(--color-fade)]'
                  : state === 'pending' ? 'bg-[var(--color-play)] animate-pulse'
                  : 'bg-white/10'
                }`}
              />
            ))}
          </div>
          {todayState === 'pending' && <span className="text-[11px] text-[var(--color-play)]">Today pending</span>}
        </div>
      </PageHero>

      {parlays.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-default)] p-16 text-center flex flex-col gap-3">
          <p className="text-[var(--text-secondary)] text-sm font-semibold">No parlays posted yet</p>
          <p className="text-[var(--text-tertiary)] text-xs max-w-xs mx-auto leading-relaxed">
            Auto-curated parlays are generated daily after props are pulled. Check back soon.
          </p>
        </div>
      ) : dates.map((date, i) => (
        <div key={date} className="flex flex-col gap-3">

          {/* Say so when days are missing between two posted dates (newest first) */}
          {i > 0 && gapLabel(date, dates[i - 1]) && (
            <p className="text-center text-[11px] text-[var(--text-tertiary)]">{gapLabel(date, dates[i - 1])}</p>
          )}

          {/* Date header */}
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-bold text-foreground">{formatDate(date)}</h2>
            <div className="flex-1 h-px bg-gradient-to-r from-white/10 to-transparent" />
          </div>

          {/* Announcements for this date */}
          {(announcementsByDate.get(date) ?? []).map((ann) => (
            <div key={ann.id} className="bg-[var(--bg-surface)]/70 border border-white/[0.07] rounded-2xl overflow-hidden">
              <div className={`h-px w-full bg-gradient-to-r from-transparent ${
                ann.type === 'pass2_update' ? 'via-[#FFB800]/40' : 'via-[#3B82F6]/30'
              } to-transparent`} />
              <div className="p-4 sm:p-5 flex items-start gap-3">
                <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                  ann.type === 'pass2_update'
                    ? 'bg-[#FFB800]/10 text-[#FFB800]'
                    : 'bg-[#3B82F6]/10 text-[#3B82F6]'
                }`}>
                  {ann.type === 'pass2_update' ? (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                  ) : (
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-widest font-semibold mb-1">Prizm Update</p>
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{legacyNames([...new Set(ann.message.split('. '))].join('. '))}</p>
                  <p className="text-[10px] text-[var(--text-tertiary)] mt-1.5">{formatPostedAt(ann.created_at)}</p>
                </div>
              </div>
            </div>
          ))}

          {/* Parlay cards — value first, combo, then premium, then jackpot */}
          <div className="grid gap-3 lg:grid-cols-2 items-start">
          {[...byDate.get(date)!].sort((a, b) => {
            const order = (t: string) => t === 'value' ? 0 : t === 'combo' ? 1 : t === 'premium' ? 2 : t === 'jackpot' ? 3 : 4
            return order(a.parlay_type) - order(b.parlay_type)
          }).map((parlay) => {
            const isPremiumTier = parlay.parlay_type === 'premium' || parlay.parlay_type === 'jackpot'
            return (
              <div
                key={parlay.id}
                className={`relative bg-[var(--bg-surface)] border rounded-2xl overflow-hidden shadow-[var(--shadow-card)] ${
                  parlay.result === 'hit' ? 'border-[var(--color-lock)]/30'
                  : isPremiumTier ? 'border-primary/30' : 'border-white/[0.07]'
                }`}
              >
                {/* Pass 2 update banner */}
                {parlay.pass === 2 && parlay.change_summary && (
                  <div className="flex items-start gap-2.5 px-4 py-2.5 bg-[#FFB800]/[0.06] border-b border-[#FFB800]/15">
                    <svg className="w-3.5 h-3.5 text-[#FFB800] shrink-0 mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                    </svg>
                    <p className="text-[11px] text-[#FFB800]/80 leading-snug">
                      <span className="font-bold text-[#FFB800]">Updated</span>
                      {' \u2014 '}{parlay.change_summary}
                    </p>
                  </div>
                )}

                {/* Card header */}
                {(() => {
                  const prob = modelParlayProb(parlay.legs as FeedLeg[], parlay.game_date)
                  const pct = prob != null ? Math.round(prob * 100) : null
                  return (
                    <div className="px-4 pt-4 pb-3 border-b border-white/[0.06] flex items-start justify-between gap-3 bg-gradient-to-b from-white/[0.03] to-transparent">
                      <div className="min-w-0 flex flex-col gap-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-base font-bold text-[var(--text-primary)]">{parlay.legs.length}-leg parlay</p>
                          {resultBadge(parlay.result)}
                        </div>
                        <p className="text-[11px] text-[var(--text-tertiary)]">
                          Posted {formatPostedAt(parlay.created_at)}
                          {parlay.est_multiplier != null && (
                            <span title="Approximate payout multiple at the listed odds">
                              {' · '}<span className="font-mono font-semibold text-[#C9C3FF]">pays ~{parlay.est_multiplier.toFixed(1)}×</span>
                            </span>
                          )}
                        </p>
                      </div>
                      {pct != null && (
                        <div
                          className="shrink-0 text-right"
                          title="Chance all legs hit, multiplying each leg's historical hit rate (assumes the legs are independent)."
                        >
                          <div className="text-2xl font-bold font-mono leading-none text-foreground tabular-nums">~{pct}%</div>
                          <div className="mt-1 text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">model hit chance</div>
                          <div className="mt-1.5 h-1 w-20 ml-auto rounded-full bg-white/10 overflow-hidden">
                            <div className="meter-fill h-full rounded-full bg-gradient-to-r from-primary to-[var(--color-lock)] origin-left" style={{ width: `${Math.min(100, pct)}%` }} />
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })()}

                {/* Legs */}
                <div className="flex flex-col">
                  {(parlay.legs as FeedLeg[]).map((leg, i) => (
                    <Link
                      key={`${leg.player_name}-${leg.stat_type}-${i}`}
                      href={`/player/${encodeURIComponent(leg.player_name)}`}
                      className="px-4 py-2.5 flex items-center justify-between gap-2 border-b border-white/[0.05] last:border-b-0 hover:bg-white/[0.035] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="text-xs font-black text-[var(--text-tertiary)] w-3 shrink-0">{i + 1}</span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-[var(--text-primary)] truncate flex items-center gap-1.5">
                            <span className="truncate">{leg.player_name}</span>
                            <LineupBadge info={lineupBadgeFor(lineupMap, leg.player_name)} />
                            {leg.team && leg.team !== 'TBD' && (
                              <span className="text-[11px] text-[var(--text-tertiary)] font-normal ml-1.5">{leg.team}</span>
                            )}
                          </p>
                          <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                            <span className={`font-semibold ${leg.direction === 'over' ? 'text-blue-400' : 'text-orange-400'}`}>
                              {leg.direction === 'over' ? 'Over' : 'Under'}
                            </span>
                            {' '}<span className="font-mono text-foreground">{leg.line}</span> {STAT_LABELS[leg.stat_type] ?? leg.stat_type}
                            <span className="ml-2 font-mono text-[var(--text-tertiary)]">{oddsStr(leg.odds)}</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {leg.l10_hits != null && leg.l10_total != null && (
                          <span className="hidden sm:inline text-[10px] font-semibold px-1.5 py-0.5 rounded border text-[var(--text-secondary)] bg-white/[0.04] border-white/10 whitespace-nowrap tabular-nums">
                            {leg.l10_hits}/{leg.l10_total} L10
                          </span>
                        )}
                        {leg.confidence_label && (
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${labelStyle(leg.confidence_label)}`}>
                            {calibratedPct(leg.confidence_score, leg.stat_type, leg.confidence_label, parlay.game_date) ?? ''} {leg.confidence_label}
                          </span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>

              </div>
            )
          })}
          </div>
        </div>
      ))}

      {/* How Prizm Feed Works — explainer */}
      <details className="bg-[var(--bg-surface)]/70 border border-white/[0.07] rounded-2xl overflow-hidden">
        <summary className="p-4 cursor-pointer select-none flex items-center justify-between">
          <span className="text-sm font-bold text-[var(--text-secondary)]">How Prizm Feed Works</span>
          <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider">tap to expand</span>
        </summary>
        <div className="px-4 pb-4 text-xs text-[var(--text-secondary)] leading-relaxed flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-3">
          <div>
            <p className="font-bold text-[var(--text-secondary)] mb-0.5">5 AM ET &mdash; Morning Picks</p>
            <p>
              Our model scores every available prop using game logs, defense matchups,
              and historical trends. The top picks become the daily 2-, 3-, 4- and 5-leg parlays.
            </p>
          </div>
          <div>
            <p className="font-bold text-[var(--text-secondary)] mb-0.5">11 AM ET &mdash; Midday Re-evaluation</p>
            <p>
              We re-check all morning picks against updated injury reports and line movements.
              If a key player is ruled out or a line has shifted significantly, we generate
              updated picks marked with an amber banner explaining what changed.
            </p>
          </div>
          <div>
            <p className="font-bold text-[var(--text-secondary)] mb-0.5">Performance Tracking</p>
            <p>
              Only the final version of each parlay (updated if available, otherwise the
              morning pick) is graded for our performance stats. You can see the original
              morning pick and what it would have scored on the performance page.
            </p>
          </div>
        </div>
      </details>
    </div>
  )
}
