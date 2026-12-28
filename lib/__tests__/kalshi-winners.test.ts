import { readFileSync } from 'fs'
import { join } from 'path'
import { beforeEach, describe, it, expect, vi } from 'vitest'

const db = vi.hoisted(() => ({ saved: [] as Record<string, unknown>[], options: undefined as unknown }))
vi.mock('next/cache', () => ({ unstable_cache: (f: unknown) => f, revalidateTag: vi.fn() }))
vi.mock('@/lib/api-auth', () => ({ requireCronAuth: () => null }))
vi.mock('@/lib/supabase', () => {
  // Every filter returns the same empty result; upserts are kept.
  const query: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) }
  for (const f of ['select', 'is', 'eq', 'in', 'order', 'limit', 'range']) query[f] = () => query
  query.upsert = async (rows: Record<string, unknown>[], options: unknown) => { db.saved.push(...rows); db.options = options; return { error: null } }
  return { supabase: { from: () => query } }
})

import { GET } from '@/app/api/markets/model-picks/log/route'
import { fetchWinners, parseWinner, type RawMarket, type WinnerMarket } from '@/lib/kalshi/live'
import { getWinnerBoard } from '@/lib/kalshi/winners-data'
import { isHeavyFavourite, topFavourite, WINNER_RULE, winnerRow } from '@/lib/kalshi/winners'

/** Kalshi lists tip-off plus three hours. */
const listed = (tip: number) => new Date(tip + 3 * 3_600_000).toISOString()
const NOW = new Date('2026-12-28T23:06:00Z')
const raw = (o: Partial<RawMarket> = {}): RawMarket => ({
  ticker: 'KXNBAGAME-26DEC28UTAOKC-OKC', title: 'Oklahoma City wins', yes_bid_dollars: '0.9100', yes_ask_dollars: '0.9200',
  occurrence_datetime: listed(NOW.getTime() + 2 * 3_600_000), status: 'active', ...o,
})
const market = (o: Partial<WinnerMarket> = {}): WinnerMarket => ({ ...parseWinner(raw())!, ...o })
const kalshiReturns = (markets: RawMarket[]) => vi.stubGlobal('fetch', vi.fn(async (url: string) =>
  ({ ok: true, json: async () => ({ markets: url.includes('series_ticker=KXNBAGAME') ? markets : [] }) })))

describe('reading winner contracts', () => {
  it('parses a team to win', () => {
    expect(market()).toEqual({
      ticker: 'KXNBAGAME-26DEC28UTAOKC-OKC', team: 'OKC', away: 'UTA', home: 'OKC', game_date: '2026-12-28',
      tip: '2026-12-29T01:06:00.000Z', yes_bid: 0.91, yes_ask: 0.92,
    })
  })
  it('skips other series and teams it doesn’t know', () => {
    expect(parseWinner(raw({ ticker: 'KXNBASPREAD-26DEC28UTAOKC-OKC9' }))).toBeNull()
    expect(parseWinner(raw({ ticker: 'KXNBAGAME-27FEB14EASWES-EAS' }))).toBeNull()
  })
  it('takes the first day with games, not every listed one', async () => {
    kalshiReturns([raw(), raw({ ticker: 'KXNBAGAME-26DEC30NOPDET-DET' }), raw({ ticker: 'KXNBAGAME-26DEC27NOPDET-DET' })])
    try {
      const s = await fetchWinners(NOW)
      expect([s.date, s.markets.map((m) => m.team)]).toEqual(['2026-12-28', ['OKC']])
    } finally { vi.unstubAllGlobals() }
  })
})

