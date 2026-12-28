import { supabase } from '@/lib/supabase'
import { internalAuthHeaders } from '@/lib/api-auth'
import { logger } from '@/lib/logger'

export interface RouteStep {
  name: string
  path: string
  run: (req: Request) => Promise<Response>
  /** A failure is logged but the remaining steps still run. */
  optional?: boolean
}

/**
 * Run route handlers in order, in-process, stopping at the first required step
 * that fails. In-process because Vercel crons are only accurate to the hour (so
 * separate crons can run out of order) and a call to our own URL can hit deployment
 * protection. Every step gets a job_runs row, which /status shows.
 */
export async function runSteps(phase: string, gameDate: string, steps: RouteStep[]) {
  const runId = crypto.randomUUID()
  const done: Record<string, unknown>[] = []
  let ok = true
  for (const step of steps) {
    const started = new Date()
    let status: number | null = null
    let body: Record<string, unknown> = {}
    let error: string | null = null
    try {
      const res = await step.run(new Request(`http://internal${step.path}`, { headers: internalAuthHeaders() }))
      status = res.status
      body = await res.json()
      if (!res.ok || body.error) error = String(body.error ?? `HTTP ${status}`)
      else if (body.skipped === true) error = String(body.message ?? 'skipped')
    } catch (e) {
      error = e instanceof Error ? e.message : String(e)
    }
    // Some routes answer with whole tables; keep the counts, not the rows.
    const summary = Object.fromEntries(Object.entries(body).filter(([, v]) => JSON.stringify(v ?? null).length <= 1000))
    const { error: logErr } = await supabase.from('job_runs').insert({
      run_id: runId, phase, step: step.name, game_date: gameDate, source: 'vercel',
      status: error ? 'failed' : 'ok', started_at: started.toISOString(), finished_at: new Date().toISOString(),
      duration_ms: Date.now() - started.getTime(), http_status: status, summary, error,
    })
    if (logErr) logger.warn('[run-steps] job_runs insert failed', { error: logErr.message })
    done.push({ step: step.name, status, ...summary, error })
    if (error) {
      ok = false
      if (!step.optional) break
    }
  }
  return { ok, phase, gameDate, steps: done }
}
