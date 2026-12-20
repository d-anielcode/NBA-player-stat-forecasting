const ET = 'America/New_York'

/** YYYY-MM-DD of an instant in US Eastern time. */
export function etYmd(d: Date): string {
  return d.toLocaleDateString('en-CA', { timeZone: ET })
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
