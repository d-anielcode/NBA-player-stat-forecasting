import { LOCK_BACKTEST, LOCK_MODEL_START } from '@/lib/lock-model'
import type { LockRecord as Rec } from '@/lib/lock-record'

const pct = (x: number, dp = 0) => `${(x * 100).toFixed(dp)}%`
const day = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** How today's LOCK model has done live, next to its replay on past games. */
export function LockRecord({ record }: { record: Rec }) {
  const b = LOCK_BACKTEST
  return (
    <section className="flex flex-col gap-3" aria-labelledby="lock-record">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 id="lock-record" className="text-lg font-bold text-white">LOCK model</h2>
        <span className="text-xs text-white/45">New rule since {day(LOCK_MODEL_START)}, up to 5 a day</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-2xl border border-[var(--color-lock)]/25 bg-white/[0.02] p-4 flex flex-col gap-1">
          <span className="text-xs font-semibold text-white/60">Live</span>
          <span className="text-3xl font-black text-[var(--color-lock)]">{record.total > 0 ? pct(record.hits / record.total) : '—'}</span>
          <span className="text-xs text-white/45">
            {record.total === 0 ? 'First results come in after the next games.' : (
              <>
                {record.hits}/{record.total} hit
                {record.breakEven != null && <>, {pct(record.breakEven)} needed to break even</>}
                {record.roi != null && <>, {record.roi >= 0 ? '+' : ''}{pct(record.roi, 1)} return</>}
              </>
            )}
          </span>
        </div>
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] p-4 flex flex-col gap-1">
          <span className="text-xs font-semibold text-white/60">Replay on past games</span>
          <span className="text-3xl font-black text-white/80">{pct(b.hit_rate)}</span>
          <span className="text-xs text-white/45">{b.hits}/{b.picks} hit over {b.days} days, {day(b.start)} to {day(b.end)}. Each month&apos;s model saw only earlier games, but the rule was tuned along the way and prices were estimated, so expect live results to be lower.</span>
        </div>
      </div>
      <p className="text-xs text-white/45 leading-relaxed max-w-3xl">
        LOCKs are now easier lines (like 15+ points instead of 20+), so they hit more often and pay less, usually around -300.
        A high hit rate is not the same as profit: at -300 you need 75% just to break even.
      </p>
    </section>
  )
}
