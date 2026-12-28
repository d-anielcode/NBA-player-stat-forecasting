import type { ConfidenceLabel } from '@/types'
import { calibratedPct } from '@/lib/calibration'

const TIER_COLOR: Record<ConfidenceLabel, string> = {
  LOCK: 'var(--color-lock)',
  PLAY: 'var(--color-play)',
  LEAN: 'var(--color-lean)',
  FADE: 'var(--color-fade)',
}

// Hit rates live roughly in 45-85%. Map that band onto the bar so
// the difference between a 56% PLAY and a 78% LOCK is actually visible.
const LO = 45
const HI = 85

/** Horizontal meter of the calibrated hit rate, with the number and tier as text (never color alone). */
export function ConfidenceMeter({
  label,
  score,
  statType,
}: {
  label: ConfidenceLabel
  score: number
  statType?: string
}) {
  const pct = calibratedPct(score, statType, label) ?? Math.round(score)
  const fill = Math.min(1, Math.max(0.04, (pct - LO) / (HI - LO)))
  const color = TIER_COLOR[label]

  return (
    <div className="flex items-center gap-3" title={label === 'LOCK' ? `The model gives this pick a ${pct}% chance.` : `Props with this score have hit about ${pct}% of the time.`}>
      <div
        className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/[0.06]"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-label={`${label}, ${pct}% expected hit rate`}
      >
        <div
          className="meter-fill absolute inset-y-0 left-0 w-full origin-left rounded-full"
          style={{ transform: `scaleX(${fill})`, background: `linear-gradient(90deg, color-mix(in srgb, ${color} 35%, transparent), ${color})` }}
        />
      </div>
      <span className="w-10 text-right font-mono text-sm font-semibold tabular-nums" style={{ color }}>
        {pct}%
      </span>
    </div>
  )
}
