// Team winners: NBA favourites Kalshi prices at 90-97¢ in the last hours before tip. Pure, no I/O.
//
// The only NBA game bet that paid in testing. Spreads, smaller favourites and buying during
// games all lost to the fee. scripts/nba_games/winners_backtest.py replays this rule, at the
// times the site really checks, and writes winners-backtest.json.
import backtest from '@/lib/kalshi/winners-backtest.json'
import { kalshiFee } from '@/lib/kalshi/ladder'
import type { WinnerMarket } from '@/lib/kalshi/live'
import { ABBR_TO_TEAM } from '@/lib/team-abbr'

/** kalshi_model_picks.kind (and stat) for these rows. */
export const WINNER_KIND = 'winner'
export const WINNER_BACKTEST = backtest

export const WINNER_RULE = {
  minPrice: 0.90,
  maxPrice: 0.97,
  maxSpread: 0.04,
  /** Saved the first time a team qualifies this close to tip. */
  windowHours: 3,
} as const

export function isHeavyFavourite(m: WinnerMarket): boolean {
  return m.yes_bid != null && m.yes_ask != null
    && m.yes_ask >= WINNER_RULE.minPrice && m.yes_ask <= WINNER_RULE.maxPrice
    && Math.round((m.yes_ask - m.yes_bid) * 100) <= WINNER_RULE.maxSpread * 100
}

/** The team most likely to win among games still to come, to show when nobody qualifies. */
export function topFavourite(markets: WinnerMarket[]): WinnerMarket | null {
  return markets.reduce<WinnerMarket | null>((best, m) =>
    m.yes_bid != null && m.yes_ask != null && m.yes_bid > (best?.yes_bid ?? 0) ? m : best, null)
}

/** kalshi_model_picks insert row. We have no better estimate than the price, so model_p is the price. */
export function winnerRow(m: WinnerMarket) {
  const price = m.yes_ask!
  const fee = Math.round(kalshiFee(price) * 1e6) / 1e6
  return {
    ticker: m.ticker, side: 'yes' as const, player: ABBR_TO_TEAM[m.team], stat: WINNER_KIND, strike: 1, game_date: m.game_date,
    tier: 'WINNER', kind: WINNER_KIND, model_p: price, price, fee, edge: Math.round(-fee * 1e4) / 1e4,
  }
}
