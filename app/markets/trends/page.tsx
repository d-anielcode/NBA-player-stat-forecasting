import Link from 'next/link'
import { breakEven, hitRate, MARKET_STATS, statValue, type LadderLog, type MarketRow, type MarketStat } from '@/lib/kalshi/ladder'
import { getHistory, getMarkets } from '@/lib/kalshi/locks-data'
import { rungLabel } from '@/lib/kalshi/model-picks'
import { cents, EmptyNote, MarketsHeader, PriceStamp, team } from '@/components/ModelPicks'
import { AutoRefresh } from '@/components/AutoRefresh'
import { StatTile } from '@/components/layout/StatTile'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Kalshi trends' }

const LAST = 10
const MIN_GAMES = 8
const SHOW = 10

interface Streak {
  row: MarketRow
  hits: number
  games: number
  rate: number
  breakEven: number
  /** Last-10 results, oldest first, for the dots. */
  dots: boolean[]
}

/** Count stats only: double/triple-double rungs are yes/no and rarely trade two-sided. */
const COUNT_STATS = new Set<MarketStat>(MARKET_STATS.filter((s) => s !== 'double_double' && s !== 'triple_double'))

function streaksFor(rows: MarketRow[], logs: Map<string, LadderLog[]>): Streak[] {
  const out: Streak[] = []
  for (const r of rows) {
    if (!COUNT_STATS.has(r.stat) || r.yes_ask == null || r.yes_bid == null) continue
    if (r.yes_ask < 0.05 || r.yes_ask > 0.95 || r.yes_ask - r.yes_bid > 0.1) continue
    const l = logs.get(r.player)
    if (!l) continue
    const hr = hitRate(l, r.stat, r.strike, { last: LAST })
    if (hr.games < MIN_GAMES) continue
    const played = l.filter((g) => (g.minutes ?? 0) > 0).slice(0, LAST).reverse()
    out.push({
      row: r, hits: hr.hits, games: hr.games, rate: hr.hits / hr.games, breakEven: breakEven(r.yes_ask),
      dots: played.map((g) => statValue(g, r.stat) >= r.strike),
    })
  }
  return out
}

/** One rung per player and stat: the one whose recent rate sits furthest from its price. */
function pick(list: Streak[], dir: 1 | -1): Streak[] {
  const best = new Map<string, Streak>()
  for (const s of list) {
    const k = `${s.row.player}|${s.row.stat}`
    const gap = (s.rate - s.breakEven) * dir
    const cur = best.get(k)
    if (!cur || gap > (cur.rate - cur.breakEven) * dir) best.set(k, s)
  }
  return [...best.values()]
    .filter((s) => (s.rate - s.breakEven) * dir >= 0.15)
    .sort((a, b) => (b.rate - b.breakEven) * dir - (a.rate - a.breakEven) * dir)
    .slice(0, SHOW)
}

