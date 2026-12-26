import type { ReactNode } from 'react'
import { KALSHI_BACKTEST as B, KALSHI_LOCK_START } from '@/lib/kalshi/locks'
import { dayLabel, signedPct } from '@/components/ModelPicks'
import { summarizeRecord, type GradedRow } from '@/lib/kalshi/model-picks'

export const pct1 = (x: number) => `${(x * 100).toFixed(1).replace(/\.0$/, '')}%`

export function Panel({ title, value, tone, children }: { title: string; value: string; tone: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4 sm:p-5">
      <h3 className="text-xs font-semibold text-white/60">{title}</h3>
      <p className={`font-mono text-3xl font-bold ${tone}`}>{value}</p>
      <p className="text-xs leading-relaxed text-white/55">{children}</p>
    </div>
  )
}

/** Live results next to the replay, each with the hit rate the prices require. */
export function KalshiLockRecord({ rows, ok }: { rows: GradedRow[]; ok: boolean }) {
  const r = summarizeRecord(rows)
  const need = r.n ? r.staked / r.n : null
  return (
    <section aria-labelledby="kalshi-record" className="flex flex-col gap-3">
      <h2 id="kalshi-record" className="text-lg font-bold text-white">How LOCKs have done</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <Panel title={`Live since ${dayLabel(KALSHI_LOCK_START)}`} value={r.winRate == null ? '—' : pct1(r.winRate)} tone={(r.roi ?? 0) > 0 ? 'text-[var(--color-lock)]' : 'text-white/85'}>
          {!ok ? 'The record can’t be reached right now. It will be back shortly.'
            : r.n === 0 ? 'New rule. The first results come in after the next games.'
            : <>{r.wins} of {r.n} hit, {pct1(need!)} needed to break even, {signedPct(r.roi ?? 0)} return.{r.n < 50 && ' Too few to judge yet.'}</>}
        </Panel>
        <Panel title="Replay on past games" value={pct1(B.hit_rate)} tone="text-white/85">
          {B.hits} of {B.picks} hit from {dayLabel(B.start)} to {dayLabel(B.end)}, at real Kalshi prices {B.entry_minutes / 60} hours before tip. {pct1(B.break_even)} was
          needed to break even. {B.perfect_days} of {B.days} days had no miss.
        </Panel>
      </div>
      <p className="max-w-3xl text-xs leading-relaxed text-white/50">
        LOCKs are the safest contracts on the board, not free money. They cost 90–97¢, so one miss cancels out about {Math.round(B.break_even / (1 - B.break_even))} wins.
        The replay helped choose the rule, so expect live results to run a little lower.
      </p>
    </section>
  )
}