describe('winner rule', () => {
  it('holds the price band and spread', () => {
    expect(isHeavyFavourite(market())).toBe(true)
    expect(isHeavyFavourite(market({ yes_ask: 0.90, yes_bid: 0.86 }))).toBe(true)
    expect(isHeavyFavourite(market({ yes_ask: 0.90, yes_bid: 0.85 }))).toBe(false)
    expect(isHeavyFavourite(market({ yes_ask: 0.89, yes_bid: 0.88 }))).toBe(false)
    expect(isHeavyFavourite(market({ yes_ask: 0.97, yes_bid: 0.96 }))).toBe(true)
    expect(isHeavyFavourite(market({ yes_ask: 0.98, yes_bid: 0.97 }))).toBe(false)
    expect(isHeavyFavourite(market({ yes_bid: null }))).toBe(false)
  })
  it('uses the same numbers as the Python replay', () => {
    const py = readFileSync(join(__dirname, '../../scripts/nba_games/winners_backtest.py'), 'utf8')
    const line = /^MIN_PRICE, MAX_PRICE, MAX_SPREAD, WINDOW_HOURS = (.+)$/m.exec(py)![1]
    expect(line.split(',').map(Number)).toEqual([WINNER_RULE.minPrice, WINNER_RULE.maxPrice, WINNER_RULE.maxSpread, WINNER_RULE.windowHours])
  })
  it('saves the price as the chance, claiming no edge', () => {
    expect(winnerRow(market())).toEqual({
      ticker: 'KXNBAGAME-26DEC28UTAOKC-OKC', side: 'yes', player: 'Oklahoma City Thunder', stat: 'winner', strike: 1, game_date: '2026-12-28',
      tier: 'WINNER', kind: 'winner', model_p: 0.92, price: 0.92, fee: 0.005152, edge: -0.0052,
    })
  })
  it('finds the closest team when nobody qualifies', () => {
    expect(topFavourite([market({ team: 'DET', yes_bid: 0.6 }), market({ team: 'SAS', yes_bid: 0.7 }), market({ yes_bid: null })])?.team).toBe('SAS')
    expect(topFavourite([])).toBeNull()
  })
})

describe('saving and showing', () => {
  beforeEach(() => { db.saved = []; vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); return () => { vi.useRealTimers(); vi.unstubAllGlobals() } })
  const at = (hours: number, ticker: string, ask = '0.9200') =>
    raw({ ticker, yes_ask_dollars: ask, occurrence_datetime: listed(NOW.getTime() + hours * 3_600_000) })

  it('saves only qualifying teams within three hours of tip, first price kept', async () => {
    kalshiReturns([
      at(2, 'KXNBAGAME-26DEC28UTAOKC-OKC'), at(2, 'KXNBAGAME-26DEC28UTAOKC-UTA', '0.1000'),
      at(3.5, 'KXNBAGAME-26DEC28SACSAS-SAS'), at(-0.5, 'KXNBAGAME-26DEC28WASDET-DET'),
    ])
    const res = await GET(new Request('http://x'))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ winner_markets: 4, winners_qualifying: 1 })
    expect(db.saved.map((r) => r.player)).toEqual(['Oklahoma City Thunder'])
    expect(db.options).toEqual({ onConflict: 'ticker,side', ignoreDuplicates: true })
  })
  it('shows an early look before saving, never a started game', async () => {
    kalshiReturns([at(5, 'KXNBAGAME-26DEC28SACSAS-SAS'), at(-0.5, 'KXNBAGAME-26DEC28WASDET-DET')])
    const b = await getWinnerBoard(NOW)
    expect(b.cards).toMatchObject([{ team: 'San Antonio Spurs', status: 'preview', price: 0.92 }])
    expect(b.closest).toBeNull()
  })
  it('names the closest team when there is none, and says when Kalshi is down', async () => {
    kalshiReturns([at(5, 'KXNBAGAME-26DEC28SACSAS-SAS', '0.7100')])
    expect(await getWinnerBoard(NOW)).toMatchObject({ live: true, cards: [], closest: { team: 'San Antonio Spurs', price: 0.71 } })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404 })))
    expect(await getWinnerBoard(NOW)).toMatchObject({ live: false, cards: [], closest: null })
  })
})
