import { supabase } from '@/lib/supabase'
import { ConfidenceBadge } from '@/components/ConfidenceBadge'
import { PropReasonChips } from '@/components/PropReasonChips'
import { StatChart } from '@/components/StatChart'
import { PropSparkline } from '@/components/PropSparkline'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import type { Prop, StatType } from '@/types'
import { playerNameVariants } from '@/lib/player-aliases'
import { TEAM_ABBR, normalizeTeamAbbr } from '@/lib/team-abbr'
import { fetchEspnRosters, resolvePlayerTeam } from '@/lib/rosters'
import { CURRENT_SEASON } from '@/lib/constants'
import { pickSeasonRows, shiftSeason } from '@/lib/season'
import { calibratedPct } from '@/lib/calibration'
import { strongerProp } from '@/lib/dedup'
import { loadLineupMap, lineupBadgeFor } from '@/lib/lineups'
import { LineupBadge } from '@/components/LineupBadge'

export const revalidate = 0

const STAT_LABELS: Record<StatType, string> = {
  points: 'PTS', rebounds: 'REB', assists: 'AST',
  steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA',
}

interface GameLog {
  date:     string
  matchup:  string
  isHome:   boolean
  points:   number
  rebounds: number
  assists:  number
  steals:   number
  blocks:   number
  fg3m:     number
  pra:      number
  minutes:  number
  win:      boolean
}

interface SeasonStats {
  games_played: number
  avg_points:   number | null
  avg_rebounds: number | null
  avg_assists:  number | null
  avg_steals:   number | null
  avg_blocks:   number | null
  avg_fg3m:     number | null
  avg_pra:      number | null
  avg_minutes:  number | null
}

// ── Pure helpers ──────────────────────────────────────────────────────────────
function getStatValue(g: GameLog, statType: StatType): number {
  switch (statType) {
    case 'points':         return g.points
    case 'rebounds':       return g.rebounds
    case 'assists':        return g.assists
    case 'steals':         return g.steals
    case 'blocks':         return g.blocks
    case 'three_pointers': return g.fg3m
    case 'pra':            return g.pra
    default:               return 0
  }
}

/** Opponent from a game-log matchup, as a canonical code (logs use ESPN codes). */
function extractOpponent(matchup: string): string | null {
  return normalizeTeamAbbr(matchup.split(/\s+vs\.\s+|\s+@\s+/)[1])
}

function computeAvgs(logs: GameLog[]) {
  const n = logs.length
  if (n === 0) return null
  const sum = (fn: (g: GameLog) => number) =>
    +(logs.reduce((s, g) => s + fn(g), 0) / n).toFixed(1)
  return {
    n,
    pts:  sum((g) => g.points),
    reb:  sum((g) => g.rebounds),
    ast:  sum((g) => g.assists),
    stl:  sum((g) => g.steals),
    blk:  sum((g) => g.blocks),
    fg3m: sum((g) => g.fg3m),
    pra:  sum((g) => g.pra),
  }
}

function formatDate(dateStr: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [year, month, day] = dateStr.split('-').map(Number)
    return new Date(year, month - 1, day).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric',
    })
  }
  return dateStr.replace(/,\s*\d{4}/, '').trim()
}

function formatGameTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  }) + ' ET'
}

function hitRate(logs: GameLog[], statType: StatType, line: number, direction: 'over' | 'under') {
  const recent = logs.filter((g) => g.minutes >= 5).slice(0, 10)
  const hits = recent.filter((g) => {
    const v = getStatValue(g, statType)
    return direction === 'over' ? v > line : v < line
  }).length
  return { hits, total: recent.length }
}

function deduplicateProps(props: Prop[]): Prop[] {
  const best = new Map<string, Prop>()
  for (const prop of props) {
    const existing = best.get(prop.stat_type)
    if (!existing || strongerProp(prop, existing) < 0) best.set(prop.stat_type, prop)
  }
  return [...best.values()].sort(strongerProp)
}

// ── Line movement indicators ──────────────────────────────────────────────────
function LineMovement({ opening, current }: { opening: number | null | undefined; current: number }) {
  if (opening == null || opening === current) return null
  const delta = current - opening
  const moved = Math.abs(delta)
  if (moved < 0.5) return null
  const up = delta > 0
  return (
    <span
      className={`text-[10px] font-bold ml-1.5 ${up ? 'text-orange-400' : 'text-emerald-400'}`}
      title={`Line moved from ${opening} → ${current}`}
    >
      {up ? '↑' : '↓'}{moved % 1 === 0 ? moved.toFixed(0) : moved.toFixed(1)}
    </span>
  )
}

