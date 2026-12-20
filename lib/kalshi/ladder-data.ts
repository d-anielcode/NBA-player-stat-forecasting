// Server-side loaders for Kalshi ladders: today's markets and the logs to rate them.
import { supabase } from '@/lib/supabase'
import { CURRENT_SEASON } from '@/lib/constants'
import { seasonDateRange } from '@/lib/season'
import { playerNameVariants } from '@/lib/player-aliases'
import { normalizePlayerName } from '@/lib/lineups'
import { dedupeLogsByDate, MARKET_STATS, type LadderLog, type MarketRow } from '@/lib/kalshi/ladder'

const PAGE = 1000
export const STALE_MS = 90 * 60 * 1000

// Postgres numeric can arrive as a string from PostgREST; coerce defensively.
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v))

export async function loadMarkets(gameDate: string): Promise<MarketRow[]> {
  const out: MarketRow[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('kalshi_markets')
      .select('ticker, stat, player, strike, game_date, away, home, yes_bid, yes_ask, first_yes_ask, volume, status, updated_at')
      .eq('game_date', gameDate).in('stat', [...MARKET_STATS])
      .order('ticker').range(from, from + PAGE - 1)
    if (error) { console.error('[kalshi/ladder-data]', error.message); break }
    for (const r of (data ?? []) as Record<string, unknown>[]) {
      out.push({
        ...(r as unknown as MarketRow),
        strike: Number(r.strike),
        volume: Number(r.volume ?? 0),
        yes_bid: num(r.yes_bid),
        yes_ask: num(r.yes_ask),
        first_yes_ask: num(r.first_yes_ask),
      })
    }
    if (!data || data.length < PAGE) break
  }
  return out
}

type LogRow = LadderLog & { player_name: string }

// Enough history before the season opener for L10 in the first weeks.
const LOOKBACK_DAYS = 60

/** Logs keyed by the Kalshi player name (alias-aware), one per game, newest first. */
export async function loadLogs(players: string[]): Promise<Map<string, LadderLog[]>> {
  const names = [...new Set(players.flatMap(playerNameVariants))]
  const start = new Date(`${seasonDateRange(CURRENT_SEASON).start}T00:00:00Z`)
  const since = new Date(start.getTime() - LOOKBACK_DAYS * 86_400_000).toISOString().slice(0, 10)
  const batches: string[][] = []
  for (let i = 0; i < names.length; i += 100) batches.push(names.slice(i, i + 100))
  const results = await Promise.all(batches.map(async (batch) => {
    const out: LogRow[] = []
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase.from('player_game_logs')
        .select('player_name, game_date, points, rebounds, assists, steals, blocks, fg3m, pra, minutes')
        .in('player_name', batch).gte('game_date', since)
        .order('game_date', { ascending: false }).order('player_name')
        .range(from, from + PAGE - 1)
      if (error) { console.error('[kalshi/ladder-data] logs', error.message); break }
      out.push(...((data ?? []) as LogRow[]))
      if (!data || data.length < PAGE) break
    }
    return out
  }))

  const byNorm = new Map<string, LogRow[]>()
  for (const r of results.flat()) {
    const k = normalizePlayerName(r.player_name)
    const list = byNorm.get(k)
    if (list) list.push(r)
    else byNorm.set(k, [r])
  }
  const byPlayer = new Map<string, LadderLog[]>()
  for (const p of players) {
    const keys = new Set(playerNameVariants(p).map(normalizePlayerName))
    const logs = dedupeLogsByDate([...keys].flatMap((k) => byNorm.get(k) ?? []))
    if (logs.length) byPlayer.set(p, logs)
  }
  return byPlayer
}

