import type { ReactNode } from 'react'
import { CountUp } from '@/components/motion/CountUp'

type Tone = 'lock' | 'play' | 'fade' | 'primary' | 'blue' | 'neutral'

const TONE: Record<Tone, { text: string; border: string }> = {
  lock:    { text: 'text-[var(--color-lock)]', border: 'border-[var(--color-lock)]/25' },
  play:    { text: 'text-[var(--color-play)]', border: 'border-[var(--color-play)]/25' },
  fade:    { text: 'text-[var(--color-fade)]', border: 'border-[var(--color-fade)]/25' },
  primary: { text: 'text-[#A29BFE]',           border: 'border-primary/30' },
  blue:    { text: 'text-[#8AB4FF]',           border: 'border-[#3B82F6]/25' },
  neutral: { text: 'text-white',               border: 'border-white/10' },
}

/** Glassy number tile used inside PageHero (and anywhere a KPI row is needed). */
export function StatTile({
  value,
  label,
  hint,
  tone = 'neutral',
  prefix,
  suffix,
  decimals,
  display,
}: {
  /** Numeric value animates with CountUp. Pass `display` for non-numeric values. */
  value?: number | null
  label: ReactNode
  hint?: ReactNode
  tone?: Tone
  prefix?: string
  suffix?: string
  decimals?: number
  display?: ReactNode
}) {
  const t = TONE[tone]
  return (
    <div className={`rounded-2xl border ${t.border} bg-[#0F1117]/60 backdrop-blur-sm px-4 py-3 min-w-0`}>
      <div className={`text-2xl sm:text-3xl font-bold font-mono leading-tight ${t.text}`}>
        {display ?? (value == null
          ? <span className="text-white/30">—</span>
          : <CountUp value={value} prefix={prefix} suffix={suffix} decimals={decimals} />)}
      </div>
      <div className="mt-1 text-xs font-semibold text-white/80 truncate">{label}</div>
      {hint && <div className="mt-0.5 text-[11px] text-white/45 leading-snug">{hint}</div>}
    </div>
  )
}
