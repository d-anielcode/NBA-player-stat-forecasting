import Link from 'next/link'
import { STAT_LABEL, type MarketStat } from '@/lib/kalshi/ladder'
import { getLockRows, getRetiredRows, getWinnerRows } from '@/lib/kalshi/locks-data'
import { summarizeBy, summarizeRecord, type RecordSummary } from '@/lib/kalshi/model-picks'
import { EmptyNote, MarketsHeader, signedPct } from '@/components/ModelPicks'
import { StatTile } from '@/components/layout/StatTile'
import { KalshiLockRecord } from '@/components/kalshi/LockRecord'
import { RecentLocks } from '@/components/kalshi/RecentLocks'
import { WinnerRecord } from '@/components/kalshi/Winners'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Kalshi record' }

const pct1 = (x: number | null) => (x == null ? '—' : `${(x * 100).toFixed(1)}%`)

function ByGroup({ title, groups }: { title: string; groups: { key: string; label: string; record: RecordSummary }[] }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-bold text-white">{title}</h2>
      <ul className="divide-y divide-white/[0.05] rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70">
        {groups.map(({ key, label, record: r }) => (
          <li key={key} className="flex items-center gap-4 px-4 py-3 text-sm tabular-nums">
            <span className="min-w-0 flex-1 truncate font-semibold text-white">{label}</span>
            <span className="text-white/55">{r.wins}-{r.n - r.wins}</span>
            <span className="w-14 text-right font-mono text-white/80">{pct1(r.winRate)}</span>
            <span className="w-16 text-right font-mono text-white/55">{r.roi == null ? '—' : signedPct(r.roi)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default async function MarketsPerformance() {
  const [{ value: rows, ok }, { value: old }, winners] = await Promise.all([getLockRows(), getRetiredRows(), getWinnerRows()])
  const r = summarizeRecord(rows)
  const open = rows.filter((x) => x.result == null).length
  const retired = summarizeRecord(old)
  const byStat = summarizeBy(rows.filter((x) => x.won != null), (x) => x.stat)
    .map((g) => ({ ...g, label: STAT_LABEL[g.key as MarketStat] ?? g.key }))

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:px-6">
      <MarketsHeader
        title="Kalshi record"
        description="Every LOCK, at the price it was saved before tip plus Kalshi’s fee, graded from Kalshi’s own results. Nothing is removed or changed afterwards."
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile display={r.n ? `${r.wins}-${r.n - r.wins}` : <span className="text-white/30">—</span>} label="Record" tone="neutral" />
          <StatTile value={r.winRate == null ? null : r.winRate * 100} decimals={1} suffix="%" label="Hit rate" tone="neutral" />
          <StatTile value={r.n ? (r.staked / r.n) * 100 : null} decimals={1} suffix="%" label="Break-even rate" hint="Needed at those prices" tone="neutral" />
          <StatTile value={r.roi == null ? null : r.roi * 100} decimals={1} suffix="%" label="Return" hint={r.n > 0 && r.n < 50 ? 'Too few to judge' : undefined} tone={r.n < 50 || r.roi == null ? 'neutral' : r.roi >= 0 ? 'lock' : 'fade'} />
        </div>
        {open > 0 && <p className="text-xs text-white/60">{open} LOCK{open === 1 ? '' : 's'} waiting on results.</p>}
      </MarketsHeader>

      {!ok && <EmptyNote title="The record isn’t loading right now">It’s safe, just out of reach for the moment. Try again in a few minutes.</EmptyNote>}
      {ok && rows.length === 0 && <EmptyNote title="No LOCKs yet">The first ones are saved before the next games tip.</EmptyNote>}
      <RecentLocks rows={rows} title="Every LOCK" />
      {byStat.length > 0 && <ByGroup title="By stat" groups={byStat} />}
      <KalshiLockRecord rows={rows} ok={ok} />

      <section aria-labelledby="team-winners" className="flex flex-col gap-3">
        <h2 id="team-winners" className="scroll-mt-20 text-lg font-bold text-white">Heavy favourites to win</h2>
        <WinnerRecord rows={winners.value} ok={winners.ok} />
        <RecentLocks rows={winners.value} title="Every team saved" />
      </section>

      {retired.n > 0 && (
        <details className="group rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/40">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-white/80 [&::-webkit-details-marker]:hidden">
            <span>The model this replaced: {retired.wins}-{retired.n - retired.wins}, {signedPct(retired.roi ?? 0)} return</span>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className="h-4 w-4 shrink-0 text-white/50 transition-transform group-open:rotate-180"><path strokeLinecap="round" strokeLinejoin="round" d="m6 9 6 6 6-6" /></svg>
          </summary>
          <p className="border-t border-white/[0.07] px-4 py-3 text-sm leading-relaxed text-white/60">
            Until late December, Kalshi picks looked for contracts our sportsbook model thought were underpriced. They hit {pct1(retired.winRate)} against
            the {pct1(retired.staked / retired.n)} their prices needed. Kalshi’s prices turned out to be the better guide, so LOCKs now start from them.
          </p>
        </details>
      )}
      <p className="text-sm text-white/55">
        Is Kalshi priced right in general? <Link href="/markets/edge" className="font-semibold text-[#A29BFE] hover:text-white">See the study</Link>
      </p>
    </div>
  )
}