function SharpMoneyBadge({ opening, current, direction }: { opening: number | null | undefined; current: number; direction: 'over' | 'under' }) {
  if (opening == null) return null
  const delta = current - opening
  if (Math.abs(delta) < 0.5) return null
  // Line moved with direction = sharp money confirming (e.g. OVER and line went up)
  const confirming = direction === 'over' ? delta > 0 : delta < 0
  return (
    <span
      className={`text-[9px] font-black px-1.5 py-0.5 rounded ${confirming ? 'bg-amber-500/20 text-amber-400' : 'bg-red-500/15 text-red-400'}`}
      title={confirming ? 'The line moved toward this side since it opened (often a sign of sharp money)' : 'The line moved away from this side since it opened (often a sign of sharp money on the other side)'}
    >
      {confirming ? 'LINE ↑ FOR' : 'LINE ↓ AGAINST'}
    </span>
  )
}

// ── Hit/Miss game-by-game bubbles ─────────────────────────────────────────────
function HitMissRow({
  logs,
  statType,
  line,
  direction,
}: {
  logs:      GameLog[]
  statType:  StatType
  line:      number
  direction: 'over' | 'under'
}) {
  const relevant = logs.filter((g) => g.minutes >= 5).slice(0, 10)
  if (relevant.length === 0) return null

  return (
    <div className="flex flex-col gap-2">
      <p className="text-[11px] text-white/45 font-semibold">
        Last {relevant.length} games vs {line} line
      </p>
      <div className="flex items-end gap-2 flex-wrap">
        {relevant.map((g, i) => {
          const val = getStatValue(g, statType)
          const hit = direction === 'over' ? val > line : val < line
          const opp = extractOpponent(g.matchup) ?? '—'
          return (
            <div key={i} className="flex flex-col items-center gap-1" title={`${formatDate(g.date)} vs ${opp}: ${val}`}>
              <span className="text-[9px] text-white/40 font-medium">{opp}</span>
              <div className={[
                'w-9 h-9 rounded-full flex items-center justify-center text-[11px] font-bold border-2',
                hit
                  ? 'bg-[var(--color-lock)]/15 border-[var(--color-lock)]/50 text-[var(--color-lock)]'
                  : 'bg-[var(--color-fade)]/10 border-[var(--color-fade)]/40 text-[var(--color-fade)]',
              ].join(' ')}>
                {val}
              </div>
              <span className={`text-[9px] font-bold ${hit ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]/80'}`}>
                {hit ? '✓' : '✗'}
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

// ── Reusable stat grid ────────────────────────────────────────────────────────
function StatGrid({
  label,
  subLabel,
  stats,
  highlight,
}: {
  label: string
  subLabel?: string
  stats: Array<[string, number | null]>
  highlight?: boolean
}) {
  return (
    <div>
      <div className="flex items-baseline gap-2 mb-3 empty:hidden">
        {label && <h2 className="text-lg font-bold text-white">{label}</h2>}
        {subLabel && <p className="text-xs text-white/45">{subLabel}</p>}
      </div>
      <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
        {stats.map(([lbl, value]) => (
          <div
            key={lbl}
            className={[
              'rounded-xl border p-3 text-center',
              highlight
                ? 'bg-primary/[0.08] border-primary/20'
                : 'bg-[var(--bg-surface)]/70 border-white/[0.07]',
            ].join(' ')}
          >
            <div className="text-xl font-bold font-mono text-white">
              {value !== null && value !== undefined ? value : '—'}
            </div>
            <div className="text-xs text-white/35 mt-0.5">{lbl}</div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ── Home/Away comparison ──────────────────────────────────────────────────────
type SplitAvgs = ReturnType<typeof computeAvgs>

function HomeAwaySplits({
  home,
  away,
}: {
  home: SplitAvgs
  away: SplitAvgs
}) {
  if (!home || !away) return null
  const stats: Array<[string, keyof NonNullable<SplitAvgs>]> = [
    ['PTS', 'pts'], ['REB', 'reb'], ['AST', 'ast'],
    ['STL', 'stl'], ['BLK', 'blk'], ['3PM', 'fg3m'], ['PRA', 'pra'],
  ]
  return (
    <div>
      <h2 className="text-lg font-bold text-white mb-3">Home / away splits</h2>
      <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/60 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-white/[0.04] text-white/35 text-xs uppercase tracking-wider">
              <th className="px-4 py-2.5 text-left font-semibold">Split</th>
              {stats.map(([lbl]) => (
                <th key={lbl} className="px-2 py-2.5 text-right font-semibold">{lbl}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {([
              { label: `Home (${home.n}G)`, avgs: home, isHome: true },
              { label: `Away (${away.n}G)`, avgs: away, isHome: false },
            ] as const).map(({ label, avgs }) => (
              <tr key={label} className="hover:bg-white/[0.02] transition-colors">
                <td className="px-4 py-2.5 text-white/55 font-medium whitespace-nowrap">
                  {label}
                </td>
                {stats.map(([lbl, key]) => {
                  const val = avgs[key] as number
                  const other = (label.startsWith('Home') ? away : home)[key] as number
                  const diff = val - other
                  return (
                    <td
                      key={lbl}
                      className={[
                        'px-2 py-2.5 text-right font-mono font-semibold',
                        Math.abs(diff) >= 1.5
                          ? diff > 0 ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'
                          : 'text-white/75',
                      ].join(' ')}
                    >
                      {val}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export async function generateMetadata({ params }: { params: Promise<{ name: string }> }) {
  return { title: decodeURIComponent((await params).name) }
}

export default async function PlayerPage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params
  const playerName = decodeURIComponent(name)
  const now = new Date().toISOString()

  // ── 1–4. Everything this page reads, in one round trip ───────────────────────
  // None of these queries depends on another's result, so they run together
  // instead of one after the other.
  const nameVariants = playerNameVariants(playerName)
  // ET date matches the cron.
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [
    { data: rawProps },
    { data: logRows },
    { data: gradeRows },
    lineupMap,
    { data: seasonRows },
    espnRosters,
  ] = await Promise.all([
    // Props
    supabase
      .from('props')
      .select('*')
      .in('player_name', nameVariants)
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .order('confidence_score', { ascending: false, nullsFirst: false }),
    // ALL game logs (no limit — needed for full-season splits)
    supabase
      .from('player_game_logs')
      .select('*')
      .in('player_name', nameVariants)
      .order('game_date', { ascending: false }),
    // Grade history (past Prizm picks for this player)
    supabase
      .from('prop_grades')
      .select('game_date, stat_type, line, direction, confidence_label, confidence_score, actual_value, hit')
      .in('player_name', nameVariants)
      .not('hit', 'is', null)
      .order('game_date', { ascending: false })
      .limit(20),
    // Today's lineup status for the header badge
    loadLineupMap(supabase, todayET),
    // Season stats
    supabase
      .from('player_season_stats')
      .select('*')
      .in('player_name', nameVariants)
      .in('season', [CURRENT_SEASON, shiftSeason(CURRENT_SEASON, -1)])
      .order('games_played', { ascending: true }),
    // Current ESPN rosters (cached for an hour inside fetchEspnRosters)
    fetchEspnRosters(),
  ])

  if (!rawProps?.length && !logRows?.length && !seasonRows?.length) notFound()

  const playerProps = deduplicateProps((rawProps ?? []) as Prop[])
  const firstProp   = (rawProps ?? [])[0] as Prop | undefined
  const commence    = firstProp?.commence_time
  const homeTeam    = firstProp?.home_team ?? ''
  const awayTeam    = firstProp?.away_team ?? ''
  const playerLineupInfo = lineupBadgeFor(lineupMap, playerName)

  // Same rule as enrich: last season until this season has a real sample.
  // (ascending order → the largest-sample name variant wins per player.)
  const picked = [...pickSeasonRows(
    (seasonRows ?? []) as { player_name: string; season: string; games_played: number | null }[],
    CURRENT_SEASON,
  ).values()].sort((a, b) => (b.games_played ?? 0) - (a.games_played ?? 0))[0]
  const seasonStats: SeasonStats | null = picked ? (picked as unknown as SeasonStats) : null
  const seasonLabel = picked?.season ?? CURRENT_SEASON

  // ── 5. Derive team / opponent context ─────────────────────────────────────────
  // Current ESPN roster first (players move teams), latest game log as fallback.
  const latestMatchup = (logRows?.[0]?.matchup as string) ?? ''
  const homeAbbr = homeTeam ? (TEAM_ABBR[homeTeam] ?? null) : null
  const awayAbbr = awayTeam ? (TEAM_ABBR[awayTeam] ?? null) : null
  const tonight = resolvePlayerTeam(playerName, latestMatchup, homeAbbr, awayAbbr, espnRosters)
  const playerTeamAbbr = tonight.playerTeamAbbr ?? ''
  const tonightOpponentAbbr: string | null = tonight.opponentAbbr
  const isHomeTonight: boolean | null = tonight.isHome

  const opponentDisplay = tonightOpponentAbbr ?? (awayTeam || homeTeam)
  const team     = playerTeamAbbr || (firstProp?.team !== 'TBD' ? (firstProp?.team ?? '') : '')
  const opponent = opponentDisplay && opponentDisplay !== 'TBD' ? opponentDisplay : ''

  // ── 6. Map all game logs ──────────────────────────────────────────────────────
  const gameLogs: GameLog[] = (logRows ?? []).map((g) => ({
    date:     String(g.game_date ?? ''),
    matchup:  String(g.matchup ?? ''),
    isHome:   Boolean(g.is_home),
    points:   Number(g.points   ?? 0),
    rebounds: Number(g.rebounds ?? 0),
    assists:  Number(g.assists  ?? 0),
    steals:   Number(g.steals   ?? 0),
    blocks:   Number(g.blocks   ?? 0),
    fg3m:     Number(g.fg3m     ?? 0),
    pra:      Number(g.pra      ?? 0),
    minutes:  Number(g.minutes  ?? 0),
    win:      Boolean(g.win),
  }))

  // ── 7. Compute splits ─────────────────────────────────────────────────────────
  const homeGames = gameLogs.filter((g) => g.isHome)
  const awayGames = gameLogs.filter((g) => !g.isHome)
  const homeAvgs  = computeAvgs(homeGames)
  const awayAvgs  = computeAvgs(awayGames)
  const showHomeAway = (homeAvgs?.n ?? 0) >= 5 && (awayAvgs?.n ?? 0) >= 5

  // vs. tonight's opponent (needs ≥ 2 games for any signal)
  const vsOpponentGames = tonightOpponentAbbr
    ? gameLogs.filter((g) => extractOpponent(g.matchup) === tonightOpponentAbbr)
    : []
  const vsOpponentAvgs = computeAvgs(vsOpponentGames)

  // L20 averages (just from the most recent 20 games)
  const l20logs = gameLogs.slice(0, 20)
  const l20Avgs = computeAvgs(l20logs)

  // Logs shown in the table (last 20)
  const tableGames = gameLogs.slice(0, 20)

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-8">

      <Link href="/props" className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors w-fit rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
        </svg>
        Back to props
      </Link>

      <PageHero
        eyebrow={[team, opponent ? `vs ${opponent}${isHomeTonight !== null ? (isHomeTonight ? ' (home)' : ' (away)') : ''}` : null].filter(Boolean).join(' · ') || 'Player'}
        title={
          <span className="flex items-center gap-3 flex-wrap">
            {playerName}
            {playerLineupInfo && <span className="text-base"><LineupBadge info={playerLineupInfo} /></span>}
          </span>
        }
        description={commence ? <span className="text-[#C9C3FF]">{formatGameTime(commence)}</span> : undefined}
      >
        <div className="grid grid-cols-3 gap-2 sm:gap-3 max-w-xl">
          <StatTile value={playerProps.length} label="Props today" hint={<span className="hidden sm:inline">Scored lines</span>} tone="primary" />
          <StatTile value={playerProps.filter((p) => p.confidence_label === 'LOCK' || p.confidence_label === 'PLAY').length} label="Picks today" hint={<span className="hidden sm:inline">LOCK or PLAY</span>} tone="lock" />
          <StatTile value={seasonStats?.games_played != null ? Number(seasonStats.games_played) : null} label="Games played" hint={<span className="hidden sm:inline">{seasonLabel} season</span>} tone="neutral" />
        </div>
      </PageHero>

      {/* ── Season averages ── */}
      {seasonStats ? (
        <StatGrid
          label={`${seasonLabel} Season`}
          subLabel={`${seasonStats.games_played} games played`}
          stats={[
            ['PTS',  seasonStats.avg_points],
            ['REB',  seasonStats.avg_rebounds],
            ['AST',  seasonStats.avg_assists],
            ['STL',  seasonStats.avg_steals],
            ['BLK',  seasonStats.avg_blocks],
            ['3PM',  seasonStats.avg_fg3m],
            ['PRA',  seasonStats.avg_pra],
          ]}
        />
      ) : (
        <div className="rounded-2xl border border-dashed border-[var(--border-default)] p-4 text-center text-white/45 text-sm">
          Season averages aren&apos;t available for {playerName} yet.
        </div>
      )}

      {/* ── Home / Away splits ── */}
      {showHomeAway && homeAvgs && awayAvgs && (
        <HomeAwaySplits home={homeAvgs} away={awayAvgs} />
      )}

      {/* ── vs. Tonight's Opponent ── */}
      {vsOpponentAvgs && vsOpponentAvgs.n >= 2 && tonightOpponentAbbr && (
        <div>
          <p className="text-lg font-bold text-white mb-3">
            vs. {tonightOpponentAbbr} this season
            <span className="text-xs font-normal ml-2 text-white/45">
              ({vsOpponentAvgs.n} game{vsOpponentAvgs.n !== 1 ? 's' : ''})
            </span>
          </p>
          <StatGrid
            label=""
            stats={[
              ['PTS',  vsOpponentAvgs.pts],
              ['REB',  vsOpponentAvgs.reb],
              ['AST',  vsOpponentAvgs.ast],
              ['STL',  vsOpponentAvgs.stl],
              ['BLK',  vsOpponentAvgs.blk],
              ['3PM',  vsOpponentAvgs.fg3m],
              ['PRA',  vsOpponentAvgs.pra],
            ]}
            highlight
          />
        </div>
      )}

      {/* ── Last 20 averages ── */}
      {l20Avgs && l20Avgs.n >= 3 && (
        <StatGrid
          label={`Last ${l20Avgs.n} Games`}
          subLabel="recent form"
          stats={[
            ['PTS',  l20Avgs.pts],
            ['REB',  l20Avgs.reb],
            ['AST',  l20Avgs.ast],
            ['STL',  l20Avgs.stl],
            ['BLK',  l20Avgs.blk],
            ['3PM',  l20Avgs.fg3m],
            ['PRA',  l20Avgs.pra],
          ]}
        />
      )}

      {/* ── Today's props ── */}
      <div className="flex flex-col gap-4">
        <h2 className="text-lg font-bold text-white">Today&apos;s props</h2>

        {playerProps.length > 0 ? playerProps.map((prop, i) => {
          const chartData = gameLogs.slice(0, 20).map((g) => ({
            date:  formatDate(g.date),
            value: getStatValue(g, prop.stat_type),
          }))
          const sparkValues = gameLogs.filter((g) => g.minutes >= 5).slice(0, 10)
            .map((g) => getStatValue(g, prop.stat_type))
          const { hits, total } = hitRate(gameLogs, prop.stat_type, prop.line, prop.direction)
          const hitPct = total > 0 ? Math.round((hits / total) * 100) : null

          return (
            <div
              key={prop.id ?? i}
              className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4 sm:p-5 flex flex-col gap-4"
            >
              {/* Prop title row */}
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-3 flex-wrap">
                  <span className="text-lg font-bold text-white">
                    {STAT_LABELS[prop.stat_type]}
                  </span>
                  <span className={[
                    'text-sm font-semibold px-3 py-0.5 rounded-full inline-flex items-center',
                    prop.direction === 'over'
                      ? 'bg-blue-500/15 text-blue-400'
                      : 'bg-orange-500/15 text-orange-400',
                  ].join(' ')}>
                    {prop.direction === 'over' ? 'Over' : 'Under'} <span className="font-mono ml-1">{prop.line}</span>
                    <LineMovement opening={prop.opening_line} current={prop.line} />
                  </span>
                  <SharpMoneyBadge opening={prop.opening_line} current={prop.line} direction={prop.direction} />
                  {hitPct !== null && total >= 5 && (
                    <span className={[
                      'text-xs font-semibold px-2.5 py-0.5 rounded-full',
                      hitPct >= 70 ? 'bg-[var(--color-lock)]/15 text-[var(--color-lock)]'
                      : hitPct >= 50 ? 'bg-[var(--color-play)]/15 text-[var(--color-play)]'
                      : 'bg-[var(--color-fade)]/15 text-[var(--color-fade)]',
                    ].join(' ')}>
                      {hits}/{total} L{total}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <PropSparkline values={sparkValues} line={prop.line} direction={prop.direction} />
                  {prop.confidence_label && prop.confidence_score != null && (
                    <ConfidenceBadge label={prop.confidence_label} score={prop.confidence_score} statType={prop.stat_type} />
                  )}
                </div>
              </div>

              <PropReasonChips reason={prop.confidence_reason} />

              <HitMissRow
                logs={gameLogs}
                statType={prop.stat_type}
                line={prop.line}
                direction={prop.direction}
              />

              {chartData.length > 0 ? (
                <StatChart
                  games={chartData}
                  line={prop.line}
                  statLabel={STAT_LABELS[prop.stat_type]}
                  direction={prop.direction}
                />
              ) : (
                <div className="h-24 flex items-center justify-center text-white/25 text-sm rounded-xl bg-white/[0.02] border border-white/[0.05]">
                  No recent game data
                </div>
              )}
            </div>
          )
        }) : (
          <div className="py-12 text-center rounded-2xl border border-dashed border-[var(--border-default)]">
            <p className="text-white/40 text-sm">No upcoming props found for {playerName}.</p>
            <p className="text-white/25 text-xs mt-1">
              Props are populated when today&apos;s games are seeded.
            </p>
          </div>
        )}
      </div>

      {/* ── Pick History (past Prizm graded picks) ── */}
      {gradeRows && gradeRows.length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-bold text-white">Pick history</h2>
          <p className="text-xs text-white/45 -mt-1">Prizm&apos;s past confidence picks for {playerName} — graded after games</p>
          <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/60">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.07] bg-white/[0.02] text-[var(--text-tertiary)] text-[11px] uppercase tracking-wider">
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Pick</th>
                  <th className="px-4 py-3 text-left">Label</th>
                  <th className="px-4 py-3 text-right">Actual</th>
                  <th className="px-4 py-3 text-center">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {gradeRows.map((g, i) => {
                  const labelColors: Record<string, string> = {
                    LOCK: 'text-[var(--color-lock)]',
                    PLAY: 'text-[var(--color-play)]',
                    LEAN: 'text-[var(--color-lean)]',
                    FADE: 'text-[var(--color-fade)]',
                  }
                  const hit = g.hit as boolean | null
                  return (
                    <tr key={i} className="hover:bg-white/[0.03] transition-colors">
                      <td className="px-4 py-2.5 text-white/55 whitespace-nowrap font-medium">
                        {formatDate(String(g.game_date ?? ''))}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full inline-block ${(g.direction as string) === 'over' ? 'bg-blue-500/15 text-blue-400' : 'bg-orange-500/15 text-orange-400'}`}>
                          {(g.direction as string) === 'over' ? 'O' : 'U'}{g.line} {STAT_LABELS[g.stat_type as StatType] ?? String(g.stat_type)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className={`text-xs font-black ${labelColors[String(g.confidence_label ?? '')] ?? 'text-white/40'}`}>
                          {g.confidence_label}
                        </span>
                        {g.confidence_score != null && (
                          <span className="text-[10px] text-white/40 ml-1">({calibratedPct(g.confidence_score, g.stat_type, g.confidence_label, g.game_date) ?? g.confidence_score})</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-white/60">
                        {g.actual_value != null ? g.actual_value : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`text-xs font-black ${hit === true ? 'text-[var(--color-lock)]' : hit === false ? 'text-[var(--color-fade)]' : 'text-white/25'}`}>
                          {hit === true ? '✓ HIT' : hit === false ? '✗ MISS' : 'VOID'}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── Recent game log table ── */}
      {tableGames.length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="text-lg font-bold text-white">Recent game log</h2>
          <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/60">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.07] bg-white/[0.02] text-[var(--text-tertiary)] text-[11px] uppercase tracking-wider">
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Matchup</th>
                  <th className="px-4 py-3 text-right">PTS</th>
                  <th className="px-4 py-3 text-right">REB</th>
                  <th className="px-4 py-3 text-right">AST</th>
                  <th className="px-4 py-3 text-right">STL</th>
                  <th className="px-4 py-3 text-right">BLK</th>
                  <th className="px-4 py-3 text-right">3PM</th>
                  <th className="px-4 py-3 text-right">MIN</th>
                  <th className="px-4 py-3 text-right">W/L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {tableGames.map((g, i) => (
                  <tr key={i} className="hover:bg-white/[0.03] transition-colors">
                    <td className="px-4 py-2.5 text-white/55 whitespace-nowrap font-medium">
                      {formatDate(g.date)}
                    </td>
                    <td className="px-4 py-2.5 text-white/40 text-xs whitespace-nowrap">
                      {g.matchup}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-white">
                      {g.points}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/75">{g.rebounds}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/75">{g.assists}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/55">{g.steals}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/55">{g.blocks}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/55">{g.fg3m}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-white/35">{g.minutes}</td>
                    <td className={[
                      'px-4 py-2.5 text-right text-xs font-bold',
                      g.win ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]',
                    ].join(' ')}>
                      {g.win ? 'W' : 'L'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
