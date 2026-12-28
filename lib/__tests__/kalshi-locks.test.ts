import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, it, expect, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (f: unknown) => f, revalidateTag: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ supabase: {} }))

import { fetchStates, parseMarket, parseState, parseTicker, slateDay, type LiveMarket, type RawMarket } from '@/lib/kalshi/live'
import { chooseLocks, gradeRows, inWindow, lockPriced, lockRow, profitPer100, qualify, RULE, type LockCandidate } from '@/lib/kalshi/locks'
import { statusOf } from '@/lib/kalshi/locks-data'
import { formMean, probOver } from '@/lib/lock-model'
import weights from '@/lib/lock-model.json'
import type { LadderLog } from '@/lib/kalshi/ladder'

const raw = (o: Partial<RawMarket> = {}): RawMarket => ({
  ticker: 'KXNBAREB-26DEC25SASBKN-SASVWEMBANYAMA1-6', title: 'Victor Wembanyama: 6+ rebounds', floor_strike: 5.5,
  yes_bid_dollars: '0.9200', yes_ask_dollars: '0.9400', volume_fp: '120.50', occurrence_datetime: '2026-12-26T03:30:00Z', status: 'active', ...o,
})
const market = (o: Partial<LiveMarket> = {}): LiveMarket => ({ ...parseMarket(raw(), '2026-12-25T22:20:00Z')!, ...o })
const logs = (rebounds: number[], minutes = 32): LadderLog[] => rebounds.map((r, i) => ({
  game_date: new Date(Date.UTC(2026, 11, 24 - i)).toISOString().slice(0, 10), minutes,
  points: 20, rebounds: r, assists: 4, steals: 1, blocks: 2, fg3m: 1, pra: 24 + r,
}))
const steady = Array.from({ length: 40 }, (_, i) => 14 + (i % 4))

