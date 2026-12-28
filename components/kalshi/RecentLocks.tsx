import Link from 'next/link'
import { cents, dayLabel } from '@/components/ModelPicks'
import { rungLabel } from '@/lib/kalshi/model-picks'
import type { PickRow, WinnerRow } from '@/lib/kalshi/locks-data'
import { WINNER_KIND } from '@/lib/kalshi/winners'

const RESULT = {
  won: { label: 'Hit', tone: 'text-[var(--color-lock)]' },
  lost: { label: 'Missed', tone: 'text-[var(--color-fade)]' },
  void: { label: 'Sat out', tone: 'text-white/50' },
  open: { label: 'Open', tone: 'text-white/60' },
}
const outcome = (r: PickRow | WinnerRow) => RESULT[r.result == null ? 'open' : r.result === 'void' ? 'void' : r.won ? 'won' : 'lost']

/** Saved picks grouped by day, newest first. */
export function RecentLocks({ rows, limit, title = 'Recent LOCKs' }: { rows: (PickRow | WinnerRow)[]; limit?: number; title?: string }) {
  const shown = limit ? rows.slice(0, limit) : rows
  if (shown.length === 0) return null
  const days = [...new Set(shown.map((r) => r.game_date))]
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-bold text-white">{title}</h2>
        {limit && rows.length > limit && <Link href="/markets/performance" className="text-sm font-semibold text-[#A29BFE] hover:text-white">Full record</Link>}
      </div>
      <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70">
        {days.map((day) => {
          const list = shown.filter((r) => r.game_date === day)
          const graded = rows.filter((r) => r.game_date === day && r.won != null)
          return (
            <div key={day} className="border-b border-white/[0.07] last:border-b-0">
              <p className="flex justify-between bg-white/[0.03] px-4 py-2 text-xs font-semibold text-white/60">
                <span>{dayLabel(day)}</span>
                {graded.length > 0 && <span className="tabular-nums">{graded.filter((r) => r.won).length} of {graded.length} hit</span>}
              </p>
              <ul className="divide-y divide-white/[0.05]">
                {list.map((r) => {
                  const o = outcome(r)
                  return (
                    <li key={r.id} className="flex items-center gap-3 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        {r.stat === WINNER_KIND
                          ? <p className="truncate font-semibold text-white">{r.player}</p>
                          : <Link href={`/player/${encodeURIComponent(r.player)}`} className="block truncate font-semibold text-white hover:underline">{r.player}</Link>}
                        <p className="text-xs text-white/55">{r.side === 'no' && 'No on '}{r.stat === WINNER_KIND ? 'To win' : rungLabel(r.stat, r.strike)}</p>
                      </div>
                      <span className="font-mono text-sm tabular-nums text-white/60">{cents(r.price)}</span>
                      <span className={`w-16 text-right text-sm font-bold ${o.tone}`}>{o.label}</span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>
    </section>
  )
}
