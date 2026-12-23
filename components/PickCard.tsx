import Link from 'next/link'
import { ConfidenceMeter } from './ConfidenceMeter'
import SpotlightCard from './reactbits/SpotlightCard'
import { LineupBadge } from './LineupBadge'
import type { LineupBadgeInfo } from '@/lib/lineups'
import type { ConfidenceLabel } from '@/types'

export interface PropSummary {
  player_name: string
  stat_type: string
  line: number
  direction: 'over' | 'under'
  odds: number | null
  confidence_score: number | null
  confidence_label: string | null
  game_id: string
}

const STAT_LABELS: Record<string, string> = {
  points: 'PTS', rebounds: 'REB', assists: 'AST', steals: 'STL', blocks: 'BLK', three_pointers: '3PM', pra: 'PRA',
}

/** One pick; tapping it opens the player. `note` is extra context, e.g. the matchup. */
export function PickCard({ prop, lineup, note }: { prop: PropSummary; lineup?: LineupBadgeInfo | null; note?: string }) {
  const label = prop.confidence_label as ConfidenceLabel | null
  const isLock = label === 'LOCK'
  return (
    <Link
      href={`/player/${encodeURIComponent(prop.player_name)}`}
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
              {lineup && <LineupBadge info={lineup} />}
            </div>
            <div className="mt-0.5 text-sm text-[var(--text-secondary)]">
              <span className={prop.direction === 'over' ? 'text-[var(--color-lock)]' : 'text-[#8AB4FF]'}>
                {prop.direction === 'over' ? 'Over' : 'Under'}
              </span>{' '}
              <span className="font-mono text-foreground">{prop.line}</span>{' '}
              {STAT_LABELS[prop.stat_type] ?? prop.stat_type}
              {prop.odds != null && <span className="font-mono text-[var(--text-tertiary)]"> {prop.odds > 0 ? '+' : ''}{prop.odds}</span>}
              {note && <span className="text-[var(--text-tertiary)]"> · {note}</span>}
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
}
