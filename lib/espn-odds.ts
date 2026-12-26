// ESPN scoreboard game odds (spread + total) for the enrich step.
//
// The undated scoreboard URL returns ESPN's "current day", which stays on the
// previous night's finished games (no odds) well into the next morning ET, and
// enrich also cached it for an hour. Result: 0 spreads loaded on most runs and a
// silently neutral spread/blowout factor. Always request explicit ET dates.
import { normalizeTeamAbbr } from '@/lib/team-abbr'

export interface GameOdds { spread: number; total: number | null }

interface ScoreboardJson {
  events?: Array<{
    competitions?: Array<{
      competitors?: Array<{ homeAway?: string; team?: { abbreviation?: string } }>
      odds?: Array<{ details?: string; overUnder?: number; spread?: number }>
    }>
  }>
}

function etYmd(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'America/New_York' }).replace(/-/g, '')
}

/** ET today and ET tomorrow (YYYYMMDD). Tomorrow covers late-night runs for the next slate. */
export function espnSlateDates(now: Date): [string, string] {
  const today = etYmd(now)
  const noonEt = new Date(Date.UTC(+today.slice(0, 4), +today.slice(4, 6) - 1, +today.slice(6, 8), 17))
  noonEt.setUTCDate(noonEt.getUTCDate() + 1)
  return [today, etYmd(noonEt)]
}

/** Builds `HOME|AWAY` and `AWAY|HOME` -> odds. Earlier scoreboards win on duplicate matchups. */
export function parseEspnSpreads(boards: ScoreboardJson[]): Map<string, GameOdds> {
  const map = new Map<string, GameOdds>()
  for (const data of boards) {
    for (const event of data.events ?? []) {
      for (const comp of event.competitions ?? []) {
        const home = normalizeTeamAbbr(comp.competitors?.find((c) => c.homeAway === 'home')?.team?.abbreviation)
        const away = normalizeTeamAbbr(comp.competitors?.find((c) => c.homeAway === 'away')?.team?.abbreviation)
        if (!home || !away || map.has(`${home}|${away}`)) continue

        const odds = comp.odds?.[0]
        if (!odds) continue
        const details = (odds.details ?? '').trim()
        let spread: number | null = null
        const m = details.match(/-?\d+(\.\d+)?/)
        if (m) spread = Math.abs(parseFloat(m[0]))
        else if (/^(even|pk|pick)/i.test(details)) spread = 0
        else if (typeof odds.spread === 'number') spread = Math.abs(odds.spread)
        if (spread == null || isNaN(spread)) continue

        const entry: GameOdds = { spread, total: odds.overUnder != null ? Number(odds.overUnder) : null }
        map.set(`${home}|${away}`, entry)
        map.set(`${away}|${home}`, entry)
      }
    }
  }
  return map
}

/** Fetch today's + tomorrow's (ET) spreads. Never throws; empty map on failure. */
export async function fetchEspnSpreads(now = new Date()): Promise<Map<string, GameOdds>> {
  const boards = await Promise.all(espnSlateDates(now).map(async (ymd) => {
    try {
      const res = await fetch(
        `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=${ymd}`,
        { cache: 'no-store' },
      )
      return res.ok ? (await res.json() as ScoreboardJson) : {}
    } catch {
      return {}
    }
  }))
  return parseEspnSpreads(boards)
}
