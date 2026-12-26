// /edge — Expected-value-ranked singles
//
// The tier system (LOCK/PLAY/LEAN/FADE) ranks props by raw confidence score
// and ignores the odds attached to each pick. A LEAN at +150 can have a
// bigger edge than a LOCK at -200 if the probability advantage is large
// enough. This page lists props where the model's calibrated probability beats
// the market's implied probability (model EV > 0), within MAX_MODEL_MARKET_GAP.
// It is a research list, not validated bets: on 2025-26 held-out data the model
// added ~nothing beyond the market price, and LOCK/PLAY lost ~5-6% at real odds.

import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { modelVsMarket } from '@/lib/ev'
import { TEAM_ABBR } from '@/lib/team-abbr'
import { fetchEspnRosters, resolvePlayerTeam } from '@/lib/rosters'
import { isPlayerName } from '@/lib/odds-api'
import { loadPlayerBiasMap, biasSignalFor, lookupBias } from '@/lib/player-bias'
import { loadLineupMap, lineupBadgeFor } from '@/lib/lineups'
import { LineupBadge } from '@/components/LineupBadge'
import { PlayerBiasChip } from '@/components/PlayerBiasChip'
import { PageHero } from '@/components/layout/PageHero'
import { StatTile } from '@/components/layout/StatTile'
import type { Prop, StatType, Direction } from '@/types'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Edge' }

const STAT_LABELS: Record<string, string> = {
  points:         'PTS',
  rebounds:       'REB',
  assists:        'AST',
  steals:         'STL',
  blocks:         'BLK',
  three_pointers: '3PM',
  pra:            'PRA',
}

const TIER_COLORS: Record<string, string> = {
  LOCK: 'bg-[var(--color-lock)]/15 text-[var(--color-lock)] border-[var(--color-lock)]/25',
  PLAY: 'bg-[var(--color-play)]/15 text-[var(--color-play)] border-[var(--color-play)]/25',
  LEAN: 'bg-[var(--color-lean)]/10 text-[var(--color-lean)] border-[var(--color-lean)]/20',
  FADE: 'bg-[var(--color-fade)]/10 text-[var(--color-fade)]/70 border-[var(--color-fade)]/15',
}

/** Model % vs market % as two stacked bars on one 0-100 track. */
function ProbBars({ model, market }: { model: number; market: number }) {
  return (
    <div className="flex flex-col gap-1 w-full min-w-[96px]" aria-label={`Model ${model}%, market ${market}%`}>
      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
        <div className="meter-fill h-full rounded-full bg-[var(--color-lock)] origin-left" style={{ width: `${model}%` }} />
      </div>
      <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
        <div className="meter-fill h-full rounded-full bg-white/35 origin-left" style={{ width: `${market}%` }} />
      </div>
    </div>
  )
}

function fmtOdds(odds: number | null | undefined): string {
  if (odds == null) return '—'
  return odds > 0 ? `+${odds}` : `${odds}`
}

type EdgePick = Prop & { ev: number; evPct: number; cal: number; market: number }

/** This season's return at real odds per side, from the nightly performance snapshot. */
async function getSideRoi(): Promise<{ over: number; under: number } | null> {
  const { data } = await supabase.from('performance_snapshot').select('calibration').eq('id', 1).single()
  const rows = (data?.calibration as { roi?: { rows: { direction: string; n: number; profit: number }[] } | null } | null)?.roi?.rows
  if (!rows?.length) return null
  const side = (d: string) => {
    const r = rows.filter((x) => x.direction === d)
    const n = r.reduce((a, x) => a + x.n, 0)
    return n ? (r.reduce((a, x) => a + x.profit, 0) / n) * 100 : 0
  }
  return { over: side('over'), under: side('under') }
}

async function getEdgePicks(): Promise<{ picks: EdgePick[]; hiddenImplausible: number }> {
  const now = new Date().toISOString()
  const rows: Prop[] = []
  let from = 0
  const PAGE = 1000
  while (true) {
    const { data, error } = await supabase
      .from('props')
      .select('*')
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .not('confidence_score', 'is', null)
      .not('odds', 'is', null)
      .order('id')
      .range(from, from + PAGE - 1)
    if (error) { console.error('[edge] supabase error:', error.message); break }
    if (!data || data.length === 0) break
    rows.push(...(data as Prop[]))
    if (data.length < PAGE) break
    from += PAGE
  }

  // Dedup by (player, stat, line, direction) — keep best EV
  const bestMap = new Map<string, EdgePick>()
  let hiddenImplausible = 0
  for (const p of rows) {
    // Defensive: drop team-total markets that slipped into props before the
    // ingest-side filter was added. New rows are blocked at /api/props parse
    // time — see lib/odds-api.ts:isPlayerName.
    if (!isPlayerName(p.player_name, p.home_team, p.away_team)) continue
    const v = modelVsMarket(p.confidence_score, p.odds, p.stat_type, p.confidence_label)
    if (v == null || v.ev <= 0) continue
    // A gap this large means the calibration (which ignores price) is mis-scoring a
    // long shot, e.g. "47%" for a +450 over 0.5 threes. Not an edge.
    if (!v.plausible) { hiddenImplausible++; continue }
    const key = `${p.player_name}|${p.stat_type}|${p.line}|${p.direction}`
    const enriched: EdgePick = {
      ...p,
      ev: v.ev,
      evPct: Math.round(v.ev * 1000) / 10,
      cal: Math.round(v.modelP * 100),
      market: Math.round(v.marketP * 100),
    }
    const existing = bestMap.get(key)
    if (!existing || enriched.ev > existing.ev) {
      bestMap.set(key, enriched)
    }
  }

  return { picks: [...bestMap.values()].sort((a, b) => b.ev - a.ev), hiddenImplausible }
}

