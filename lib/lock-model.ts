// The LOCK probability model. Runtime twin of scripts/train_lock_model.py, which fits
// lib/lock-model.json and explains the method; lib/__tests__/lock-model.test.ts holds the
// two equal. Pure: no I/O, safe on client and server.
import weights from '@/lib/lock-model.json'
import type { StatType } from '@/types'

/** First game day whose LOCKs come from this model. Older LOCKs used the raw-score tiers. */
export const LOCK_MODEL_START = '2026-12-23'

/** A new LOCK needs at least this chance of hitting. */
export const LOCK_MIN_P = 0.75
/** A LOCK already on today's card stays until it drops below this, so picks don't flicker. */
export const LOCK_HOLD_P = 0.70
export const LOCKS_PER_DAY = 5
const LOCKS_PER_STAT = 2
/** Heavier than this isn't worth laying, however likely. */
export const LOCK_MIN_ODDS = -450
/** A price this much better than fair is a stale or mistyped quote, not a gift. */
const MAX_PRICE_GAP = 0.10

const DISPERSION = weights.dispersion as Record<string, number>
const COEF = weights.coef as Record<string, number>

export const LOCK_BACKTEST = weights.backtest

/** Games newest first, already limited to real appearances. */
export interface GameSample { value: number; minutes: number }

/** Drops cameos and keeps the 40 most recent games, the way the model was trained. */
export function toSamples(games: GameSample[]): GameSample[] {
  return games.filter((g) => g.minutes >= weights.min_minutes).slice(0, 40)
}

/** P(X > line) for a negative binomial with the given mean and variance mean + a·mean². */
export function probOver(line: number, mean: number, a: number): number {
  const r = 1 / a
  const m = Math.max(mean, 0.02)
  const q = m / (r + m)
  let pmf = Math.pow(1 - q, r)
  let cdf = 0
  for (let k = 0; k <= Math.floor(line); k++) {
    cdf += pmf
    pmf *= ((k + r) / (k + 1)) * q
  }
  return Math.min(1, Math.max(0, 1 - cdf))
}

