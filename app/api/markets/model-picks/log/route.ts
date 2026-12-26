// /api/markets/model-picks/log
//
// Grades finished Kalshi picks from Kalshi's own results, then saves today's LOCKs
// (lib/kalshi/locks.ts) for games tipping in the next 6 hours and heavy favourites to win
// (lib/kalshi/winners.ts) in the next 3. A saved pick never changes: the record is exactly
// what the site showed before tip.
//
// Runs as the last step of /api/slate-refresh and /api/results-refresh (Vercel crons), with
// the kalshi_live pipeline phase as a backup. Running it twice is harmless.
import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { requireCronAuth } from '@/lib/api-auth'
import { logger } from '@/lib/logger'
import { fetchSlate, fetchStates, fetchWinners } from '@/lib/kalshi/live'
import { expireLocks, findLocks } from '@/lib/kalshi/locks-data'
import { gradeRows, inWindow, LOCK_KIND, lockRow, RULE, type OpenRow } from '@/lib/kalshi/locks'
import { isHeavyFavourite, WINNER_RULE, winnerRow } from '@/lib/kalshi/winners'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

async function gradeFinished(): Promise<number> {
  const { data, error } = await supabase.from('kalshi_model_picks')
    .select('id, ticker, side, price, fee').is('result', null).order('id').limit(500)
  if (error) throw new Error(`open picks: ${error.message}`)
  const open = (data ?? []) as OpenRow[]
  if (open.length === 0) return 0
  const graded = gradeRows(open, await fetchStates([...new Set(open.map((r) => r.ticker))]))
  for (const { id, ...result } of graded) {
    const { error: e } = await supabase.from('kalshi_model_picks').update(result).eq('id', id)
    if (e) throw new Error(`grade pick ${id}: ${e.message}`)
  }
  return graded.length
}

async function saveLocks(now: Date) {
  const { date, markets } = await fetchSlate(now)
  const { data, error } = await supabase.from('kalshi_model_picks')
    .select('player, stat').eq('kind', LOCK_KIND).eq('game_date', date)
  if (error) throw new Error(`saved LOCKs: ${error.message}`)
  const saved = data ?? []
  const locks = saved.length >= RULE.perDay ? [] : await findLocks(markets, saved, now)
  if (locks.length > 0) {
    const { error: e } = await supabase.from('kalshi_model_picks')
      .upsert(locks.map(lockRow), { onConflict: 'ticker,side', ignoreDuplicates: true })
    if (e) throw new Error(`save LOCKs: ${e.message}`)
  }
  return { game_date: date, markets: markets.length, already_saved: saved.length, saved: locks.length }
}

async function saveWinners(now: Date) {
  const { markets } = await fetchWinners(now)
  const rows = markets.filter((m) => isHeavyFavourite(m) && inWindow(m.tip, now, WINNER_RULE.windowHours)).map(winnerRow)
  if (rows.length > 0) {
    // The first save wins, so a later check can't improve the price on the record.
    const { error } = await supabase.from('kalshi_model_picks').upsert(rows, { onConflict: 'ticker,side', ignoreDuplicates: true })
    if (error) throw new Error(`save winners: ${error.message}`)
  }
  return { winner_markets: markets.length, winners_qualifying: rows.length }
}

export async function GET(req: Request) {
  const authError = requireCronAuth(req)
  if (authError) return authError
  const now = new Date()
  // Separate, so a problem with one can't cost the day the others.
  const [graded, today, winners] = await Promise.allSettled([gradeFinished(), saveLocks(now), saveWinners(now)])
  expireLocks()
  const errors = [graded, today, winners].flatMap((r) => (r.status === 'rejected' ? [String(r.reason?.message ?? r.reason)] : []))
  if (errors.length > 0) logger.error('[/api/markets/model-picks/log] failed', { errors })
  return NextResponse.json({
    graded: graded.status === 'fulfilled' ? graded.value : null,
    ...(today.status === 'fulfilled' ? today.value : {}),
    ...(winners.status === 'fulfilled' ? winners.value : {}),
    ...(errors.length > 0 && { error: errors.join('; ') }),
  }, { status: errors.length > 0 ? 500 : 200 })
}
