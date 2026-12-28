// /api/gamelogs — Fetch completed NBA box scores from ESPN and upsert to player_game_logs
//
// GET ?date=YYYY-MM-DD   — single date (default: yesterday)
// GET ?days=N            — last N days, re-fetches all of them (default 1, max 7)
//                          Use ?days=3 in cron to self-heal missed nights

import { handleGamelogs } from '@/lib/gamelogs-sync'

export const maxDuration = 120

export async function GET(req: Request) {
  return handleGamelogs(req, 'nba')
}
