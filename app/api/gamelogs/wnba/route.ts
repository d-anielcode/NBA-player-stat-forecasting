// /api/gamelogs/wnba — completed WNBA box scores from ESPN → wnba_player_game_logs.
// Same params as /api/gamelogs (?date= or ?days=). Replaces stats.nba.com for game logs,
// which times out from GitHub runners.
import { handleGamelogs } from '@/lib/gamelogs-sync'

export const maxDuration = 120

export async function GET(req: Request) {
  return handleGamelogs(req, 'wnba')
}
