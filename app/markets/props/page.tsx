import Link from 'next/link'
import { CURRENT_SEASON } from '@/lib/constants'
import { seasonDateRange } from '@/lib/season'
import { groupLadders, hitRate, MARKET_STATS, STAT_LABEL, type MarketStat } from '@/lib/kalshi/ladder'
import { loadLogs, loadMarkets, STALE_MS } from '@/lib/kalshi/ladder-data'
import { MarketLadders, type RatesFor } from '@/components/MarketLadders'
import { MarketsHeader } from '@/components/ModelPicks'

export const dynamic = 'force-dynamic'

export default async function MarketsProps({ searchParams }: { searchParams: Promise<{ stat?: string; game?: string }> }) {
  const { stat, game } = await searchParams
  const now = new Date()
  const today = now.toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const all = await loadMarkets(today)
  const statFilter = (MARKET_STATS as readonly string[]).includes(stat ?? '') ? (stat as MarketStat) : null
  const rows = all.filter((r) => (!statFilter || r.stat === statFilter) && (!game || `${r.away}@${r.home}` === game))
  const games = groupLadders(rows)
  const gameKeys = [...new Set(all.map((r) => `${r.away}@${r.home}`))].sort()

  const logs = await loadLogs([...new Set(rows.map((r) => r.player))])
  const season = seasonDateRange(CURRENT_SEASON)
  const ratesFor: RatesFor = (player, s, strike) => {
    const l = logs.get(player)
    if (!l?.length) return null
    return {
      l5: hitRate(l, s, strike, { last: 5 }),
      l10: hitRate(l, s, strike, { last: 10 }),
      season: hitRate(l, s, strike, { from: season.start, to: season.end }),
    }
  }

  const newest = all.reduce<string | null>((m, r) => (!m || r.updated_at > m ? r.updated_at : m), null)
  const stale = newest != null && now.getTime() - new Date(newest).getTime() > STALE_MS
  const asOf = newest && new Date(newest).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })
  const href = (q: { stat?: string | null; game?: string | null }) => {
    const p = new URLSearchParams()
    const s = q.stat === undefined ? statFilter : q.stat
    const g = q.game === undefined ? game : q.game
    if (s) p.set('stat', s)
    if (g) p.set('game', g)
    const qs = p.toString()
    return `/markets/props${qs ? `?${qs}` : ''}`
  }
  const chip = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-semibold ${active ? 'bg-primary/20 text-[var(--text-primary)]' : 'text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]'}`

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <MarketsHeader title="Kalshi player props" description="Every Kalshi rung on today's slate with how often the player has cleared it lately.">
      <p className="text-xs text-white/55">
        {asOf ? `Prices as of ${asOf} ET` : 'No prices yet today'}
        {stale && <span className="ml-2 text-[var(--color-play)]">Prices may be stale</span>}
        {' · '}Break-even includes Kalshi&apos;s fee. Hit rates count games played at or above the rung.
        <span className="sm:hidden"> L10 = last 10 games; a wider screen also shows L5, season and price moves.</span>
      </p>
      </MarketsHeader>

      <div className="mt-5 flex flex-wrap gap-1">
        <Link href={href({ stat: null })} className={chip(!statFilter)}>All stats</Link>
        {MARKET_STATS.map((s) => <Link key={s} href={href({ stat: s })} className={chip(statFilter === s)}>{STAT_LABEL[s]}</Link>)}
      </div>
      {gameKeys.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-1">
          <Link href={href({ game: null })} className={chip(!game)}>All games</Link>
          {gameKeys.map((g) => <Link key={g} href={href({ game: g })} className={chip(game === g)}>{g.replace('@', ' @ ')}</Link>)}
        </div>
      )}

      <div className="mt-6">
        {games.length === 0
          ? <p className="text-sm text-[var(--text-secondary)]">No Kalshi player props listed for today yet.</p>
          : <MarketLadders games={games} ratesFor={ratesFor} />}
      </div>
    </div>
  )
}
