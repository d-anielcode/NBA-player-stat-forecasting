// SERVER-ONLY. Loads what the Kalshi pages and the LOCK route need: live prices from Kalshi,
// player history and saved LOCKs from Supabase. Pages stay useful when either side is down.
import type { SupabaseClient } from '@supabase/supabase-js'
import { revalidateTag, unstable_cache } from 'next/cache'
import { supabase } from '@/lib/supabase'
import { logger } from '@/lib/logger'
import { RESULTS_TAG } from '@/lib/cache-tags'
import { fetchEspnInjuries } from '@/lib/espn-injuries'
import { normalizePlayerName } from '@/lib/lineups'
import { getSlate, getStates, parseTicker, slateDay, type LiveMarket, type MarketState } from '@/lib/kalshi/live'
import type { LadderLog, MarketStat } from '@/lib/kalshi/ladder'
import { loadLogs, loadMarkets } from '@/lib/kalshi/ladder-data'
import {
  chooseLocks, inWindow, LOCK_KIND, lockPriced, lockSamples, qualify, type LockCandidate,
} from '@/lib/kalshi/locks'
import { WINNER_KIND } from '@/lib/kalshi/winners'

const LOCKS_TAG = 'kalshi-locks'
/** kalshi_model_picks.kind of the model LOCKs replaced. */
const RETIRED_KINDS = ['exact', 'stretched']
/** Enough to reach 40 games back across the summer. */
export const HISTORY_DAYS = 300
const HISTORY_BLOCK_MS = 3 * 3_600_000
const DB_WAIT_MS = 8_000

