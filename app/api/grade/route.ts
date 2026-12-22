// /api/grade — grades NBA props (prop_history + player_game_logs -> prop_grades).
// League-agnostic implementation lives in lib/grade.ts; this binds it to NBA.
// After a successful grade it also clears old confidence_reason text from
// prop_history to keep the database under the free-tier size limit.
import { gradeLeague, pruneOldReasons, GRADE_CONFIGS } from '@/lib/grade'
import { expireResultsCache } from '@/lib/cache-tags'

export const maxDuration = 120

async function gradeAndPrune(req: Request) {
  const res = await gradeLeague(req, GRADE_CONFIGS.nba)
  if (res.ok) {
    expireResultsCache()
    const pruned = await pruneOldReasons(GRADE_CONFIGS.nba.historyTable)
    console.log(`[/api/grade] pruned confidence_reason on ${pruned ?? 'error'} old prop_history rows`)
  }
  return res
}

export async function POST(req: Request) {
  return gradeAndPrune(req)
}
export async function GET(req: Request) {
  return gradeAndPrune(req)
}
