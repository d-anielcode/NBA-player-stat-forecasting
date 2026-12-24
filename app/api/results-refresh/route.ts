// /api/results-refresh
//
// Last night's results in order: box scores, then everything graded from them.
// Runs from vercel.json at about 5 AM ET, after the last West Coast game, so the
// record is right in the morning even when GitHub starts the overnight run hours late.
import { NextResponse } from 'next/server'
import { requireCronAuth } from '@/lib/api-auth'
import { etYmd } from '@/lib/game-day'
import { runSteps } from '@/lib/run-steps'
import { GET as gamelogs } from '@/app/api/gamelogs/route'
import { GET as feedGrade } from '@/app/api/feed/grade/route'
import { GET as grade } from '@/app/api/grade/route'
import { GET as results } from '@/app/api/results/route'
import { GET as seasonstats } from '@/app/api/seasonstats/route'
import { GET as perfSnapshot } from '@/app/api/performance-snapshot/route'
import { GET as kalshiLocks } from '@/app/api/markets/model-picks/log/route'

export const maxDuration = 300

export async function GET(req: Request) {
  const authError = requireCronAuth(req)
  if (authError) return authError

  const yesterday = etYmd(new Date(Date.now() - 86_400_000))
  const result = await runSteps('results', yesterday, [
    { name: 'gamelogs',      path: '/api/gamelogs?days=3',            run: gamelogs },
    { name: 'grade',         path: `/api/grade?date=${yesterday}`,    run: grade },
    { name: 'feed_grade',    path: '/api/feed/grade',                 run: feedGrade, optional: true },
    { name: 'results',       path: '/api/results?force=true',         run: results, optional: true },
    { name: 'seasonstats',   path: '/api/seasonstats',                run: seasonstats, optional: true },
    { name: 'perf_snapshot', path: '/api/performance-snapshot',       run: perfSnapshot, optional: true },
    { name: 'kalshi_locks',  path: '/api/markets/model-picks/log',    run: kalshiLocks, optional: true },
  ])
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
