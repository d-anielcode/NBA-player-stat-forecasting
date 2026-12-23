const ET = 'America/New_York'

/** YYYY-MM-DD of an instant in US Eastern time. */
export function etYmd(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: ET })
}

/**
 * UTC instants where an Eastern calendar day starts and ends (end exclusive).
 * A 7 PM ET winter tip is 00:00Z the next day, so filtering commence_time by
 * the UTC date drops most of a slate. Handles EST/EDT, including changeover days.
 */
export function etDayWindow(ymd: string): { start: string; end: string } {
  const midnight = (day: string) => {
    const edt = new Date(`${day}T04:00:00Z`)
    return etYmd(edt) === day ? edt : new Date(`${day}T05:00:00Z`)
  }
  const next = new Date(Date.parse(`${ymd}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  return { start: midnight(ymd).toISOString(), end: midnight(next).toISOString() }
}

/** True when a game is on the given Eastern day and hasn't tipped off yet. */
export function isUpcomingOn(commenceTime: string | null | undefined, ymd: string, now: Date = new Date()): boolean {
  if (!commenceTime) return false
  const tip = new Date(commenceTime)
  return Number.isFinite(tip.getTime()) && tip > now && etYmd(tip) === ymd
}

/** Whole minutes until the earliest tip that is still ahead, or null if none is. */
export function minutesToNextTip(commenceTimes: (string | null | undefined)[], now: Date): number | null {
  const ahead = commenceTimes
    .map((t) => (t ? Date.parse(t) - now.getTime() : NaN))
    .filter((ms) => ms > 0)
  return ahead.length > 0 ? Math.floor(Math.min(...ahead) / 60_000) : null
}

function dayNumber(ymd: string): number {
  return Math.round(Date.parse(`${ymd}T00:00:00Z`) / 86_400_000)
}

/**
 * Slate label for the home header ("Today's", "Tomorrow's" or "Dec 21's"),
 * based on the earliest tip-off, with both dates taken in Eastern time so a
 * UTC server clock can't shift late games onto the wrong day.
 */
export function getGameDay(commenceTimes: (string | null | undefined)[], now: Date = new Date()): string {
  const times = commenceTimes
    .map((t) => (t ? Date.parse(t) : NaN))
    .filter((t) => Number.isFinite(t))
  if (times.length === 0) return "Today's"

  const earliest = new Date(Math.min(...times))
  const diff = dayNumber(etYmd(earliest)) - dayNumber(etYmd(now))
  if (diff === 0) return "Today's"
  if (diff === 1) return "Tomorrow's"
  return earliest.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: ET }) + "'s"
}
