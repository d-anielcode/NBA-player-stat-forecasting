'use client'

import { useState } from 'react'
import Link from 'next/link'
import { ConfidenceMeter } from './ConfidenceMeter'
import SpotlightCard from './reactbits/SpotlightCard'
import ShinyText from './reactbits/ShinyText'
import { VantaFog } from './motion/VantaFog'
import { Reveal } from './motion/Reveal'
import { CountUp } from './motion/CountUp'
import { LineupBadge } from './LineupBadge'
import { lineupBadgeFor } from '@/lib/lineups'
import type { ConfidenceLabel } from '@/types'
import { applyCalibration } from '@/lib/calibration'

interface GameInfo {
  game_id: string
  home_team: string | null
  away_team: string | null
  commence_time: string | null
  prop_count: number
}

interface PropSummary {
  player_name: string
  stat_type: string
  line: number
  direction: 'over' | 'under'
  confidence_score: number | null
  confidence_label: string | null
  game_id: string
  team?: string | null
}

const STAT_LABELS: Record<string, string> = {
  points: 'PTS', rebounds: 'REB', assists: 'AST', steals: 'STL',
  blocks: 'BLK', three_pointers: '3PM', pra: 'PRA',
}

function teamAbbr(name: string | null): string {
  if (!name) return '???'
  const ABBR: Record<string, string> = {
    'Atlanta Hawks': 'ATL', 'Boston Celtics': 'BOS', 'Brooklyn Nets': 'BKN',
    'Charlotte Hornets': 'CHA', 'Chicago Bulls': 'CHI', 'Cleveland Cavaliers': 'CLE',
    'Dallas Mavericks': 'DAL', 'Denver Nuggets': 'DEN', 'Detroit Pistons': 'DET',
    'Golden State Warriors': 'GSW', 'Houston Rockets': 'HOU', 'Indiana Pacers': 'IND',
    'Los Angeles Clippers': 'LAC', 'Los Angeles Lakers': 'LAL', 'Memphis Grizzlies': 'MEM',
    'Miami Heat': 'MIA', 'Milwaukee Bucks': 'MIL', 'Minnesota Timberwolves': 'MIN',
    'New Orleans Pelicans': 'NOP', 'New York Knicks': 'NYK', 'Oklahoma City Thunder': 'OKC',
    'Orlando Magic': 'ORL', 'Philadelphia 76ers': 'PHI', 'Phoenix Suns': 'PHX',
    'Portland Trail Blazers': 'POR', 'Sacramento Kings': 'SAC', 'San Antonio Spurs': 'SAS',
    'Toronto Raptors': 'TOR', 'Utah Jazz': 'UTA', 'Washington Wizards': 'WAS',
    'LA Clippers': 'LAC', 'LA Lakers': 'LAL',
  }
  return ABBR[name] ?? name.slice(0, 3).toUpperCase()
}

function formatTime(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York',
  }) + ' ET'
}

