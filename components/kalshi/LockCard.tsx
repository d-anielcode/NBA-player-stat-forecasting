import type { ReactNode } from 'react'
import Link from 'next/link'
import SpotlightCard from '@/components/reactbits/SpotlightCard'
import { LastTen } from '@/components/kalshi/LastTen'
import { cents, pct0, team, tipTime } from '@/components/ModelPicks'
import { rungLabel } from '@/lib/kalshi/model-picks'
import { profitPer100 } from '@/lib/kalshi/locks'
import type { LockCardData, LockStatus } from '@/lib/kalshi/locks-data'

export const STATUS: Record<LockStatus, { label: string; tone: string; title: string }> = {
  preview: { label: 'Early look', tone: 'border-white/15 bg-white/[0.06] text-white/70', title: 'Qualifies right now. LOCKs are saved in the hours before tip, so this can still change.' },
  locked:  { label: 'LOCK', tone: 'border-[var(--color-lock)]/30 bg-[var(--color-lock)]/10 text-[var(--color-lock)]', title: 'Saved to the record at the price shown.' },
  live:    { label: 'In play', tone: 'border-[var(--color-play)]/30 bg-[var(--color-play)]/10 text-[var(--color-play)]', title: 'The game has started.' },
  won:     { label: 'Hit', tone: 'border-[var(--color-lock)]/40 bg-[var(--color-lock)]/20 text-[var(--color-lock)]', title: 'Settled yes on Kalshi.' },
  lost:    { label: 'Missed', tone: 'border-[var(--color-fade)]/40 bg-[var(--color-fade)]/15 text-[var(--color-fade)]', title: 'Settled no on Kalshi.' },
  void:    { label: 'Sat out', tone: 'border-white/15 bg-white/[0.06] text-white/60', title: 'The player didn’t play, so Kalshi settled at a fair price. Not counted.' },
}

const SERIES: Record<string, string> = { points: 'kxnbapts', rebounds: 'kxnbareb', assists: 'kxnbaast', three_pointers: 'kxnba3pt', pra: 'kxnbapra' }

const initials = (name: string) => name.split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w)).map((w) => w[0]).slice(0, 2).join('').toUpperCase()

export function Figure({ label, value, tone = 'text-white' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] text-white/50">{label}</dt>
      <dd className={`font-mono text-base font-bold tabular-nums ${tone}`}>{value}</dd>
    </div>
  )
}

export function CardShell({ status, children }: { status: LockStatus; children: ReactNode }) {
  return (
    <article data-reveal className="group relative h-full rounded-2xl focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-primary">
      <SpotlightCard
        className="!p-4 !rounded-2xl h-full flex flex-col gap-4 transition-transform duration-200 group-hover:-translate-y-0.5"
        style={{ ['--spotlight-card-surface' as string]: 'var(--bg-surface)' }}
        spotlightColor={status === 'lost' ? 'rgba(255, 71, 87, 0.8)' : status === 'preview' ? 'rgba(108, 92, 231, 0.9)' : 'rgba(0, 214, 143, 0.9)'}
        intensity={0.12}
        spotlightSize={240}
        flare={false}
      >
        {children}
      </SpotlightCard>
    </article>
  )
}

/** How the price has moved since saving, and the way to the contract. Nothing once it's over. */
export function CardFooter({ status, price, priceNow, series }: { status: LockStatus; price: number; priceNow: number | null; series?: string }) {
  if (status === 'won' || status === 'lost' || status === 'void') return null
  const moved = priceNow != null && status !== 'preview' ? Math.round((priceNow - price) * 100) : 0
  return (
    <div className="-mt-1 flex items-center justify-between gap-3 text-xs">
      <span className="text-white/50">
        {moved !== 0 && <>Now {cents(priceNow!)} <span className={moved > 0 ? 'text-[var(--color-lock)]' : 'text-[var(--color-fade)]'}>({moved > 0 ? '+' : '−'}{Math.abs(moved)})</span></>}
      </span>
      {series && (
        <a href={`https://kalshi.com/markets/${series}`} target="_blank" rel="noopener noreferrer"
          className="relative z-[3] -my-2 py-2 font-semibold text-[#A29BFE] hover:text-white">
          Find on Kalshi ↗
        </a>
      )}
    </div>
  )
}

/** One Kalshi LOCK. The whole card opens the player; the Kalshi link sits above it. */
export function LockCard({ card: c }: { card: LockCardData }) {
  const s = STATUS[c.status]
  const settled = c.status === 'won' || c.status === 'lost'
  return (
    <CardShell status={c.status}>
      <header className="flex items-center gap-3">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-primary/40 bg-gradient-to-br from-primary/40 to-primary/10 text-xs font-bold text-white">
          {initials(c.player)}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold text-white">
            <Link href={`/player/${encodeURIComponent(c.player)}`} className="outline-none after:absolute after:inset-0 after:z-[2] after:content-['']">{c.player}</Link>
          </h3>
          <p className="truncate text-xs text-white/55">
            {c.away && `${team(c.away)} @ ${team(c.home)}`}{c.tip && ` · ${tipTime(c.tip)}`}
          </p>
        </div>
        <span title={s.title} className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide ${s.tone}`}>{s.label}</span>
      </header>

      <div>
        <p className="text-2xl font-bold tracking-tight text-white">{rungLabel(c.stat, c.strike)}</p>
        <p className="mt-0.5 text-xs text-white/55">
          {settled && c.final != null
            ? <>Finished with <span className="font-semibold text-white">{c.final}</span></>
            : c.games40 > 0
              ? <>Cleared in <span className="font-semibold text-white">{c.hits40} of the last {c.games40}</span></>
              : 'Game history is loading'}
        </p>
      </div>

      <LastTen games={c.last10} strike={c.strike} />

      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3">
        <Figure label="Buy YES at" value={cents(c.price)} />
        <Figure label="Our estimate" value={pct0(Math.min(c.chance, 0.99))} tone="text-[var(--color-lock)]" />
        <Figure label="$100 wins" value={`$${profitPer100(c.price).toFixed(2)}`} />
      </dl>

      <CardFooter status={c.status} price={c.price} priceNow={c.priceNow} series={SERIES[c.stat]} />
    </CardShell>
  )
}
