// Kalshi LOCKs: the "N+" contracts a player almost always clears. Pure, no I/O.
//
// Kalshi's prices are accurate: across 94,500 settled props, contracts hit about as often
// as they cost, and neither sportsbook lines nor a model on top of them found a dependable
// edge. So a LOCK doesn't try to outsmart the price. It picks the safest contracts on the
// board, the ones where the market AND the player's own record both say "almost always".
// scripts/kalshi_edges/lock_backtest.py replays this rule and writes lock-backtest.json.
import backtest from '@/lib/kalshi/lock-backtest.json'
import weights from '@/lib/lock-model.json'
import { formMean, probOver, type GameSample } from '@/lib/lock-model'
import { kalshiFee, statValue, type LadderLog, type MarketStat } from '@/lib/kalshi/ladder'
import type { LiveMarket, MarketState } from '@/lib/kalshi/live'

/** First game day of the rule's live record. */
export const KALSHI_LOCK_START = '2026-12-25'
/** kalshi_model_picks.kind for these rows; the retired model used 'exact' and 'stretched'. */
export const LOCK_KIND = 'lock'
export const KALSHI_BACKTEST = backtest

export const RULE = {
  minPrice: 0.90,
  maxPrice: 0.97,
  maxSpread: 0.04,
  /** Cleared in all of the last 10, and at least this share of the last 20 and last 40. */
  minShare: 0.95,
  minGames: 20,
  perDay: 5,
  perStat: 2,
  /** LOCKs are saved for games tipping within this many hours. */
  windowHours: 6,
} as const

const DISPERSION = weights.dispersion as Record<string, number>
/** No threes: a cold night from deep is too common ("1+ threes" only broke even in the replay). */
const LOCK_STATS = new Set<MarketStat>(['points', 'rebounds', 'assists', 'pra'])

export interface LockCandidate {
  market: LiveMarket
  price: number
  fee: number
  /** Our own estimate from the player's games alone; never below the price. */
  chance: number
  /** Share of the last 40 games that cleared it. */
  share40: number
  games: number
}

/** Real appearances only, newest first, at most 40. */
export function lockSamples(logs: LadderLog[], stat: MarketStat): GameSample[] {
  return logs.filter((l) => (l.minutes ?? 0) >= weights.min_minutes).slice(0, 40)
    .map((l) => ({ value: statValue(l, stat), minutes: l.minutes ?? 0 }))
}

/** Could this contract be a LOCK on price alone? Cheap check before loading any history. */
export function lockPriced(m: LiveMarket): boolean {
  return LOCK_STATS.has(m.stat) && m.yes_bid != null && m.yes_ask != null
    && m.yes_ask >= RULE.minPrice && m.yes_ask <= RULE.maxPrice
    && Math.round((m.yes_ask - m.yes_bid) * 100) <= RULE.maxSpread * 100
}

export function qualify(m: LiveMarket, logs: LadderLog[]): LockCandidate | null {
  if (!lockPriced(m)) return null
  const games = lockSamples(logs, m.stat)
  if (games.length < RULE.minGames) return null
  const share = (n: number) => {
    const g = games.slice(0, n)
    return g.filter((x) => x.value >= m.strike).length / g.length
  }
  if (share(10) < 1 || share(20) < RULE.minShare || share(40) < RULE.minShare) return null
  const chance = probOver(m.strike - 0.5, formMean(games), DISPERSION[m.stat])
  if (chance < m.yes_ask!) return null
  return { market: m, price: m.yes_ask!, fee: kalshiFee(m.yes_ask!), chance, share40: share(40), games: games.length }
}

/** The day's LOCKs, steadiest first. `taken` are LOCKs already saved for the day. */
export function chooseLocks(candidates: LockCandidate[], taken: { player: string; stat: string }[] = []): LockCandidate[] {
  const players = new Set(taken.map((t) => t.player))
  const perStat = new Map<string, number>()
  for (const t of taken) perStat.set(t.stat, (perStat.get(t.stat) ?? 0) + 1)
  const sorted = [...candidates].sort((a, b) =>
    b.share40 - a.share40 || b.chance - a.chance || (a.market.ticker < b.market.ticker ? 1 : -1))
  const out: LockCandidate[] = []
  for (const c of sorted) {
    if (out.length + taken.length >= RULE.perDay) break
    const { player, stat } = c.market
    // A player's easier rungs rank higher, so the first one seen is his safest.
    if (players.has(player)) continue
    if ((perStat.get(stat) ?? 0) >= RULE.perStat) continue
    players.add(player)
    perStat.set(stat, (perStat.get(stat) ?? 0) + 1)
    out.push(c)
  }
  return out
}

/** Tips after `now` and within the saving window. */
export function inWindow(tip: string | null, now: Date, hours: number = RULE.windowHours): boolean {
  const ms = Date.parse(tip ?? '') - now.getTime()
  return ms > 0 && ms <= hours * 3_600_000
}

const round = (x: number, dp: number) => Math.round(x * 10 ** dp) / 10 ** dp

/** kalshi_model_picks insert row. */
export function lockRow(c: LockCandidate) {
  const m = c.market
  return {
    ticker: m.ticker, side: 'yes' as const, player: m.player, stat: m.stat, strike: m.strike, game_date: m.game_date,
    tier: 'LOCK', kind: LOCK_KIND, model_p: round(c.chance, 4), price: round(c.price, 4), fee: round(c.fee, 6),
    edge: round(c.chance - c.price - c.fee, 4),
  }
}

export interface OpenRow { id: number; ticker: string; side: string; price: number | string; fee: number | string }

export interface GradedLock { id: number; result: 'yes' | 'no' | 'void'; won: boolean | null; pnl: number }

/** Result columns for every open row whose contract has settled. */
export function gradeRows(open: OpenRow[], states: Record<string, MarketState>): GradedLock[] {
  return open.flatMap((r): GradedLock[] => {
    const result = states[r.ticker]?.result
    if (!result) return []
    if (result === 'void') return [{ id: r.id, result, won: null, pnl: 0 }]
    const cost = Number(r.price) + Number(r.fee)
    const won = result === r.side
    return [{ id: r.id, result, won, pnl: round(won ? 1 - cost : -cost, 6) }]
  })
}

/** Profit on a winning $100, after Kalshi's fee. */
export function profitPer100(price: number): number {
  const cost = price + kalshiFee(price)
  return (100 * (1 - cost)) / cost
}