export function HomeContent({
  games,
  allProps,
  stale,
  gameDay,
  lineupMap,
}: {
  games: GameInfo[]
  allProps: PropSummary[]
  stale: boolean
  gameDay: string
  lineupMap?: Map<string, import('@/lib/lineups').LineupBadgeInfo>
}) {
  const [selectedGameId, setSelectedGameId] = useState<string | null>(games[0]?.game_id ?? null)

  const lock = allProps.filter((p) => p.confidence_label === 'LOCK').length
  const play = allProps.filter((p) => p.confidence_label === 'PLAY').length
  const fade = allProps.filter((p) => p.confidence_label === 'FADE').length

  const selectedGame = games.find((g) => g.game_id === selectedGameId)
  const gameProps = allProps
    .filter((p) => p.game_id === selectedGameId && p.confidence_label !== 'FADE')
    // Tier first, then the calibrated number the badge shows (raw scores aren't comparable across stats).
    .sort((a, b) =>
      Number(b.confidence_label === 'LOCK') - Number(a.confidence_label === 'LOCK') ||
      applyCalibration(b.confidence_score ?? 0, b.stat_type) - applyCalibration(a.confidence_score ?? 0, a.stat_type))

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-8">
      {/* Stale warning */}
      {stale && (
        <div role="status" className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--color-play)]/10 border border-[var(--color-play)]/20 text-[var(--color-play)] text-xs">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-[var(--color-play)] animate-pulse shrink-0" />
          Showing last cached slate. Today&apos;s lines aren&apos;t out yet; they update automatically by 8 AM ET.
        </div>
      )}

      {/* Hero: slate title + pick counts over the Vanta fog */}
      <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.07] bg-[radial-gradient(120%_120%_at_0%_0%,rgba(108,92,231,0.22),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(0,214,143,0.10),transparent_60%)]">
        <VantaFog />
        <div className="absolute inset-0 -z-[5] bg-gradient-to-b from-[#0F1117]/30 via-[#0F1117]/50 to-[#0F1117]/85" aria-hidden="true" />
        <div className="px-5 sm:px-8 pt-8 pb-6 sm:pt-12 sm:pb-8 flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/50">NBA player props</span>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">{gameDay} Slate</h1>
            <p className="text-sm text-white/60">
              {games.length} {games.length === 1 ? 'game' : 'games'} · {allProps.length} props scored
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 max-w-md">
            <div className="rounded-2xl border border-[var(--color-lock)]/25 bg-[#0F1117]/60 backdrop-blur-sm px-4 py-3">
              <CountUp value={lock} className="block text-3xl sm:text-4xl font-bold font-mono text-[var(--color-lock)]" />
              <div className="mt-1 text-xs font-semibold text-white/80">
                <ShinyText color="#00D68F" shineColor="#E6FFF5" speed={3} delay={2}>LOCK</ShinyText>
                <span className="hidden sm:inline font-normal text-white/50"> · strongest picks</span>
              </div>
            </div>
            <div className="rounded-2xl border border-[var(--color-play)]/25 bg-[#0F1117]/60 backdrop-blur-sm px-4 py-3">
              <CountUp value={play} className="block text-3xl sm:text-4xl font-bold font-mono text-[var(--color-play)]" />
              <div className="mt-1 text-xs font-semibold text-white/80">PLAY <span className="hidden sm:inline font-normal text-white/50">· picks</span></div>
            </div>
          </div>

          <p className="text-xs text-white/50">
            {fade} other props scored but not picked (FADE).{' '}
            <Link href="/props" className="text-white/75 underline-offset-4 hover:underline hover:text-white">See all props</Link>
          </p>
        </div>
      </section>

      {/* Game strip */}
      {games.length > 0 && (
        <div role="tablist" aria-label="Games" className="flex gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:-mx-6 sm:px-6 scrollbar-none [mask-image:linear-gradient(to_right,black_85%,transparent)] lg:[mask-image:none]">
          {games.map((game) => {
            const isActive = game.game_id === selectedGameId
            return (
              <button
                key={game.game_id}
                role="tab"
                aria-selected={isActive}
                onClick={() => setSelectedGameId(game.game_id)}
                className={[
                  'flex-shrink-0 rounded-xl px-4 py-2.5 text-left transition-[background-color,border-color,box-shadow] duration-200 cursor-pointer min-w-[136px] border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
                  isActive
                    ? 'bg-primary/15 border-primary/60 shadow-[0_0_0_1px_rgba(108,92,231,0.35),0_8px_24px_-12px_rgba(108,92,231,0.6)]'
                    : 'bg-[var(--bg-surface)] border-[var(--border-default)] hover:border-primary/40 hover:bg-[var(--bg-surface-2)]',
                ].join(' ')}
              >
                <div className="text-sm font-bold text-foreground">{teamAbbr(game.away_team)} <span className="text-[var(--text-tertiary)] font-medium">@</span> {teamAbbr(game.home_team)}</div>
                <div className="text-[11px] mt-0.5 text-[var(--text-secondary)]">
                  {formatTime(game.commence_time)} · {game.prop_count} props
                </div>
              </button>
            )
          })}
        </div>
      )}

      {/* Picks for selected game */}
      {selectedGame && gameProps.length > 0 && (
        <section aria-labelledby="game-picks-heading">
          <h2 id="game-picks-heading" className="text-xs text-[var(--text-secondary)] uppercase tracking-wider font-semibold mb-3">
            {teamAbbr(selectedGame.away_team)} @ {teamAbbr(selectedGame.home_team)} · Top picks
          </h2>
          <Reveal deps={[selectedGameId]} className="grid gap-3 sm:grid-cols-2">
            {gameProps.map((prop) => {
              const label = prop.confidence_label as ConfidenceLabel | null
              const isLock = label === 'LOCK'
              return (
                <Link
                  key={`${prop.player_name}-${prop.stat_type}-${prop.line}-${prop.direction}`}
                  href={`/props?search=${encodeURIComponent(prop.player_name)}`}
                  data-reveal
                  className="group block rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
                  <SpotlightCard
                    className="!p-4 !rounded-2xl h-full transition-transform duration-200 group-hover:-translate-y-0.5"
                    style={{ ['--spotlight-card-surface' as string]: 'var(--bg-surface)' }}
                    spotlightColor={isLock ? 'rgba(0, 214, 143, 0.9)' : 'rgba(255, 184, 0, 0.85)'}
                    intensity={0.12}
                    spotlightSize={220}
                    flare={false}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-semibold text-base text-foreground truncate">{prop.player_name}</span>
                          {lineupMap && <LineupBadge info={lineupBadgeFor(lineupMap, prop.player_name)} />}
                        </div>
                        <div className="mt-0.5 text-sm text-[var(--text-secondary)]">
                          <span className={prop.direction === 'over' ? 'text-[var(--color-lock)]' : 'text-[#8AB4FF]'}>
                            {prop.direction === 'over' ? 'Over' : 'Under'}
                          </span>{' '}
                          <span className="font-mono text-foreground">{prop.line}</span>{' '}
                          {STAT_LABELS[prop.stat_type] ?? prop.stat_type}
                        </div>
                      </div>
                      {label && (
                        <span
                          className={[
                            'shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide',
                            isLock
                              ? 'border-[var(--color-lock)]/30 bg-[var(--color-lock)]/10 text-[var(--color-lock)]'
                              : 'border-[var(--color-play)]/30 bg-[var(--color-play)]/10 text-[var(--color-play)]',
                          ].join(' ')}
                        >
                          {label}
                        </span>
                      )}
                    </div>
                    {label && prop.confidence_score != null && (
                      <div className="mt-4">
                        <ConfidenceMeter label={label} score={prop.confidence_score} statType={prop.stat_type} />
                      </div>
                    )}
                  </SpotlightCard>
                </Link>
              )
            })}
          </Reveal>
        </section>
      )}

      {selectedGame && gameProps.length === 0 && (
        <div className="py-12 text-center text-[var(--text-tertiary)] text-sm rounded-2xl border border-dashed border-[var(--border-default)]">
          No picks for this game yet. Every prop here scored FADE, or lines are still loading.
        </div>
      )}

      {games.length === 0 && (
        <div className="py-16 text-center text-[var(--text-tertiary)] rounded-2xl border border-dashed border-[var(--border-default)]">
          No upcoming games found. Props refresh automatically by 8 AM ET.
        </div>
      )}
    </div>
  )
}
