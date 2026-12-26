import { getLockBoard } from '@/lib/kalshi/locks-data'
import { getWinnerBoard } from '@/lib/kalshi/winners-data'
import { slateDay } from '@/lib/kalshi/live'
import { RULE } from '@/lib/kalshi/locks'
import { dayLabel, EmptyNote, MarketsHeader, PriceStamp, TextLink, tipTime } from '@/components/ModelPicks'
import { AutoRefresh } from '@/components/AutoRefresh'
import { LockCard } from '@/components/kalshi/LockCard'
import { KalshiLockRecord, pct1 } from '@/components/kalshi/LockRecord'
import { RecentLocks } from '@/components/kalshi/RecentLocks'
import { Winners } from '@/components/kalshi/Winners'
import { StatTile } from '@/components/layout/StatTile'
import { Reveal } from '@/components/motion/Reveal'
import { summarizeRecord } from '@/lib/kalshi/model-picks'

export const dynamic = 'force-dynamic'

export default async function KalshiHome() {
  const [board, winners] = await Promise.all([getLockBoard(), getWinnerBoard()])
  const { date } = board
  const cards = [...board.cards].sort((a, b) => (a.tip ?? '9').localeCompare(b.tip ?? '9'))
  const record = summarizeRecord(board.rows)
  const early = cards.filter((c) => c.status === 'preview').length
  const known = cards.length > 0 || (board.live && board.historyOk)

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:px-6">
      <AutoRefresh />
      <MarketsHeader
        title={`${date === slateDay() ? 'Today’s' : `${dayLabel(date)}’s`} Kalshi picks`}
        description="The safest NBA contracts on Kalshi, with the price to buy at. Safe isn’t guaranteed, so check the record before you bet."
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*:last-child]:hidden sm:[&>*:last-child]:block">
          <StatTile value={known ? cards.length : null} label={early > 0 && early === cards.length ? 'Early looks' : 'LOCKs'} hint={`Up to ${RULE.perDay} a day`} tone="lock" />
          <StatTile
            display={record.n ? `${record.wins}-${record.n - record.wins}` : <span className="text-white/30">—</span>}
            label="LOCK record"
            hint={record.n ? `${pct1(record.winRate!)} hit, ${pct1(record.staked / record.n)} needed to break even` : board.recordOk ? 'First results after the next games' : 'Not loading right now'}
          />
          <StatTile display={board.nextTip ? <span className="text-xl sm:text-2xl">{tipTime(board.nextTip)}</span> : <span className="text-white/30">—</span>} label="Next tip-off" hint="LOCKs are saved before tip" />
        </div>
        <PriceStamp at={board.fetchedAt} live={board.live} />
      </MarketsHeader>

      <section aria-labelledby="locks" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="locks" className="text-lg font-bold text-white">{early > 0 && early === cards.length ? 'On track for LOCK' : 'LOCKs'}</h2>
          <TextLink href="/markets/feed">Everything that qualifies</TextLink>
        </div>
        {early > 0 && (
          <p className="text-sm text-white/55">
            Early looks can still change. They’re saved as LOCKs in the hours before tip.
          </p>
        )}
        {cards.length > 0 ? (
          <Reveal className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => <LockCard key={c.ticker} card={c} />)}
          </Reveal>
        ) : !board.live ? (
          <EmptyNote title="Kalshi isn’t answering right now">LOCKs are picked from live prices. This page tries again by itself every minute.</EmptyNote>
        ) : !board.historyOk ? (
          <EmptyNote title="Player history isn’t loading right now">
            LOCKs need it, so none are shown until it’s back. Live prices on the Props tab still work.
          </EmptyNote>
        ) : board.nextTip ? (
          <EmptyNote title="Nothing is safe enough yet">
            First tip is {tipTime(board.nextTip)}. Prices firm up through the day, and some nights nothing qualifies. That’s the rule working.
          </EmptyNote>
        ) : (
          <EmptyNote title="No games left to pick today">
            Kalshi usually lists the next games the evening before. This page updates by itself.
          </EmptyNote>
        )}
      </section>

      <Winners board={winners} />
      <KalshiLockRecord rows={board.rows} ok={board.recordOk} />
      <RecentLocks rows={board.rows.filter((r) => r.game_date !== date || r.result != null)} limit={5} />

      <section aria-labelledby="how" className="flex flex-col gap-3">
        <h2 id="how" className="text-lg font-bold text-white">What makes a LOCK</h2>
        <ul className="grid gap-3 text-sm text-white/65 sm:grid-cols-3">
          <li className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4"><p className="mb-1 font-semibold text-white">Almost never misses</p>Cleared in all of the last 10 games and at least 95% of the last 20 and last 40.</li>
          <li className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4"><p className="mb-1 font-semibold text-white">The market agrees</p>Priced 90–97¢ with real buyers and sellers. Kalshi’s prices are accurate, so we don’t bet against them.</li>
          <li className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4"><p className="mb-1 font-semibold text-white">Expected to play</p>Nobody listed questionable, doubtful or out. If a player sits anyway, Kalshi settles at a fair price.</li>
        </ul>
      </section>
    </div>
  )
}
