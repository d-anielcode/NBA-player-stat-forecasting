import Link from 'next/link'
import { hitRate, MARKET_STATS } from '@/lib/kalshi/ladder'
import { getHistory, getMarkets } from '@/lib/kalshi/locks-data'
import { qualify } from '@/lib/kalshi/locks'
import type { LiveMarket } from '@/lib/kalshi/live'
import { MarketLadders, type PlayerBoard } from '@/components/MarketLadders'
import { EmptyNote, MarketsHeader, PriceStamp, team, tipTime } from '@/components/ModelPicks'
import { AutoRefresh } from '@/components/AutoRefresh'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Kalshi player props' }

const gameOf = (m: LiveMarket) => `${m.away}@${m.home}`

export default async function MarketsProps({ searchParams }: { searchParams: Promise<{ game?: string }> }) {
  const [{ game: asked }, { date, markets, fetchedAt, live }] = await Promise.all([searchParams, getMarkets()])
  const { logs, ok } = await getHistory(date)
  const now = new Date().toISOString()

  const games = [...new Map(markets.map((m) => [gameOf(m), m])).values()]
    .sort((a, b) => (a.tip ?? '').localeCompare(b.tip ?? '') || gameOf(a).localeCompare(gameOf(b)))
  const current = games.find((g) => gameOf(g) === asked) ?? games.find((g) => (g.tip ?? '') > now) ?? games[0]

  const byPlayer = new Map<string, LiveMarket[]>()
  for (const m of markets) if (current && gameOf(m) === gameOf(current)) byPlayer.set(m.player, [...(byPlayer.get(m.player) ?? []), m])
  const volume = (ms: LiveMarket[]) => ms.reduce((v, m) => v + m.volume, 0)
  // The most traded players first: that's who people come to look up.
  const players: PlayerBoard[] = [...byPlayer].sort(([a, x], [b, y]) => volume(y) - volume(x) || a.localeCompare(b)).map(([player, ms]) => {
    const l = logs.get(player) ?? []
    return {
      player,
      stats: MARKET_STATS.map((stat) => ({
        stat,
        rungs: ms.filter((m) => m.stat === stat).sort((a, b) => a.strike - b.strike).map((m) => {
          const h = hitRate(l, stat, m.strike, { last: 10 })
          return {
            ticker: m.ticker, label: stat === 'double_double' || stat === 'triple_double' ? 'Yes' : `${m.strike}+`,
            bid: m.yes_bid, ask: m.yes_ask, hits10: h.games ? h.hits : null, games10: h.games,
            safe: (m.tip ?? '') > now && qualify(m, l) !== null,
          }
        }),
      })).filter((s) => s.rungs.length > 0),
    }
  })

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6 sm:px-6">
      <AutoRefresh />
      <MarketsHeader
        title="Player props"
        description="Every Kalshi player contract in the game. Each tile shows the price to buy YES and how many of the last 10 games cleared it. Green passes the LOCK rule."
      >
        <PriceStamp at={fetchedAt} live={live} />
      </MarketsHeader>
      {!current ? (
        <EmptyNote title={live ? 'No player props listed right now' : 'Kalshi isn’t answering right now'}>
          {live ? 'Kalshi usually lists the next games the evening before. This page updates by itself.' : 'This page tries again by itself every minute.'}
        </EmptyNote>
      ) : (
        <>
          <nav aria-label="Games" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 scrollbar-none sm:-mx-6 sm:px-6">
            {games.map((g) => {
              const active = g === current
              return (
                <Link key={gameOf(g)} href={`/markets/props?game=${encodeURIComponent(gameOf(g))}`} scroll={false} aria-current={active ? 'page' : undefined}
                  className={`min-w-[136px] shrink-0 rounded-xl border px-4 py-2.5 transition-colors ${active ? 'border-primary/60 bg-primary/15' : 'border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-primary/40'}`}>
                  <span className="block text-sm font-bold text-white">{team(g.away)} <span className="font-medium text-white/50">@</span> {team(g.home)}</span>
                  <span className="mt-0.5 block text-[11px] text-white/60">{!g.tip ? 'Today' : g.tip <= now ? 'In play' : tipTime(g.tip)}</span>
                </Link>
              )
            })}
          </nav>
          {!ok && <p role="status" className="rounded-xl border border-[var(--color-play)]/25 bg-[var(--color-play)]/[0.06] px-4 py-3 text-sm text-white/75">Player history isn’t loading right now. Prices are live, but hit counts and LOCK marks are missing until it’s back.</p>}
          <MarketLadders key={gameOf(current)} players={players} />
          <p className="text-xs leading-relaxed text-white/50">Faded tiles have few or no traders, so their price means little. Buying also costs Kalshi’s fee, at most 1.75¢ a contract.</p>
        </>
      )}
    </div>
  )
}
