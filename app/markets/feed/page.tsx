import { getLockBoard, type LockCardData } from '@/lib/kalshi/locks-data'
import { EmptyNote, MarketsHeader, PriceStamp, team, tipTime } from '@/components/ModelPicks'
import { AutoRefresh } from '@/components/AutoRefresh'
import { LockCard } from '@/components/kalshi/LockCard'
import { Reveal } from '@/components/motion/Reveal'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Safest Kalshi contracts' }

export default async function MarketsFeed() {
  const board = await getLockBoard()
  const all = [...board.cards, ...board.alsoQualify]
  const games = new Map<string, LockCardData[]>()
  for (const c of all) {
    const key = `${team(c.away)} @ ${team(c.home)}`
    games.set(key, [...(games.get(key) ?? []), c])
  }
  const sorted = [...games].sort(([, a], [, b]) => (a[0].tip ?? '').localeCompare(b[0].tip ?? ''))

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:px-6">
      <AutoRefresh />
      <MarketsHeader
        title="Safest contracts"
        description="Every contract that passes the LOCK rule, game by game. Only the steadiest few become LOCKs and count in the record; the rest are here if you want more to choose from."
      >
        <PriceStamp at={board.fetchedAt} live={board.live} />
      </MarketsHeader>
      {sorted.length === 0 ? (
        <EmptyNote title={!board.live ? 'Kalshi isn’t answering right now' : board.historyOk ? 'Nothing qualifies right now' : 'Player history isn’t loading right now'}>
          {!board.live ? 'This page tries again by itself every minute.' : board.historyOk ? 'Contracts show up here once Kalshi lists the next games and prices settle.' : 'This list needs it. Live prices on the Props tab still work.'}
        </EmptyNote>
      ) : sorted.map(([game, cards]) => (
        <section key={game} className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-lg font-bold text-white">{game}</h2>
            {cards[0].tip && <span className="text-xs text-white/55">{tipTime(cards[0].tip)}</span>}
          </div>
          <Reveal className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((c) => <LockCard key={c.ticker} card={c} />)}
          </Reveal>
        </section>
      ))}
    </div>
  )
}
