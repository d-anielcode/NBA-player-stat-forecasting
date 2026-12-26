import { supabase } from '@/lib/supabase'
import type { Prop } from '@/types'
import ResultsHistory from '@/components/ResultsHistory'
import { ConfidenceExplainer } from '@/components/ConfidenceExplainer'
import { HomeContent } from '@/components/HomeContent'
import { loadLineupMap } from '@/lib/lineups'
import { getGameDay } from '@/lib/game-day'
import { uniqueProps } from '@/lib/dedup'

export const revalidate = 0
export const metadata = { title: 'Sportsbook picks' }

interface GameInfo {
  game_id: string
  home_team: string | null
  away_team: string | null
  commence_time: string | null
  prop_count: number
}

interface ResultRow {
  date: string
  confidence_label: string
  total: number
  hits: number
  hit_rate: number
}

async function getResults(): Promise<ResultRow[]> {
  const { data } = await supabase
    .from('prop_results')
    .select('*')
    .order('date', { ascending: false })
    .limit(56)
  return (data ?? []) as ResultRow[]
}

async function getData(): Promise<{ games: GameInfo[]; allProps: Prop[]; stale: boolean }> {
  const now = new Date().toISOString()

  // Helper to paginate a query
  async function fetchProps(futureOnly: boolean): Promise<Prop[]> {
    const rows: Prop[] = []
    let from = 0
    const PAGE = 1000
    while (true) {
      let q = supabase
        .from('props')
        .select('id, player_name, game_id, stat_type, line, direction, odds, confidence_score, confidence_label, commence_time, home_team, away_team')
        .order('confidence_score', { ascending: false, nullsFirst: false })
        .order('id')
        .range(from, from + PAGE - 1)
      if (futureOnly) q = q.or(`commence_time.is.null,commence_time.gt.${now}`)
      const { data, error } = await q
      if (error) { console.error('[home] Supabase error:', error.message); break }
      if (!data || data.length === 0) break
      rows.push(...(data as unknown as Prop[]))
      if (data.length < PAGE) break
      from += PAGE
    }
    return rows
  }

  // First try: only upcoming games (normal case)
  let allRows = await fetchProps(true)
  let stale = false

  // Fallback: if table is empty or all games have started, show whatever is cached
  // This prevents a blank slate during the window between midnight and the morning cron
  if (allRows.length === 0) {
    allRows = await fetchProps(false)
    stale = true
    if (allRows.length > 0) {
      console.log('[home] No upcoming props found — showing stale cache as fallback')
    }
  }

  const deduped = uniqueProps(allRows)

  // Group props by game_id
  const gameMap = new Map<string, GameInfo>()
  for (const prop of allRows) {
    if (!gameMap.has(prop.game_id)) {
      gameMap.set(prop.game_id, {
        game_id: prop.game_id,
        home_team: prop.home_team ?? null,
        away_team: prop.away_team ?? null,
        commence_time: prop.commence_time ?? null,
        prop_count: 0,
      })
    }
    // Prefer props that have team info
    const g = gameMap.get(prop.game_id)!
    if (!g.home_team && prop.home_team) g.home_team = prop.home_team
    if (!g.away_team && prop.away_team) g.away_team = prop.away_team
    if (!g.commence_time && prop.commence_time) g.commence_time = prop.commence_time
  }

  // Count deduped props per game
  for (const prop of deduped) {
    const g = gameMap.get(prop.game_id)
    if (g) g.prop_count++
  }

  // Filter to upcoming only when not in stale mode, sort by commence_time
  const games = [...gameMap.values()]
    .filter((g) => stale || g.commence_time == null || new Date(g.commence_time) > new Date())
    .sort((a, b) => {
      if (!a.commence_time) return 1
      if (!b.commence_time) return -1
      return new Date(a.commence_time).getTime() - new Date(b.commence_time).getTime()
    })

  return { games, allProps: deduped, stale }
}

export default async function SportsbookHome() {
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [{ games, allProps, stale }, results, lineupMap] = await Promise.all([
    getData(),
    getResults(),
    loadLineupMap(supabase, todayET),
  ])
  const gameDay = getGameDay(games.map((g) => g.commence_time))

  const propSummaries = allProps.map((p) => ({
    player_name: p.player_name,
    stat_type: p.stat_type,
    line: p.line,
    odds: p.odds ?? null,
    direction: p.direction as 'over' | 'under',
    confidence_score: p.confidence_score ?? null,
    confidence_label: p.confidence_label ?? null,
    game_id: p.game_id,
  }))

  return (
    <>
      <HomeContent games={games} allProps={propSummaries} stale={stale} gameDay={gameDay} lineupMap={lineupMap} />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 pb-10 flex flex-col gap-8">
        <ConfidenceExplainer />
        {results.length > 0 && <ResultsHistory results={results} />}
      </div>
    </>
  )
}
