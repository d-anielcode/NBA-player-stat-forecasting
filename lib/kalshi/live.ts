// SERVER-ONLY. Prices straight from Kalshi's public API (no key needed), so the pages show
// the live market instead of whatever the last pipeline run stored in kalshi_markets.
import { unstable_cache } from 'next/cache'
import { etYmd } from '@/lib/game-day'
import { ABBR_TO_TEAM, normalizeTeamAbbr } from '@/lib/team-abbr'
import type { MarketRow, MarketStat } from '@/lib/kalshi/ladder'

const BASE = 'https://api.elections.kalshi.com/trade-api/v2'
const SERIES: Record<string, MarketStat> = {
  KXNBAPTS: 'points', KXNBAREB: 'rebounds', KXNBAAST: 'assists', KXNBA3PT: 'three_pointers',
  KXNBAPRA: 'pra', KXNBA2D: 'double_double', KXNBA3D: 'triple_double',
}
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
/** Kalshi lists a game's expected end: tip-off plus three hours (checked on 600 games). */
const LISTED_AFTER_TIP_MS = 3 * 3_600_000
/** West Coast games run past midnight ET, so the slate day turns over at 3 AM. */
const DAY_ROLLOVER_MS = 3 * 3_600_000

export interface RawMarket {
  ticker: string
  title?: string | null
  floor_strike?: number | null
  yes_bid_dollars?: string | null
  yes_ask_dollars?: string | null
  volume_fp?: string | null
  occurrence_datetime?: string | null
  status?: string | null
  result?: string | null
  expiration_value?: string | null
}

export type LiveMarket = MarketRow & { tip: string | null }

/** The Eastern day whose games are on now or next. */
export const slateDay = (now = new Date()) => etYmd(new Date(now.getTime() - DAY_ROLLOVER_MS))

/** 'KXNBAPTS-26OCT21PHXPOR-…' → 2026-10-21, PHX, POR. */
export function parseTicker(ticker: string): { game_date: string; away: string; home: string } | null {
  const m = /^[A-Z0-9]+-(\d{2})([A-Z]{3})(\d{2})([A-Z]{4,6})(?:-|$)/.exec(ticker)
  const month = m ? MONTHS.indexOf(m[2]) + 1 : 0
  if (!m || month === 0) return null
  const split = m[4].length === 4 ? 2 : 3
  return { game_date: `20${m[1]}-${String(month).padStart(2, '0')}-${m[3]}`, away: m[4].slice(0, split), home: m[4].slice(split) }
}

/** A bid of 0 or an ask of 0/1 means nobody is quoting that side. */
const quote = (v: string | null | undefined): number | null => {
  const n = Number(v)
  return v != null && v !== '' && n > 0 && n < 1 ? Math.round(n * 10_000) / 10_000 : null
}

const tipOf = (occurrence: string | null | undefined): string | null => {
  const t = Date.parse(occurrence ?? '')
  return Number.isFinite(t) ? new Date(t - LISTED_AFTER_TIP_MS).toISOString() : null
}

export function parseMarket(raw: RawMarket, seenAt: string): LiveMarket | null {
  const stat = SERIES[raw.ticker.split('-')[0]]
  const game = parseTicker(raw.ticker)
  const player = (raw.title ?? '').split(':')[0].trim()
  if (!stat || !game || !player || !(raw.title ?? '').includes(':')) return null
  const yesNo = stat === 'double_double' || stat === 'triple_double'
  if (!yesNo && raw.floor_strike == null) return null
  return {
    ticker: raw.ticker, stat, player, ...game,
    // Kalshi stores "25+" as "greater than 24.5".
    strike: yesNo ? 1 : Math.floor(Number(raw.floor_strike)) + 1,
    yes_bid: quote(raw.yes_bid_dollars), yes_ask: quote(raw.yes_ask_dollars), first_yes_ask: null,
    volume: Number(raw.volume_fp ?? 0), status: raw.status ?? null, updated_at: seenAt, tip: tipOf(raw.occurrence_datetime),
  }
}

async function get(path: string, params: Record<string, string>): Promise<{ markets?: RawMarket[]; cursor?: string }> {
  const url = `${BASE}${path}?${new URLSearchParams(params)}`
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8_000) })
      if (res.ok) return await res.json()
      if (attempt === 3 || (res.status !== 429 && res.status < 500)) throw new Error(`Kalshi ${path}: HTTP ${res.status}`)
    } catch (e) {
      // A dropped connection (TypeError) is worth another try; a timeout already cost 8 seconds.
      if (!(e instanceof TypeError) || attempt === 3) throw e
    }
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt))
  }
}

