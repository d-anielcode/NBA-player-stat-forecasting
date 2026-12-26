import { supabase, paginatedSelect } from '@/lib/supabase'
import { uniqueProps } from '@/lib/dedup'
import { PropsTable } from '@/components/PropsTable'
import { loadLineupMap } from '@/lib/lineups'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import type { AltLine, Prop, PropWithAlts } from '@/types'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'All props' }

// Only what the table shows: every column of ~1,800 props made this page 11 MB.
const COLUMNS = 'id, player_name, game_id, stat_type, line, direction, odds, sportsbook, opening_line, '
  + 'confidence_score, confidence_label, confidence_reason, prev_confidence_score, home_team, away_team'

async function getProps(): Promise<PropWithAlts[]> {
  const now = new Date().toISOString()

  // Fetch main props
  const allRows: Prop[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data, error } = await supabase
      .from('props')
      .select(COLUMNS)
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .order('confidence_score', { ascending: false, nullsFirst: false })
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) { console.error('[props] Supabase error:', error.message); break }
    if (!data || data.length === 0) break
    allRows.push(...(data as unknown as Prop[]))
    if (data.length < PAGE) break
    from += PAGE
  }

  if (allRows.length === 0) return []

  const deduped = uniqueProps(allRows)

  // Fetch alt lines for these games — paginated to avoid 1000-row Supabase default limit
  const gameIds = [...new Set(allRows.map((p) => p.game_id).filter(Boolean))]
  const altsByProp = new Map<string, AltLine[]>()
  const altRows = await paginatedSelect<AltLine & { player_name: string; stat_type: string }>(
    (from, to) => supabase
      .from('prop_alts')
      .select('player_name, stat_type, line, direction, odds')
      .in('game_id', gameIds)
      .order('id')
      .range(from, to),
    { context: 'props page: alternate lines' },
  ).catch(() => [])
  for (const { player_name, stat_type, ...alt } of altRows) {
    const key = `${player_name}|${stat_type}|${alt.direction}`
    altsByProp.set(key, [...(altsByProp.get(key) ?? []), alt])
  }

  return deduped.map((p) => ({
    ...p,
    altLines: (altsByProp.get(`${p.player_name}|${p.stat_type}|${p.direction}`) ?? [])
      .filter((a) => a.line !== p.line)
      .sort((a, b) => a.line - b.line),
  }))
}

export default async function PropsPage({
  searchParams,
}: {
  searchParams: Promise<{ search?: string }>
}) {
  const { search } = await searchParams
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [props, lineupMap] = await Promise.all([
    getProps(),
    loadLineupMap(supabase, todayET),
  ])

  const lock = props.filter((p) => p.confidence_label === 'LOCK').length
  const play = props.filter((p) => p.confidence_label === 'PLAY').length
  const fade = props.filter((p) => p.confidence_label === 'FADE').length

  const gameCount = new Set(props.map((p) => p.game_id).filter(Boolean)).size

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">
      <PageHero
        eyebrow="Every line, scored"
        title="All Props"
        description={<>{props.length} props across {gameCount} {gameCount === 1 ? 'game' : 'games'}. Tap a row with alternate lines to compare them; tap a name for the player page.</>}
      >
        <div className="grid grid-cols-3 gap-2 sm:gap-3 max-w-xl">
          <StatTile value={lock} label="LOCK" hint={<span className="hidden sm:inline">Strongest picks</span>} tone="lock" />
          <StatTile value={play} label="PLAY" hint={<span className="hidden sm:inline">Picks</span>} tone="play" />
          <StatTile value={fade} label="FADE" hint={<span className="hidden sm:inline">Scored, not picked</span>} tone="fade" />
        </div>
      </PageHero>

      <PropsTable props={props} initialSearch={search ?? ''} lineupMap={lineupMap} />
    </div>
  )
}
