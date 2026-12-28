'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { STAT_LABEL, type MarketStat } from '@/lib/kalshi/ladder'

export interface Rung {
  ticker: string
  label: string
  bid: number | null
  ask: number | null
  hits10: number | null
  games10: number
  /** Passes the LOCK rule right now. */
  safe: boolean
}
export interface PlayerBoard { player: string; stats: { stat: MarketStat; rungs: Rung[] }[] }

const cents = (p: number | null) => (p == null ? '—' : `${Math.round(p * 100)}¢`)
/** Nobody quoting one side, or more than 10¢ between them: the price isn't real yet. */
const thin = (r: Rung) => r.bid == null || r.ask == null || Math.round((r.ask - r.bid) * 100) > 10

function RungTile({ r }: { r: Rung }) {
  const faded = thin(r)
  return (
    <li
      title={`Buy YES at ${cents(r.ask)}, sell at ${cents(r.bid)}${r.safe ? '. Passes the LOCK rule.' : ''}`}
      className={[
        'relative flex flex-col items-center gap-0.5 overflow-hidden rounded-xl border px-2 py-2',
        r.safe ? 'border-[var(--color-lock)]/50 bg-[var(--color-lock)]/10' : 'border-white/[0.08] bg-white/[0.03]',
        faded ? 'opacity-50' : '',
      ].join(' ')}
    >
      <span className="text-xs font-semibold text-white/70">{r.label}</span>
      <span className={`font-mono text-lg font-bold tabular-nums ${r.safe ? 'text-[var(--color-lock)]' : 'text-white'}`}>{cents(r.ask)}</span>
      <span className="text-[11px] tabular-nums text-white/50">{r.hits10 == null ? 'no history' : `${r.hits10} of ${r.games10}`}</span>
      {/* The price as a bar: how likely the market thinks it is. */}
      <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] bg-white/[0.06]">
        <span className={`block h-full ${r.safe ? 'bg-[var(--color-lock)]' : 'bg-primary'}`} style={{ width: `${(r.ask ?? 0) * 100}%` }} />
      </span>
    </li>
  )
}

const chip = (active: boolean) =>
  `shrink-0 cursor-pointer rounded-full border px-3.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
    active ? 'border-primary/60 bg-primary/20 text-white' : 'border-white/10 text-white/60 hover:border-white/25 hover:text-white'}`

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** One game's Kalshi ladders, filtered instantly by stat and player. */
export function MarketLadders({ players }: { players: PlayerBoard[] }) {
  const stats = useMemo(() => {
    const found = new Set(players.flatMap((p) => p.stats.map((s) => s.stat)))
    return (Object.keys(STAT_LABEL) as MarketStat[]).filter((s) => found.has(s))
  }, [players])
  const [stat, setStat] = useState<MarketStat>('points')
  const [query, setQuery] = useState('')
  const active = stats.includes(stat) ? stat : stats[0]
  const shown = players
    .filter((p) => plain(p.player).includes(plain(query.trim())))
    .map((p) => ({ player: p.player, rungs: p.stats.find((s) => s.stat === active)?.rungs ?? [] }))
    .filter((p) => p.rungs.length > 0)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div role="group" aria-label="Stat" className="-mx-4 flex flex-1 gap-2 overflow-x-auto px-4 pb-1 scrollbar-none sm:mx-0 sm:flex-wrap sm:px-0">
          {stats.map((s) => (
            <button key={s} type="button" aria-pressed={active === s} onClick={() => setStat(s)} className={chip(active === s)}>{STAT_LABEL[s]}</button>
          ))}
        </div>
        <input
          type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a player" aria-label="Find a player"
          className="h-10 w-full rounded-full border border-white/10 bg-[var(--bg-surface)] px-4 text-base text-white placeholder:text-white/40 focus:border-primary/60 focus:outline-none sm:w-52 sm:text-sm"
        />
      </div>
      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/[0.12] px-5 py-8 text-center text-sm text-white/55">
          {query ? `No ${STAT_LABEL[active]?.toLowerCase() ?? ''} contracts for “${query}” in this game.` : 'No contracts for this stat yet.'}
        </p>
      ) : (
        <ul className="grid items-start gap-3 lg:grid-cols-2">
          {shown.map((p) => (
            <li key={p.player} className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4">
              <Link href={`/player/${encodeURIComponent(p.player)}`} className="font-semibold text-white underline-offset-4 hover:underline">{p.player}</Link>
              <ul className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2" aria-label={`${p.player}, ${STAT_LABEL[active]}`}>
                {p.rungs.map((r) => <RungTile key={r.ticker} r={r} />)}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
