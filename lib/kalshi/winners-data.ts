// SERVER-ONLY. Live winner contracts from Kalshi plus the ones already saved.
import { getStates, getWinners, parseTicker, slateDay, type MarketState, type WinnerSlate } from '@/lib/kalshi/live'
import { getWinnerRows, soft, statusOf, type LockStatus, type WinnerRow } from '@/lib/kalshi/locks-data'
import { isHeavyFavourite, topFavourite } from '@/lib/kalshi/winners'
import { ABBR_TO_TEAM } from '@/lib/team-abbr'

export interface WinnerCardData {
  ticker: string
  team: string
  away: string
  home: string
  tip: string | null
  /** preview = qualifies at the price now, not saved yet. */
  status: LockStatus
  /** Price it was saved at, or the ask now for a preview. */
  price: number
  priceNow: number | null
}

export interface WinnerBoard {
  date: string
  live: boolean
  cards: WinnerCardData[]
  /** Best-priced team when there are no cards. */
  closest: { team: string; price: number; tip: string | null } | null
  rows: WinnerRow[]
  recordOk: boolean
}

export async function getWinnerBoard(now = new Date()): Promise<WinnerBoard> {
  const none: WinnerSlate = { date: slateDay(now), markets: [], fetchedAt: '' }
  const [{ value: { date, markets }, ok: live }, rows] = await Promise.all([soft('winner prices', getWinners(), none), getWinnerRows()])
  const saved = rows.value.filter((r) => r.game_date === date)
  const states = saved.length
    ? (await soft('winner results', getStates(saved.map((r) => r.ticker).sort()), {} as Record<string, MarketState>)).value : {}

  const taken = new Set(saved.map((r) => r.ticker))
  const ahead = markets.filter((m) => m.tip && Date.parse(m.tip) > now.getTime())
  const cards = [
    ...saved.map((r): WinnerCardData => {
      const s = states[r.ticker], game = parseTicker(r.ticker)
      return {
        ticker: r.ticker, team: r.player, away: game?.away ?? '', home: game?.home ?? '', tip: s?.tip ?? null,
        status: statusOf(r, s, now), price: r.price, priceNow: s?.yes_ask ?? null,
      }
    }),
    ...ahead.filter((m) => !taken.has(m.ticker) && isHeavyFavourite(m)).map((m): WinnerCardData => ({
      ticker: m.ticker, team: ABBR_TO_TEAM[m.team], away: m.away, home: m.home, tip: m.tip,
      status: 'preview', price: m.yes_ask!, priceNow: m.yes_ask,
    })),
  ].sort((a, b) => (a.tip ?? '').localeCompare(b.tip ?? ''))
  const top = topFavourite(ahead)
  return {
    date, live, cards, rows: rows.value, recordOk: rows.ok,
    closest: cards.length === 0 && top ? { team: ABBR_TO_TEAM[top.team], price: top.yes_ask!, tip: top.tip } : null,
  }
}
