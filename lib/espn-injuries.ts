import { normalizePlayerName } from '@/lib/lineups'

export type InjuryStatus = 'active' | 'questionable' | 'doubtful' | 'out'
export interface EspnInjury { playerName: string; status: InjuryStatus }

interface EspnInjuryFeed {
  injuries?: Array<{
    injuries?: Array<{ status?: string; athlete?: { displayName?: string } }>
  }>
}

/** ESPN groups injuries by team: { injuries: [{ displayName: team, injuries: [...] }] }. */
export function parseEspnInjuries(feed: EspnInjuryFeed): Map<string, EspnInjury> {
  const map = new Map<string, EspnInjury>()
  for (const team of feed.injuries ?? []) {
    for (const item of team.injuries ?? []) {
      const name = item.athlete?.displayName?.trim()
      const raw = (item.status ?? '').toLowerCase()
      if (!name) continue
      // "Day-To-Day" usually plays, so it isn't treated as an injury.
      const status = raw.startsWith('out') || raw.includes('suspen') ? 'out'
        : raw.includes('doubtful') ? 'doubtful'
        : raw.includes('question') ? 'questionable' : null
      if (status) map.set(normalizePlayerName(name), { playerName: name, status })
    }
  }
  return map
}

/** Tonight's injury report. An empty map when ESPN can't be reached: everyone counts as active. */
export async function fetchEspnInjuries(): Promise<Map<string, EspnInjury>> {
  try {
    const res = await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/injuries', { cache: 'no-store' })
    return res.ok ? parseEspnInjuries(await res.json() as EspnInjuryFeed) : new Map()
  } catch {
    return new Map()
  }
}
