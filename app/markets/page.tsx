import { supabase } from '@/lib/supabase'
import { loadLoggedPicks, loadTodayPicks, type ModelPickRow } from '@/lib/kalshi/model-picks-data'
import { shownRows, summarizeRecord, type ModelPick } from '@/lib/kalshi/model-picks'
import { MarketsHeader, MIN_RECORD_N, ModelPicksDisclosure, PickCard, TextLink } from '@/components/ModelPicks'
import { StatTile } from '@/components/layout/StatTile'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Prediction markets' }

export default async function MarketsHome() {
  const [picks, logged] = await Promise.all([
    loadTodayPicks(supabase).then((r) => r.visible)
      .catch((e: Error): ModelPick[] => { console.error('[markets] picks', e.message); return [] }),
    loadLoggedPicks(supabase)
      .catch((e: Error): ModelPickRow[] => { console.error('[markets] record', e.message); return [] }),
  ])
  const top = picks.slice(0, 6)
  const record = summarizeRecord(shownRows(logged))

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <MarketsHeader title="Today on Kalshi" description="Prizm's sportsbook model applied to today's Kalshi player-prop prices.">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatTile value={picks.length} label="Picks today" tone="primary" />
          <StatTile value={record.n} label="Graded so far" tone="neutral" />
          <StatTile value={record.n >= MIN_RECORD_N && record.winRate != null ? record.winRate * 100 : null} suffix="%" label="Win rate" hint={record.n < MIN_RECORD_N ? `Shown from ${MIN_RECORD_N} graded` : undefined} tone="neutral" />
          <StatTile value={record.n >= MIN_RECORD_N && record.roi != null ? record.roi * 100 : null} decimals={1} suffix="%" label="Return" hint={record.n < MIN_RECORD_N ? `Shown from ${MIN_RECORD_N} graded` : 'At the logged price plus fee'} tone={record.n < MIN_RECORD_N || record.roi == null ? 'neutral' : record.roi >= 0.02 ? 'lock' : record.roi <= -0.02 ? 'fade' : 'neutral'} />
        </div>
        <ModelPicksDisclosure />
      </MarketsHeader>

      <section className="mt-6">
        <h2 className="mb-3 text-lg font-bold text-white">Top model picks</h2>
        {top.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">
            No model picks match Kalshi rungs yet today. A pick needs a LOCK or PLAY sportsbook line that lands exactly on a
            Kalshi rung at a price below the model&apos;s number.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {top.map((p) => <PickCard key={`${p.ticker}|${p.side}`} p={p} />)}
          </div>
        )}
      </section>

      <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2">
        <TextLink href="/markets/feed">All of today&apos;s picks →</TextLink>
        <TextLink href="/markets/props">Kalshi ladders →</TextLink>
        <TextLink href="/markets/performance">Graded record →</TextLink>
        <TextLink href="/markets/edge">Is Kalshi priced right? →</TextLink>
      </div>
    </div>
  )
}