/** `load`, or `fallback` when it fails or takes too long, so one slow source can't hang a page. */
export async function soft<T>(what: string, load: Promise<T>, fallback: T): Promise<{ value: T; ok: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${DB_WAIT_MS / 1000}s`)), DB_WAIT_MS)
  })
  try {
    return { value: await Promise.race([load, late]), ok: true }
  } catch (e) {
    logger.warn(`[kalshi] ${what} unavailable`, { error: e instanceof Error ? e.message : String(e) })
    return { value: fallback, ok: false }
  } finally {
    clearTimeout(timer)
  }
}

export interface MarketsNow { date: string; markets: LiveMarket[]; fetchedAt: string; live: boolean }

/** Live prices, or the last ones the pipeline stored when Kalshi can't be reached. */
export async function getMarkets(): Promise<MarketsNow> {
  try {
    return { ...await getSlate(), live: true }
  } catch (e) {
    logger.warn('[kalshi] live prices unavailable', { error: e instanceof Error ? e.message : String(e) })
    const date = slateDay()
    const markets = (await loadMarkets(date)).map((m) => ({ ...m, tip: null }))
    const fetchedAt = markets.reduce((t, m) => (m.updated_at > t ? m.updated_at : t), '')
    return { date, markets, fetchedAt, live: false }
  }
}

// ── Player history ──────────────────────────────────────────────────────────

type PackedLog = [string, number, number, number, number, number, number, number, number]
const pack = (l: LadderLog): PackedLog =>
  [l.game_date, l.minutes ?? 0, l.points, l.rebounds, l.assists, l.steals, l.blocks, l.fg3m, l.pra ?? l.points + l.rebounds + l.assists]
const unpack = ([game_date, minutes, points, rebounds, assists, steals, blocks, fg3m, pra]: PackedLog): LadderLog =>
  ({ game_date, minutes, points, rebounds, assists, steals, blocks, fg3m, pra })

/**
 * History for everyone on the slate. Reading it is ~20 database requests and it only changes
 * overnight, so visitors share one copy per `slot`, a few hours of one slate day.
 */
const cachedHistory = unstable_cache(async (slot: string) => {
  const [{ markets }, saved] = await Promise.all([getSlate(), cachedLockRows()])
  // Settled contracts drop off the slate, but their cards still show the player's games.
  const locked = saved.filter((r) => r.game_date === slot.split('/')[0]).map((r) => r.player)
  const logs = await loadLogs([...new Set([...markets.map((m) => m.player), ...locked])], HISTORY_DAYS)
  if (markets.length > 0 && logs.size === 0) throw new Error(`no player history came back for ${slot}`)
  return Object.fromEntries([...logs].map(([player, ls]) => [player, ls.slice(0, 82).map(pack)]))
}, ['kalshi-history-v1'], { revalidate: 21_600, tags: [RESULTS_TAG] })

export async function getHistory(date: string): Promise<{ logs: Map<string, LadderLog[]>; ok: boolean }> {
  const { value, ok } = await soft('player history', cachedHistory(`${date}/${Math.floor(Date.now() / HISTORY_BLOCK_MS)}`), {})
  return { logs: new Map(Object.entries(value).map(([p, ls]) => [p, ls.map(unpack)])), ok }
}

// ── Saved picks ─────────────────────────────────────────────────────────────

export interface PickRow<Stat extends string = MarketStat> {
  id: number
  ticker: string
  side: 'yes' | 'no'
  player: string
  stat: Stat
  strike: number
  game_date: string
  tier: string
  kind: string
  model_p: number
  price: number
  fee: number
  logged_at: string
  result: string | null
  won: boolean | null
  pnl: number | null
}

/** A team to win; `player` holds the team's name. */
export type WinnerRow = PickRow<typeof WINNER_KIND>

async function readRows<Stat extends string = MarketStat>(client: SupabaseClient, kinds: string[]): Promise<PickRow<Stat>[]> {
  const out: PickRow<Stat>[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await client.from('kalshi_model_picks')
      .select('id, ticker, side, player, stat, strike, game_date, tier, kind, model_p, price, fee, logged_at, result, won, pnl')
      .in('kind', kinds)
      .order('game_date', { ascending: false }).order('id', { ascending: false }).range(from, from + 999)
    if (error) throw new Error(`kalshi_model_picks: ${error.message}`)
    // Postgres numerics can arrive as strings.
    out.push(...(data ?? []).map((r) => ({
      ...r, strike: Number(r.strike), model_p: Number(r.model_p), price: Number(r.price), fee: Number(r.fee),
      pnl: r.pnl == null ? null : Number(r.pnl),
    }) as PickRow<Stat>))
    if (!data || data.length < 1000) return out
  }
}

const cachedLockRows = unstable_cache(() => readRows(supabase, [LOCK_KIND]), ['kalshi-lock-rows-v1'], { revalidate: 300, tags: [LOCKS_TAG] })
const cachedWinnerRows = unstable_cache(() => readRows<WinnerRow['stat']>(supabase, [WINNER_KIND]), ['kalshi-winner-rows-v1'], { revalidate: 300, tags: [LOCKS_TAG] })
const cachedOldRows = unstable_cache(() => readRows(supabase, RETIRED_KINDS), ['kalshi-old-rows-v1'], { revalidate: 3600, tags: [LOCKS_TAG] })

/** Saved LOCKs, newest first. */
export const getLockRows = () => soft('saved LOCKs', cachedLockRows(), [])
/** Saved team winners, newest first. */
export const getWinnerRows = () => soft('saved winners', cachedWinnerRows(), [])
/** Picks from the model this rule replaced. */
export const getRetiredRows = () => soft('retired picks', cachedOldRows(), [])

// ── Cards ───────────────────────────────────────────────────────────────────

/** preview = would be a LOCK at the current price, not saved yet. */
export type LockStatus = 'preview' | 'locked' | 'live' | 'won' | 'lost' | 'void'

export interface LockCardData {
  ticker: string
  player: string
  stat: MarketStat
  strike: number
  away: string
  home: string
  date: string
  tip: string | null
  status: LockStatus
  /** Price the LOCK was saved at, or the ask now for a preview. */
  price: number
  priceNow: number | null
  chance: number
  /** Oldest first. */
  last10: { value: number; hit: boolean }[]
  hits40: number
  games40: number
  final: number | null
}

function recent(logs: LadderLog[] | undefined, stat: MarketStat, strike: number, before: string) {
  const games = lockSamples((logs ?? []).filter((l) => l.game_date < before), stat)
  return {
    last10: games.slice(0, 10).reverse().map((g) => ({ value: g.value, hit: g.value >= strike })),
    hits40: games.filter((g) => g.value >= strike).length,
    games40: games.length,
  }
}

export function statusOf(row: Pick<PickRow, 'result' | 'side'>, state: MarketState | undefined, now: Date): LockStatus {
  const result = row.result ?? state?.result
  if (result === 'void') return 'void'
  if (result) return result === row.side ? 'won' : 'lost'
  return state?.tip && Date.parse(state.tip) <= now.getTime() ? 'live' : 'locked'
}

export interface LockBoard {
  date: string
  fetchedAt: string
  live: boolean
  cards: LockCardData[]
  /** Contracts that pass the rule but not the daily caps. */
  alsoQualify: LockCardData[]
  rows: PickRow[]
  historyOk: boolean
  recordOk: boolean
  /** First tip still ahead, if any. */
  nextTip: string | null
}

export async function getLockBoard(now = new Date()): Promise<LockBoard> {
  const [[{ date, markets, fetchedAt, live }, history], rows] = await Promise.all([
    getMarkets().then(async (m) => [m, await getHistory(m.date)] as const), getLockRows(),
  ])
  const saved = rows.value.filter((r) => r.game_date === date).reverse()
  const states = saved.length
    ? (await soft('contract results', getStates(saved.map((r) => r.ticker).sort()), {} as Record<string, MarketState>)).value : {}

  const teams = new Map(markets.map((m) => [m.ticker, m]))
  const savedCards = saved.map((r): LockCardData => {
    const m = teams.get(r.ticker), s = states[r.ticker]
    const game = parseTicker(r.ticker) // a finished game's contracts are no longer listed
    return {
      ticker: r.ticker, player: r.player, stat: r.stat, strike: r.strike, away: game?.away ?? '', home: game?.home ?? '', date,
      tip: s?.tip ?? m?.tip ?? null, status: statusOf(r, s, now), price: r.price, priceNow: s?.yes_ask ?? m?.yes_ask ?? null,
      chance: r.model_p, final: s?.final ?? null, ...recent(history.logs.get(r.player), r.stat, r.strike, date),
    }
  })

  const ahead = markets.filter((m) => m.tip && Date.parse(m.tip) > now.getTime())
  const taken = new Set(saved.map((r) => r.ticker))
  const passing = ahead.filter((m) => !taken.has(m.ticker)).flatMap((m) => qualify(m, history.logs.get(m.player) ?? []) ?? [])
  // A saved card is final: previews only fill the spots still open.
  const next = chooseLocks(passing, saved)
  const toCard = (c: LockCandidate): LockCardData => ({
    ticker: c.market.ticker, player: c.market.player, stat: c.market.stat, strike: c.market.strike, away: c.market.away, home: c.market.home, date,
    tip: c.market.tip, status: 'preview', price: c.price, priceNow: c.price, chance: c.chance, final: null,
    ...recent(history.logs.get(c.market.player), c.market.stat, c.market.strike, date),
  })
  const shown = new Set(next.map((c) => c.market.ticker))
  return {
    date, fetchedAt, live, rows: rows.value, historyOk: history.ok, recordOk: rows.ok,
    cards: [...savedCards, ...next.map(toCard)],
    alsoQualify: passing.filter((c) => !shown.has(c.market.ticker))
      .sort((a, b) => b.share40 - a.share40 || b.chance - a.chance).map(toCard),
    nextTip: ahead.reduce<string | null>((t, m) => (!t || m.tip! < t ? m.tip : t), null),
  }
}

/** LOCKs to save now: games tipping within the window, minus anyone on the injury report. */
export async function findLocks(markets: LiveMarket[], saved: { player: string; stat: string }[], now: Date): Promise<LockCandidate[]> {
  const priced = markets.filter((m) => lockPriced(m) && inWindow(m.tip, now))
  if (priced.length === 0) return []
  const [logs, injuries] = await Promise.all([
    loadLogs([...new Set(priced.map((m) => m.player))], HISTORY_DAYS), fetchEspnInjuries(),
  ])
  return chooseLocks(priced
    .filter((m) => !injuries.has(normalizePlayerName(m.player)))
    .flatMap((m) => qualify(m, logs.get(m.player) ?? []) ?? []), saved)
}

/** Call after saving or grading LOCKs so the pages show it right away. */
export function expireLocks(): void {
  try {
    revalidateTag(LOCKS_TAG, { expire: 0 })
  } catch (e) {
    logger.warn('[kalshi] could not expire LOCK cache', { error: e instanceof Error ? e.message : String(e) })
  }
}