describe('reading Kalshi', () => {
  it('retries a dropped connection, not a refusal', async () => {
    const ok = { ok: true, json: async () => ({ markets: [raw({ ticker: 'a', result: 'yes' })] }) }
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(ok)
    vi.stubGlobal('fetch', fetchMock)
    try {
      expect((await fetchStates(['a'])).a.result).toBe('yes')
      expect(fetchMock).toHaveBeenCalledTimes(2)
      fetchMock.mockReset().mockResolvedValue({ ok: false, status: 404 })
      await expect(fetchStates(['a'])).rejects.toThrow('HTTP 404')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally { vi.unstubAllGlobals() }
  })
  it('parses a contract', () => {
    expect(parseMarket(raw(), 'now')).toMatchObject({
      player: 'Victor Wembanyama', stat: 'rebounds', strike: 6, game_date: '2026-12-25', away: 'SAS', home: 'BKN',
      yes_bid: 0.92, yes_ask: 0.94, volume: 120.5, tip: '2026-12-26T00:30:00.000Z',
    })
  })
  it('treats 0 and 1 as nobody quoting', () => {
    const m = parseMarket(raw({ yes_bid_dollars: '0.0000', yes_ask_dollars: '1.0000' }), 'now')
    expect([m?.yes_bid, m?.yes_ask]).toEqual([null, null])
  })
  it('skips other series, odd tickers and missing strikes', () => {
    expect(parseMarket(raw({ ticker: 'KXNFLREC-26DEC25SASBKN-X-6' }), 'now')).toBeNull()
    expect(parseMarket(raw({ ticker: 'KXNBAREB-26XXX25SASBKN-X-6' }), 'now')).toBeNull()
    expect(parseMarket(raw({ floor_strike: null }), 'now')).toBeNull()
  })
  it('splits short team codes', () => {
    expect(parseTicker('KXNBAPTS-26DEC25GSLA-X-1')).toEqual({ game_date: '2026-12-25', away: 'GS', home: 'LA' })
  })
  it('keeps a West Coast night on its own slate day until 3 AM ET', () => {
    expect(slateDay(new Date('2026-12-26T07:30:00Z'))).toBe('2026-12-25')
    expect(slateDay(new Date('2026-12-26T08:30:00Z'))).toBe('2026-12-26')
  })
  it('reads results, with a scalar settlement as void', () => {
    expect(parseState(raw({ result: 'yes', expiration_value: '11' }))).toMatchObject({ result: 'yes', final: 11 })
    expect(parseState(raw({ result: 'scalar', expiration_value: '0.63' }))).toMatchObject({ result: 'void', final: null })
    expect(parseState(raw({ result: '' })).result).toBeNull()
  })
})

describe('LOCK rule', () => {
  it('takes a steady player at a fair, tight price', () => {
    const c = qualify(market(), logs(steady))
    expect(c).toMatchObject({ price: 0.94, share40: 1, games: 40 })
    expect(c!.chance).toBeGreaterThan(0.93)
  })
  it('needs all of the last 10, 95% of the last 20 and of the last 40', () => {
    const miss = (...at: number[]) => logs(steady.map((v, i) => (at.includes(i) ? 3 : v)))
    expect(qualify(market(), miss(9))).toBeNull()
    expect(qualify(market(), miss(12))).not.toBeNull()
    expect(qualify(market(), miss(12, 13))).toBeNull()
    expect(qualify(market(), miss(12, 25))).not.toBeNull()
    expect(qualify(market(), miss(12, 25, 30))).toBeNull()
  })
  it('needs 20 real appearances; cameos don’t count', () => {
    expect(qualify(market(), logs(steady.slice(0, 19)))).toBeNull()
    expect(qualify(market(), logs(steady, 3))).toBeNull()
  })
  it('holds the price band, spread and stats', () => {
    expect(lockPriced(market({ yes_ask: RULE.minPrice, yes_bid: 0.88 }))).toBe(true)
    expect(lockPriced(market({ yes_ask: 0.89, yes_bid: 0.88 }))).toBe(false)
    expect(lockPriced(market({ yes_ask: 0.98, yes_bid: 0.96 }))).toBe(false)
    expect(lockPriced(market({ yes_ask: 0.94, yes_bid: 0.9 }))).toBe(true)
    expect(lockPriced(market({ yes_ask: 0.95, yes_bid: 0.9 }))).toBe(false)
    expect(lockPriced(market({ yes_bid: null }))).toBe(false)
    expect(lockPriced(market({ stat: 'three_pointers' }))).toBe(false)
  })
  it('passes when the market is more confident than the player’s own games', () => {
    const shaky = Array.from({ length: 40 }, () => 6)
    expect(qualify(market(), logs(shaky))).toBeNull()
  })
  it('matches the Python replay', () => {
    const cases = JSON.parse(readFileSync(join(__dirname, 'fixtures/kalshi-lock-cases.json'), 'utf8')) as
      { stat: string; strike: number; values: number[]; minutes: number[]; chance: number }[]
    for (const c of cases) {
      const games = c.values.map((value, i) => ({ value, minutes: c.minutes[i] })).reverse()
      expect(probOver(c.strike - 0.5, formMean(games), (weights.dispersion as Record<string, number>)[c.stat])).toBeCloseTo(c.chance, 4)
    }
  })
})

describe('choosing the day’s LOCKs', () => {
  const cand = (player: string, stat: LiveMarket['stat'], share40: number, chance = 0.96, strike = 4): LockCandidate => ({
    market: market({ ticker: `${player}-${stat}-${strike}`, player, stat, strike }), price: 0.94, fee: 0.004, chance, share40, games: 40,
  })
  it('steadiest first, one per player, two per stat, five a day', () => {
    const picks = chooseLocks([
      cand('A', 'rebounds', 0.95), cand('B', 'rebounds', 1), cand('C', 'rebounds', 0.975), cand('B', 'assists', 1, 0.95),
      cand('D', 'assists', 1), cand('E', 'assists', 1), cand('F', 'points', 1), cand('G', 'pra', 1),
    ])
    expect(picks).toHaveLength(5)
    expect(picks.map((p) => p.market.player).sort()).toEqual(['B', 'D', 'E', 'F', 'G'].sort())
  })
  it('counts LOCKs already saved', () => {
    const taken = [{ player: 'A', stat: 'rebounds' }, { player: 'Z', stat: 'rebounds' }]
    expect(chooseLocks([cand('A', 'assists', 1), cand('B', 'rebounds', 1), cand('C', 'points', 1)], taken).map((c) => c.market.player)).toEqual(['C'])
    expect(chooseLocks([cand('C', 'points', 1)], Array.from({ length: 5 }, (_, i) => ({ player: `${i}`, stat: 'x' })))).toEqual([])
  })
  it('only games in the next hours are saved', () => {
    const now = new Date('2026-12-25T22:20:00Z')
    expect(inWindow('2026-12-26T00:30:00Z', now)).toBe(true)
    expect(inWindow('2026-12-25T22:00:00Z', now)).toBe(false)
    expect(inWindow('2026-12-26T06:00:00Z', now)).toBe(false)
    expect(inWindow(null, now)).toBe(false)
  })
  it('saves a row the table accepts', () => {
    expect(lockRow(cand('B', 'rebounds', 1, 0.961234))).toEqual({
      ticker: 'B-rebounds-4', side: 'yes', player: 'B', stat: 'rebounds', strike: 4, game_date: '2026-12-25',
      tier: 'LOCK', kind: 'lock', model_p: 0.9612, price: 0.94, fee: 0.004, edge: 0.0172,
    })
  })
})

describe('grading', () => {
  const state = (result: 'yes' | 'no' | 'void' | null, tip: string | null = null) => ({ tip, yes_bid: null, yes_ask: null, result, final: null })
  it('pays wins, charges losses, leaves voids and open contracts out', () => {
    const open = ['a', 'b', 'c', 'd'].map((ticker, id) => ({ id, ticker, side: 'yes', price: '0.94', fee: '0.004' }))
    expect(gradeRows(open, { a: state('yes'), b: state('no'), c: state('void'), d: state(null) })).toEqual([
      { id: 0, result: 'yes', won: true, pnl: 0.056 }, { id: 1, result: 'no', won: false, pnl: -0.944 }, { id: 2, result: 'void', won: null, pnl: 0 },
    ])
  })
  it('a NO pick wins on no', () => {
    expect(gradeRows([{ id: 1, ticker: 'a', side: 'no', price: 0.6, fee: 0.02 }], { a: state('no') })[0].won).toBe(true)
  })
  it('card status follows the result, then the clock', () => {
    const now = new Date('2026-12-26T01:00:00Z'), row = { result: null, side: 'yes' as const }
    expect(statusOf(row, state('yes'), now)).toBe('won')
    expect(statusOf({ ...row, result: 'no' }, undefined, now)).toBe('lost')
    expect(statusOf(row, state('void'), now)).toBe('void')
    expect(statusOf(row, state(null, '2026-12-26T00:30:00Z'), now)).toBe('live')
    expect(statusOf(row, state(null, '2026-12-26T02:00:00Z'), now)).toBe('locked')
  })
  it('profit on $100', () => {
    expect(profitPer100(0.94)).toBeCloseTo(5.94, 1)
  })
})