async function openMarkets(series: string): Promise<RawMarket[]> {
  const out: RawMarket[] = []
  let cursor = ''
  do {
    const page = await get('/markets', { series_ticker: series, status: 'open', limit: '1000', ...(cursor && { cursor }) })
    out.push(...(page.markets ?? []))
    cursor = page.cursor ?? ''
  } while (cursor)
  return out
}

/** The current slate day if it still has contracts, else the next day that does. */
const nextDate = (all: { game_date: string }[], today: string) =>
  all.reduce((d, m) => (m.game_date < d ? m.game_date : d), all[0]?.game_date ?? today)

export interface Slate { date: string; markets: LiveMarket[]; fetchedAt: string }

/** Every open player prop on the current slate, or on the next one Kalshi has listed. */
export async function fetchSlate(now = new Date()): Promise<Slate> {
  const seenAt = now.toISOString()
  const today = slateDay(now)
  const lists = await Promise.all(Object.keys(SERIES).map(async (series) => {
    const raws = await openMarkets(series)
    return raws.flatMap((raw) => parseMarket(raw, seenAt) ?? []).filter((m) => m.game_date >= today)
  }))
  const all = lists.flat()
  const date = nextDate(all, today)
  return { date, markets: all.filter((m) => m.game_date === date), fetchedAt: seenAt }
}

/** fetchSlate shared by every page and visitor, at most a minute old. */
export const getSlate = unstable_cache(() => fetchSlate(), ['kalshi-slate-v1'], { revalidate: 60 })

/** One team's "wins the game" contract. */
export interface WinnerMarket {
  ticker: string
  /** Prizm's team code. */
  team: string
  away: string
  home: string
  game_date: string
  tip: string | null
  yes_bid: number | null
  yes_ask: number | null
}

export function parseWinner(raw: RawMarket): WinnerMarket | null {
  const [series, , code] = raw.ticker.split('-')
  const game = parseTicker(raw.ticker)
  const team = normalizeTeamAbbr(code)
  if (series !== 'KXNBAGAME' || !game || !team || !ABBR_TO_TEAM[team]) return null
  return {
    ticker: raw.ticker, team, ...game, tip: tipOf(raw.occurrence_datetime),
    yes_bid: quote(raw.yes_bid_dollars), yes_ask: quote(raw.yes_ask_dollars),
  }
}

export interface WinnerSlate { date: string; markets: WinnerMarket[]; fetchedAt: string }

/** Every open winner contract on the current slate, or on the next one Kalshi has listed. */
export async function fetchWinners(now = new Date()): Promise<WinnerSlate> {
  const today = slateDay(now)
  const all = (await openMarkets('KXNBAGAME')).flatMap((raw) => parseWinner(raw) ?? []).filter((m) => m.game_date >= today)
  const date = nextDate(all, today)
  return { date, markets: all.filter((m) => m.game_date === date), fetchedAt: now.toISOString() }
}

export const getWinners = unstable_cache(() => fetchWinners(), ['kalshi-winners-v1'], { revalidate: 60 })

export interface MarketState {
  tip: string | null
  yes_bid: number | null
  yes_ask: number | null
  /** 'void' = the player sat out and Kalshi settled at a fair price. */
  result: 'yes' | 'no' | 'void' | null
  /** The stat he finished with, once settled. */
  final: number | null
}

export function parseState(raw: RawMarket): MarketState {
  const result = raw.result === 'yes' || raw.result === 'no' ? raw.result : raw.result === 'scalar' ? 'void' : null
  const final = raw.expiration_value ? Number(raw.expiration_value) : NaN
  return {
    tip: tipOf(raw.occurrence_datetime), yes_bid: quote(raw.yes_bid_dollars), yes_ask: quote(raw.yes_ask_dollars),
    result, final: result && result !== 'void' && Number.isFinite(final) ? final : null,
  }
}

/** Current price and result of specific contracts, open or settled. */
export async function fetchStates(tickers: string[]): Promise<Record<string, MarketState>> {
  const out: Record<string, MarketState> = {}
  for (let i = 0; i < tickers.length; i += 50) {
    const { markets } = await get('/markets', { tickers: tickers.slice(i, i + 50).join(','), limit: '100' })
    for (const raw of markets ?? []) out[raw.ticker] = parseState(raw)
  }
  return out
}

export const getStates = unstable_cache(fetchStates, ['kalshi-states-v1'], { revalidate: 60 })
