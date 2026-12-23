// Turns scored props + priced alternate lines into the day's LOCKs (lib/lock-model.ts).
// Pure: /api/enrich does the reading and writing.
import { createHash } from 'crypto'
import { normalizePlayerName } from '@/lib/lineups'
import { etYmd } from '@/lib/game-day'
import { LOCK_MIN_P, offerKey, selectLocks, type GameSample, type Offer, type PricedOffer } from '@/lib/lock-model'
import type { GameLog } from '@/lib/confidence'
import type { Direction, Prop, StatType } from '@/types'

/** score_factors.source on LOCK rows added from an alternate line; enrich replaces them each run. */
export const LOCK_ALT_SOURCE = 'lock_alt'

export interface AltOffer {
  player_name: string
  stat_type: string
  line: number
  direction: string
  odds: number | null
  sportsbook: string | null
  commence_time: string | null
}

/** Today's LOCK rows already saved to prop_history. */
export interface SavedLock extends AltOffer { id: string; confidence_score: number | null }

const LOG_FIELD: Record<StatType, keyof GameLog> = {
  points: 'points', rebounds: 'rebounds', assists: 'assists', steals: 'steals', blocks: 'blocks', three_pointers: 'fg3m', pra: 'pra',
}
const STAT_NOUN: Record<StatType, string> = {
  points: 'points', rebounds: 'rebounds', assists: 'assists', steals: 'steals', blocks: 'blocks', three_pointers: 'threes', pra: 'pts+reb+ast',
}

/** The same pick gets the same id on every run, so prop_history holds it once. */
function lockId(day: string, o: Offer): string {
  const h = createHash('sha1').update(`lock|${day}|${offerKey(o)}`).digest('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

type Row = Prop & { score_factors?: unknown }
type LockOffer = Offer & { row?: Row; book: string | null }

function lockReason(name: string, pick: PricedOffer<LockOffer>): string {
  const { offer: o, p, hits20, games20 } = pick
  return `${name} has gone ${o.side} ${o.line} ${STAT_NOUN[o.stat]} in ${hits20} of their last ${games20} games. `
    + `LOCK model: ${Math.round(p * 100)}% to hit, from the market's own line and recent form.`
}

export function applyLocks<T extends Row>(input: {
  scored: T[]
  alts: AltOffer[]
  saved: SavedLock[]
  logs: Map<string, GameLog[]>
  blocked: Set<string>
  now?: Date
}): { rows: T[]; locks: number; dropped: string[] } {
  const now = (input.now ?? new Date()).getTime()
  const upcoming = (t?: string | null) => !!t && Date.parse(t) > now
  // The old score tiers no longer make LOCKs.
  const rows = input.scored.map((r) => (r.confidence_label === 'LOCK'
    ? { ...r, confidence_label: 'PLAY' as const, risk_tier: 'LOW_RISK' as const } : r))

  const byDay = new Map<string, LockOffer[]>()
  const template = new Map<string, T>()
  const add = (o: AltOffer, row?: T) => {
    if (o.odds == null || !upcoming(o.commence_time)) return
    const player = normalizePlayerName(o.player_name)
    const day = etYmd(new Date(o.commence_time!))
    const offer: LockOffer = {
      player, stat: o.stat_type as StatType, line: Number(o.line), side: o.direction as Direction, odds: Number(o.odds), book: o.sportsbook, row,
    }
    byDay.set(day, [...(byDay.get(day) ?? []), offer])
  }
  for (const r of rows) {
    template.set(`${normalizePlayerName(r.player_name)}|${r.game_id}`, r)
    template.set(normalizePlayerName(r.player_name), r)
    add({ ...r, odds: r.odds ?? null, sportsbook: r.sportsbook ?? null, commence_time: r.commence_time ?? null }, r)
  }
  for (const a of input.alts) add(a)

  const samples = (player: string, stat: StatType): GameSample[] =>
    (input.logs.get(player) ?? []).map((g) => ({ value: Number(g[LOG_FIELD[stat]] ?? 0), minutes: g.minutes }))

  const chosen = new Map<string, Partial<Row>>()
  const added: T[] = []
  const keep = new Set<string>()
  for (const [day, offers] of byDay) {
    const today = input.saved.filter((s) => s.commence_time && etYmd(new Date(s.commence_time)) === day)
    const key = (s: SavedLock) => offerKey({ player: normalizePlayerName(s.player_name), stat: s.stat_type as StatType, line: Number(s.line), side: s.direction as Direction })
    // Held means the last run rated it a full LOCK, so a pick can dip for one run but not
    // sit below the bar all day, and LOCKs from the old score tiers aren't carried over.
    const held = today.filter((s) => upcoming(s.commence_time) && Number(s.confidence_score ?? 0) >= LOCK_MIN_P * 100)
    const known = new Set(offers.map(offerKey))
    // A held line the books have since pulled is still judged, at the price it was saved with.
    for (const s of held) if (!known.has(key(s)) && template.has(normalizePlayerName(s.player_name))) add(s)

    const picks = selectLocks(byDay.get(day)!, samples, {
      held: new Set(held.map(key)),
      locked: today.filter((s) => !upcoming(s.commence_time)).map((s) => ({ player: normalizePlayerName(s.player_name), stat: s.stat_type })),
      blocked: input.blocked,
    })
    const seen = new Set<string>()
    for (const pick of picks) {
      const o = pick.offer
      if (seen.has(offerKey(o))) continue
      seen.add(offerKey(o))
      const base = o.row ?? template.get(o.player)!
      const verdict: Partial<Row> = {
        confidence_score: Math.round(pick.p * 100),
        confidence_label: 'LOCK',
        risk_tier: 'PRIME',
        confidence_reason: lockReason(base.player_name, pick),
      }
      const id = o.row?.id ?? lockId(day, o)
      keep.add(id)
      if (o.row?.id) { chosen.set(o.row.id, verdict); continue }
      added.push({
        ...(base as T), ...verdict, id, stat_type: o.stat, line: o.line, direction: o.side, odds: o.odds,
        sportsbook: o.book ?? undefined, opening_line: o.line, prev_confidence_score: null, score_factors: { source: LOCK_ALT_SOURCE },
      })
    }
  }

  const scoredIds = new Set(rows.map((r) => r.id))
  return {
    rows: [...rows.map((r) => (r.id && chosen.has(r.id) ? { ...r, ...chosen.get(r.id) } : r)), ...added],
    locks: keep.size,
    // Saved LOCKs for games still ahead that didn't survive this run. Rows scored in this
    // run are rewritten with their new label anyway.
    dropped: input.saved.filter((s) => upcoming(s.commence_time) && !keep.has(s.id) && !scoredIds.has(s.id)).map((s) => s.id),
  }
}