export default async function EdgePage({ searchParams }: { searchParams: Promise<{ tiers?: string }> }) {
  // Default: LOCK/PLAY only, so a "+EV" row never carries a FADE ("not a pick") badge.
  const showAll = (await searchParams).tiers === 'all'
  const todayET = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [{ picks, hiddenImplausible }, biasMap, lineupMap, roster, sideRoi] = await Promise.all([
    getEdgePicks(),
    loadPlayerBiasMap(),
    loadLineupMap(supabase, todayET),
    fetchEspnRosters(),
    getSideRoi(),
  ])
  // props.team is always 'TBD' from the odds feed; resolve from current rosters.
  const teamOf = (p: Prop) => resolvePlayerTeam(p.player_name, null,
    p.home_team ? (TEAM_ABBR[p.home_team] ?? null) : null,
    p.away_team ? (TEAM_ABBR[p.away_team] ?? null) : null, roster).playerTeamAbbr

  // Group for quick stats: tier distribution, EV histogram bins
  const byTier: Record<string, number> = { LOCK: 0, PLAY: 0, FADE: 0 }
  for (const p of picks) byTier[p.confidence_label ?? 'FADE'] = (byTier[p.confidence_label ?? 'FADE'] ?? 0) + 1

  const shown = showAll ? picks : picks.filter((p) => p.confidence_label === 'LOCK' || p.confidence_label === 'PLAY')
  const top = shown.slice(0, 30)

  const biasChip = (p: EdgePick) => {
    const bias = lookupBias(biasMap, p.player_name, p.stat_type as StatType)
    const signal = biasSignalFor(bias, p.direction as Direction)
    return signal ? <PlayerBiasChip signal={signal} /> : null
  }
  const pickText = (p: EdgePick) => (
    <>
      <span className={`font-semibold ${p.direction === 'over' ? 'text-blue-400' : 'text-orange-400'}`}>
        {p.direction === 'over' ? 'Over' : 'Under'}
      </span>{' '}
      <span className="font-mono text-foreground">{p.line}</span>{' '}
      <span className="text-[var(--text-secondary)]">{STAT_LABELS[p.stat_type] ?? p.stat_type}</span>
    </>
  )
  const segment = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
      active ? 'bg-white/[0.12] text-foreground' : 'text-[var(--text-secondary)] hover:text-foreground'}`

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col gap-6">
      <PageHero
        eyebrow="Model vs. market"
        title="Edge"
        accent="amber"
        description={<>Props where the model&apos;s probability beats the price, ranked by the model&apos;s estimated expected value (EV).</>}
      >
        <div className="grid grid-cols-3 gap-2 sm:gap-3 max-w-xl">
          {(['LOCK', 'PLAY', 'FADE'] as const).map((tier) => (
            <StatTile key={tier} value={byTier[tier] ?? 0} label={tier} hint={<span className="hidden sm:inline">+EV by the model</span>}
              tone={tier === 'LOCK' ? 'lock' : tier === 'PLAY' ? 'play' : 'fade'} />
          ))}
        </div>
        <div role="note" className="flex gap-2.5 rounded-xl border border-[var(--color-play)]/25 bg-[var(--color-play)]/[0.07] px-3.5 py-2.5 text-xs leading-relaxed text-white/70 max-w-2xl">
          <svg className="w-4 h-4 shrink-0 mt-0.5 text-[var(--color-play)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
          </svg>
          <span>
            These are model estimates, not proven edges. On 2025-26 held-out games at real odds, LOCK and PLAY picks returned about −5%.
            {sideRoi && (
              <> This season every graded prop returned <span className="font-semibold text-blue-400">{sideRoi.over.toFixed(1)}%</span> on overs
                and <span className="font-semibold text-orange-400">{sideRoi.under.toFixed(1)}%</span> on unders at the listed prices.{' '}
                <Link href="/performance" className="underline underline-offset-2 hover:text-white">Breakdown</Link></>
            )}
          </span>
        </div>
      </PageHero>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-white/[0.08] bg-white/[0.03] p-1" role="group" aria-label="Tiers shown">
          <Link href="/edge" className={segment(!showAll)} aria-current={!showAll ? 'page' : undefined}>LOCK + PLAY</Link>
          <Link href="/edge?tiers=all" className={segment(showAll)} aria-current={showAll ? 'page' : undefined}>All tiers ({picks.length})</Link>
        </div>
        <span className="text-xs text-[var(--text-secondary)]">
          {shown.length > top.length ? `Top ${top.length} of ${shown.length}` : `${shown.length}`} {showAll ? 'props' : 'picks'}
          {showAll && <span className="text-[var(--text-tertiary)]"> · FADE rows are not picks</span>}
        </span>
      </div>

      {shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-default)] p-12 text-center text-sm text-white/50">
          <p>No model +EV picks right now.</p>
          <p className="mt-2 text-xs text-white/35">Either the slate is small or the books are tight tonight.</p>
        </div>
      ) : (
        <>
          {/* Phone: cards */}
          <div className="sm:hidden flex flex-col gap-2">
            {top.map((p, i) => (
              <div key={`${p.player_name}|${p.stat_type}|${p.line}|${p.direction}`} className="rounded-xl border border-white/[0.07] bg-[var(--bg-surface)] px-4 py-3 flex flex-col gap-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-mono text-[var(--text-tertiary)]">{i + 1}</span>
                      <Link href={`/player/${encodeURIComponent(p.player_name)}`} className="font-semibold truncate hover:text-primary">{p.player_name}</Link>
                      <LineupBadge info={lineupBadgeFor(lineupMap, p.player_name)} />
                    </div>
                    <div className="mt-0.5 text-sm">{pickText(p)} <span className="ml-1 font-mono text-xs text-[var(--text-tertiary)]">{fmtOdds(p.odds)}</span></div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-bold text-[var(--color-lock)]">+{p.evPct}%</div>
                    <div className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">model EV</div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <ProbBars model={p.cal} market={p.market} />
                  <span className="shrink-0 text-[11px] font-mono text-[var(--text-secondary)]">{p.cal}% <span className="text-[var(--text-tertiary)]">vs {p.market}%</span></span>
                  {p.confidence_label && (
                    <span className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-semibold ${TIER_COLORS[p.confidence_label]}`}>{p.confidence_label}</span>
                  )}
                </div>
                {biasChip(p)}
              </div>
            ))}
          </div>

          {/* Desktop: table */}
          <div className="hidden sm:block rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/60 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white/[0.02] text-[11px] uppercase tracking-wider text-[var(--text-tertiary)] border-b border-white/[0.07]">
                <tr>
                  <th className="text-left px-4 py-3 font-semibold">Player</th>
                  <th className="text-left px-2 py-3 font-semibold">Pick</th>
                  <th className="text-right px-2 py-3 font-semibold">Odds</th>
                  <th className="text-left px-3 py-3 font-semibold">
                    <span className="text-[var(--color-lock)]">Model</span> vs <span className="text-white/60">market</span>
                  </th>
                  <th className="text-right px-4 py-3 font-semibold">Model EV</th>
                  <th className="text-left px-2 py-3 font-semibold">Tier</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {top.map((p) => (
                  <tr key={`${p.player_name}|${p.stat_type}|${p.line}|${p.direction}`} className="hover:bg-white/[0.035] transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Link href={`/player/${encodeURIComponent(p.player_name)}`} className="font-semibold hover:text-primary transition-colors">
                          {p.player_name}
                        </Link>
                        <LineupBadge info={lineupBadgeFor(lineupMap, p.player_name)} />
                        {teamOf(p) && <span className="text-[10px] text-white/40 font-mono">{teamOf(p)}</span>}
                      </div>
                    </td>
                    <td className="px-2 py-3 text-sm">
                      <div className="flex items-center gap-2 flex-wrap">{pickText(p)}{biasChip(p)}</div>
                    </td>
                    <td className="px-2 py-3 text-right font-mono text-xs text-[var(--text-secondary)]">{fmtOdds(p.odds)}</td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-3">
                        <ProbBars model={p.cal} market={p.market} />
                        <span className="shrink-0 w-[68px] text-[11px] font-mono text-foreground">{p.cal}% <span className="text-[var(--text-tertiary)]">{p.market}%</span></span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-sm font-bold text-[var(--color-lock)]">+{p.evPct}%</td>
                    <td className="px-2 py-3">
                      {p.confidence_label && (
                        <span className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-semibold ${TIER_COLORS[p.confidence_label]}`}>
                          {p.confidence_label}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/50 p-4 sm:p-5 text-xs text-[var(--text-secondary)] leading-relaxed max-w-3xl">
        <p><span className="font-semibold text-foreground">How this works.</span> Model % is the historical hit
          rate for props with this confidence score; market % is the probability implied by the
          odds (vig included). Model EV is what the pick would return per dollar if the model %
          were right. The model&apos;s score doesn&apos;t account for price, so picks where it beats
          the market by more than 10 points are hidden as unreliable
          {hiddenImplausible > 0 ? ` (${hiddenImplausible} tonight)` : ''}.</p>
        <p className="mt-2"><span className="font-semibold text-foreground">Caution.</span> On 2025-26 data the
          market&apos;s own odds predicted outcomes slightly better than the model, so treat this as
          a research list rather than a betting strategy.</p>
      </div>
    </div>
  )
}