/** The mean that prices `line` at `p` to go over: the market's own projection. */
export function marketMean(line: number, p: number, a: number): number | null {
  let lo = 0.02, hi = 90
  if (!(probOver(line, lo, a) < p && probOver(line, hi, a) > p)) return null
  for (let i = 0; i < 50; i++) {
    const mid = (lo + hi) / 2
    if (probOver(line, mid, a) < p) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

const avg = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length

/** Projection from recent games alone. Mirrors form() in the training script. */
export function formMean(games: GameSample[]): number {
  const v = games.map((g) => g.value)
  const last20 = games.slice(0, 20)
  const rate = last20.reduce((s, g) => s + g.value, 0) / last20.reduce((s, g) => s + g.minutes, 0)
  const minutes = avg(games.slice(0, 5).map((g) => g.minutes))
  return Math.max(0.05, 0.5 * avg(v.slice(0, 20)) + 0.3 * avg(v.slice(0, 40)) + 0.2 * rate * minutes)
}

const logit = (p: number) => {
  const c = Math.min(0.98, Math.max(0.02, p))
  return Math.log(c / (1 - c))
}

export interface LinePrice { p: number; fair: number; hits20: number; games20: number }

/**
 * Prices any line for one player and stat from the main two-sided line plus recent games.
 * Returns a function so the market projection is solved once per player and stat.
 */
export function linePricer(stat: StatType, mainLine: number, fairOver: number, samples: GameSample[]):
  ((line: number, side: 'over' | 'under') => LinePrice) | null {
  const a = DISPERSION[stat]
  if (a == null || samples.length < weights.min_games) return null
  const market = marketMean(mainLine, fairOver, a)
  if (market == null) return null
  const form = formMean(samples)
  return (line, side) => {
    const under = side === 'under' ? 1 : 0
    const flip = (x: number) => (under ? 1 - x : x)
    const fair = flip(probOver(line, market, a))
    const hits = samples.slice(0, 20).map((g) => (under ? g.value < line : g.value > line))
    const share = (n: number) => hits.slice(0, n).filter(Boolean).length / Math.min(n, hits.length)
    const z = weights.intercept
      + COEF.fair * logit(fair) + COEF.form * logit(flip(probOver(line, form, a)))
      + COEF.h20 * share(20) + COEF.h10 * share(10)
      + COEF.under * under + COEF[stat] + COEF[`${stat}_under`] * under
    return { p: 1 / (1 + Math.exp(-z)), fair, hits20: hits.filter(Boolean).length, games20: hits.length }
  }
}

/** Break-even probability of an American price. */
export const implied = (odds: number) => (odds < 0 ? -odds / (100 - odds) : 100 / (100 + odds))

export interface Offer {
  player: string        // canonical player key
  stat: StatType
  line: number
  side: 'over' | 'under'
  odds: number
}

export interface PricedOffer<T extends Offer> extends LinePrice { offer: T }

/** The two-sided line nearest even money, with the book margin removed. */
export function mainLine(offers: Offer[]): { line: number; fairOver: number } | null {
  const best = new Map<string, number>()
  for (const o of offers) {
    const k = `${o.line}|${o.side}`
    best.set(k, Math.min(best.get(k) ?? 1, implied(o.odds)))
  }
  let out: { line: number; fairOver: number } | null = null
  for (const line of new Set(offers.map((o) => o.line))) {
    const over = best.get(`${line}|over`), under = best.get(`${line}|under`)
    if (over == null || under == null) continue
    const total = over + under
    if (total < 0.97 || total > 1.12) continue
    const fairOver = over / total
    if (!out || Math.abs(fairOver - 0.5) < Math.abs(out.fairOver - 0.5)) out = { line, fairOver }
  }
  return out
}

export const offerKey = (o: Pick<Offer, 'player' | 'stat' | 'line' | 'side'>) => `${o.player}|${o.stat}|${o.line}|${o.side}`

/**
 * Chooses the day's LOCKs from every priced offer.
 *   held   offer keys already on today's card (kept while P >= LOCK_HOLD_P)
 *   locked LOCKs whose games have started: they use up the daily, stat and player caps
 */
export function selectLocks<T extends Offer>(
  offers: T[],
  samplesFor: (player: string, stat: StatType) => GameSample[],
  opts: { held?: Set<string>; locked?: Array<{ player: string; stat: string }>; blocked?: Set<string> } = {},
): PricedOffer<T>[] {
  const groups = new Map<string, T[]>()
  for (const o of offers) {
    if (opts.blocked?.has(o.player)) continue
    const k = `${o.player}|${o.stat}`
    groups.set(k, [...(groups.get(k) ?? []), o])
  }

  const held: PricedOffer<T>[] = [], fresh: PricedOffer<T>[] = []
  for (const group of groups.values()) {
    const main = mainLine(group)
    if (!main) continue
    const price = linePricer(group[0].stat, main.line, main.fairOver, toSamples(samplesFor(group[0].player, group[0].stat)))
    if (!price) continue
    const nearest = new Map<string, PricedOffer<T>>()
    for (const offer of group) {
      if (offer.line % 1 !== 0.5 || offer.odds < LOCK_MIN_ODDS) continue
      const priced = { ...price(offer.line, offer.side), offer }
      if (opts.held?.has(offerKey(offer))) {
        if (priced.p >= LOCK_HOLD_P) held.push(priced)
        continue
      }
      if (priced.p < LOCK_MIN_P || priced.fair > 0.92 || priced.fair - implied(offer.odds) > MAX_PRICE_GAP) continue
      // The hardest line that still clears the bar pays best for the same promise.
      const prev = nearest.get(offer.side)
      if (!prev || priced.fair < prev.fair) nearest.set(offer.side, priced)
    }
    fresh.push(...nearest.values())
  }

  const byValue = (a: PricedOffer<T>, b: PricedOffer<T>) => b.p / implied(b.offer.odds) - a.p / implied(a.offer.odds)
  const players = new Set((opts.locked ?? []).map((l) => l.player))
  const perStat = new Map<string, number>()
  for (const l of opts.locked ?? []) perStat.set(l.stat, (perStat.get(l.stat) ?? 0) + 1)
  const out: PricedOffer<T>[] = []
  for (const c of [...held.sort(byValue), ...fresh.sort(byValue)]) {
    if (out.length + (opts.locked?.length ?? 0) >= LOCKS_PER_DAY) break
    const { player, stat } = c.offer
    if (players.has(player) || (perStat.get(stat) ?? 0) >= LOCKS_PER_STAT) continue
    players.add(player)
    perStat.set(stat, (perStat.get(stat) ?? 0) + 1)
    out.push(c)
  }
  return out
}
