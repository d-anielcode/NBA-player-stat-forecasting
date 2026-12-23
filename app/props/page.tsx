import { supabase } from '@/lib/supabase'
import { PropsTable } from '@/components/PropsTable'
import { loadLineupMap } from '@/lib/lineups'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import type { AltLine, Prop, PropWithAlts } from '@/types'

export const dynamic = 'force-dynamic'

async function getProps(): Promise<PropWithAlts[]> {
  const now = new Date().toISOString()

  // Fetch main props
  const allRows: Prop[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data, error } = await supabase
      .from('props')
      .select('*')
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .order('confidence_score', { ascending: false, nullsFirst: false })
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) { console.error('[props] Supabase error:', error.message); break }
    if (!data || data.length === 0) break
    allRows.push(...(data as Prop[]))
    if (data.length < PAGE) break
    from += PAGE
  }

  if (allRows.length === 0) return []

  // Deduplicate: same player + stat + line → keep highest confidence
  const bestMap = new Map<string, Prop>()
  for (const p of allRows) {
    const key = `${p.player_name}|${p.stat_type}|${p.line}|${p.direction}`
    const existing = bestMap.get(key)
    if (!existing || (p.confidence_score ?? 0) > (existing.confidence_score ?? 0)) {
      bestMap.set(key, p)
    }
  }
  const deduped = [...bestMap.values()]

  // Sort by tier first (LOCK > PLAY > FADE), then by score within tier
  const TIER_ORDER: Record<string, number> = { LOCK: 0, PLAY: 1, FADE: 2 }
  deduped.sort((a, b) => {
    const ta = TIER_ORDER[a.confidence_label ?? ''] ?? 4
    const tb = TIER_ORDER[b.confidence_label ?? ''] ?? 4
    if (ta !== tb) return ta - tb
    return (b.confidence_score ?? 0) - (a.confidence_score ?? 0)
  })

  // Fetch alt lines for these games — paginated to avoid 1000-row Supabase default limit
  const gameIds = [...new Set(allRows.map((p) => p.game_id).filter(Boolean))]
  const altRows: (AltLine & { player_name: string; stat_type: string; game_id: string })[] = []
  let altFrom = 0
  const ALT_PAGE = 1000
  while (true) {
    const { data: altPage } = await supabase
      .from('prop_alts')
      .select('*')
      .in('game_id', gameIds)
      .order('id')
      .range(altFrom, altFrom + ALT_PAGE - 1)
    if (!altPage || altPage.length === 0) break
    altRows.push(...(altPage as typeof altRows))
    if (altPage.length < ALT_PAGE) break
    altFrom += ALT_PAGE
  }

  return deduped.map((p) => ({
    ...p,
    altLines: altRows
      .filter((a) => a.player_name === p.player_name && a.stat_type === p.stat_type && a.direction === p.direction)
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
