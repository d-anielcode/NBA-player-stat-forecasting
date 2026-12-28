// /api/slate-refresh
//
// One ordered refresh of tonight's card: Kalshi LOCKs, lineups, lines, scores, picks, then
// the history snapshot that grading reads. A line refresh can never leave unscored
// props on the site, which separate crons at fixed times could.
//
//   ?before=180  only run when a game tips within that many minutes (the pre-tip crons)
//
// Scheduled from vercel.json because GitHub runs a "*/30" workflow only a few times
// a day, which made the pre-tip refresh miss most slates.
import { NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { requireCronAuth } from '@/lib/api-auth'
import { etYmd, minutesToNextTip } from '@/lib/game-day'
import { runSteps } from '@/lib/run-steps'
import { GET as lineups } from '@/app/api/lineups/fetch/route'
import { GET as props } from '@/app/api/props/route'
import { GET as enrich } from '@/app/api/enrich/route'
import { GET as parlay } from '@/app/api/feed/generate/parlay/route'
import { GET as snapshot } from '@/app/api/props/snapshot/route'
import { GET as kalshiLocks } from '@/app/api/markets/model-picks/log/route'

export const maxDuration = 300

export async function GET(req: Request) {
  const authError = requireCronAuth(req)
  if (authError) return authError

  const before = Number(new URL(req.url).searchParams.get('before') ?? 0)
  const now = new Date()

  if (before > 0) {
    const { data, error } = await supabase
      .from('props').select('commence_time')
      .gt('commence_time', now.toISOString())
      .order('commence_time').limit(1)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    const minutes = minutesToNextTip((data ?? []).map((r) => r.commence_time as string), now)
    if (minutes === null || minutes > before) {
      return NextResponse.json({ skipped: true, reason: `no tip in the next ${before} min`, minutesToNextTip: minutes })
    }
  }

  const result = await runSteps(before > 0 ? 'pretip' : 'refresh', etYmd(now), [
    // First because it needs none of the steps below: a sportsbook outage can't cost the day its Kalshi LOCKs.
    { name: 'kalshi_locks', path: '/api/markets/model-picks/log', run: kalshiLocks, optional: true },
    { name: 'lineups',  path: '/api/lineups/fetch',        run: lineups, optional: true },
    { name: 'props',    path: '/api/props?refresh=true',   run: props },
    { name: 'enrich',   path: '/api/enrich?force=true',    run: enrich },
    { name: 'parlay',   path: '/api/feed/generate/parlay', run: parlay, optional: true },
    { name: 'snapshot', path: '/api/props/snapshot',       run: snapshot },
  ])
  return NextResponse.json(result, { status: result.ok ? 200 : 500 })
}
