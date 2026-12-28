import type { ReactNode } from 'react'
import Link from 'next/link'
import { PageHero } from '@/components/layout/PageHero'
import { normalizeTeamAbbr } from '@/lib/team-abbr'

export const cents = (p: number) => `${Math.round(p * 100)}¢`
export const pct0 = (p: number) => `${Math.round(p * 100)}%`
export const signedPct = (v: number) => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`
export const team = (t: string) => normalizeTeamAbbr(t) ?? t

/** "7:30 PM ET", with the weekday when it isn't within a day. */
export function tipTime(iso: string): string {
  const d = new Date(iso)
  const far = Math.abs(d.getTime() - Date.now()) > 20 * 3_600_000
  return `${d.toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', ...(far && { weekday: 'short' }) })} ET`
}

/** "Dec 25" from an ET calendar date. */
export const dayLabel = (ymd: string) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

/** "Prices from 6:02 PM ET", in amber when they aren't live. */
export function PriceStamp({ at, live }: { at: string; live: boolean }) {
  if (!at) return live ? null : <span className="text-xs text-[var(--color-play)]">Kalshi isn’t answering right now</span>
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-white/60">
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-[var(--color-lock)] motion-safe:animate-pulse' : 'bg-[var(--color-play)]'}`} />
      {live ? 'Live Kalshi prices' : 'Kalshi is unreachable, showing prices'} from {new Date(at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET
    </span>
  )
}

export function EmptyNote({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.02] px-5 py-8 text-center">
      <p className="font-semibold text-white">{title}</p>
      {children && <p className="mx-auto mt-1.5 max-w-xl text-sm text-white/55">{children}</p>}
    </div>
  )
}

/** Markets pages share the sportsbook pages' hero panel, in violet. */
export function MarketsHeader({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <PageHero eyebrow="Prediction markets · Kalshi" title={title} description={description} accent="violet">
      {children && <div className="flex flex-col gap-2 [&>*]:mt-0">{children}</div>}
    </PageHero>
  )
}

export function TextLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="text-sm font-semibold text-[#A29BFE] hover:text-white">{children}</Link>
}