function StreakRow({ s, tone }: { s: Streak; tone: 'hot' | 'cold' }) {
  const gap = Math.round((s.rate - s.breakEven) * 100)
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <Link href={`/player/${encodeURIComponent(s.row.player)}`} className="block truncate font-semibold text-white hover:underline">{s.row.player}</Link>
        <p className="text-xs text-white/50">
          {rungLabel(s.row.stat, s.row.strike)} · {team(s.row.away)} @ {team(s.row.home)}
        </p>
      </div>
      <div className="hidden sm:flex items-center gap-1" aria-label={`Cleared in ${s.hits} of last ${s.games} games`}>
        {s.dots.map((hit, i) => (
          <span key={i} className={`h-2 w-2 rounded-full ${hit ? 'bg-[var(--color-lock)]' : 'bg-white/15'}`} />
        ))}
      </div>
      <div className="w-20 text-right tabular-nums">
        <p className={`text-sm font-bold ${tone === 'hot' ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>{s.hits}/{s.games}</p>
        <p className="text-[11px] text-white/55">price {cents(s.row.yes_ask!)}</p>
      </div>
      <span className={`w-12 text-right text-xs font-semibold tabular-nums ${tone === 'hot' ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}`}>
        {gap > 0 ? '+' : ''}{gap}
      </span>
    </li>
  )
}

function Column({ title, hint, list, tone }: { title: string; hint: string; list: Streak[]; tone: 'hot' | 'cold' }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-bold text-white">{title}</h2>
        <p className="text-xs text-white/45">{hint}</p>
      </div>
      {list.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/[0.1] px-4 py-6 text-sm text-white/55">Nothing this far from its price right now.</p>
      ) : (
        <ul className="divide-y divide-white/[0.05] rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70">
          {list.map((s) => <StreakRow key={s.row.ticker} s={s} tone={tone} />)}
        </ul>
      )}
    </section>
  )
}

// Measured once (2026-12-20) on 2026-10-20 → 2026-11-11 settled Kalshi props (points, rebounds, assists,
// threes, PRA; two-sided pre-tip prices within 10¢). Yes rate tracked the price in every group.
const STUDY = [
  { group: 'Last 10 well above the price (25+ pts)', n: 578, yes: 37.2, ask: 38.0, roiYes: -5.9, roiNo: -5.5 },
  { group: '10 to 25 pts above', n: 3068, yes: 44.2, ask: 44.1, roiYes: -2.7, roiNo: -8.2 },
  { group: 'Within 10 pts of the price', n: 11968, yes: 36.0, ask: 37.7, roiYes: -7.3, roiNo: -5.0 },
  { group: '10 to 25 pts below', n: 5147, yes: 38.0, ask: 40.5, roiYes: -9.3, roiNo: -4.1 },
  { group: 'Well below the price (25+ pts)', n: 1176, yes: 53.4, ask: 54.2, roiYes: -4.3, roiNo: -8.1 },
]

export default async function MarketsTrends() {
  const { date, markets, fetchedAt, live } = await getMarkets()
  const { logs, ok } = await getHistory(date)
  // Once a game starts its price follows the score, so only games still ahead count.
  const now = new Date().toISOString()
  const all = streaksFor(markets.filter((m) => !m.tip || m.tip > now), logs)
  const hot = pick(all, 1)
  const cold = pick(all, -1)

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-8 px-4 py-6 sm:px-6">
      <AutoRefresh />
      <MarketsHeader
        title="Trends"
        description="Contracts where a player’s last 10 games sit far from the price. Good context, but not an edge on its own: see the study below."
      >
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div className="col-span-2 sm:col-span-1"><StatTile value={all.length} label="Contracts rated" tone="neutral" /></div>
          <StatTile value={hot.length} label="Running hot" tone="lock" />
          <StatTile value={cold.length} label="Running cold" tone="fade" />
        </div>
        <PriceStamp at={fetchedAt} live={live} />
      </MarketsHeader>

      {all.length === 0 ? (
        <EmptyNote title={!live ? 'Kalshi isn’t answering right now' : ok ? 'No games ahead to compare' : 'Player history isn’t loading right now'}>
          {!live ? 'This page tries again by itself every minute.' : ok ? 'Kalshi usually lists the next games the evening before.' : 'This page needs it. Live prices on the Props tab still work.'}
        </EmptyNote>
      ) : (
        <div className="grid gap-6 lg:grid-cols-2">
          <Column title="Running hot" hint="Cleared it far more often than the price implies (last 10 games)" list={hot} tone="hot" />
          <Column title="Running cold" hint="Cleared it far less often than the price implies" list={cold} tone="cold" />
        </div>
      )}

      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <h2 className="text-lg font-bold text-white">Do streaks beat the Kalshi price?</h2>
          <span className="text-xs text-white/45">21,937 settled props, Oct 20 – Nov 11</span>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70">
          <table className="w-full min-w-[560px] text-sm tabular-nums">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)]">
                <th className="px-4 py-3 text-left font-semibold">Last 10 vs price</th>
                <th className="px-3 py-3 text-right font-semibold">Props</th>
                <th className="px-3 py-3 text-right font-semibold">Went yes</th>
                <th className="px-3 py-3 text-right font-semibold">Avg price</th>
                <th className="px-3 py-3 text-right font-semibold">Buy yes</th>
                <th className="px-4 py-3 text-right font-semibold">Buy no</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {STUDY.map((r) => (
                <tr key={r.group}>
                  <td className="px-4 py-3 text-white/80">{r.group}</td>
                  <td className="px-3 py-3 text-right text-white/55">{r.n.toLocaleString()}</td>
                  <td className="px-3 py-3 text-right text-white/80">{r.yes.toFixed(1)}%</td>
                  <td className="px-3 py-3 text-right text-white/55">{r.ask.toFixed(1)}¢</td>
                  <td className="px-3 py-3 text-right font-mono text-[var(--color-fade)]">{r.roiYes.toFixed(1)}%</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--color-fade)]">{r.roiNo.toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="max-w-3xl text-xs leading-relaxed text-white/45">
          In every group the share that went yes matched the price, so Kalshi already accounts for recent form. Buying
          either side lost 3–9% after the fee and spread, hot streak or cold. Treat the lists above as a reason to look
          closer, not a reason to bet.
        </p>
      </section>
    </div>
  )
}
