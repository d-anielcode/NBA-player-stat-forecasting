'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ConfidenceBadge } from './ConfidenceBadge'
import AltLinesPanel from './AltLinesPanel'
import { PropReasonChips } from './PropReasonChips'
import { LineupBadge } from './LineupBadge'
import { lineupBadgeFor } from '@/lib/lineups'
import { TEAM_ABBR } from '@/lib/team-abbr'
import type { AltLine, PropWithAlts, StatType, ConfidenceLabel } from '@/types'

const STAT_LABELS: Record<StatType, string> = {
  points: 'PTS',
  rebounds: 'REB',
  assists: 'AST',
  steals: 'STL',
  blocks: 'BLK',
  three_pointers: '3PM',
  pra: 'PRA',
}

const STAT_ORDER: StatType[] = ['points', 'rebounds', 'assists', 'three_pointers', 'steals', 'blocks', 'pra']

const PILL_OFF = 'bg-white/[0.03] text-[var(--text-secondary)] border-white/[0.08] hover:border-white/20 hover:text-foreground'
const LABEL_COLORS: Record<ConfidenceLabel, { active: string; inactive: string }> = {
  LOCK: { active: 'bg-[var(--color-lock)]/15 text-[var(--color-lock)] border-[var(--color-lock)]/40', inactive: PILL_OFF },
  PLAY: { active: 'bg-[var(--color-play)]/15 text-[var(--color-play)] border-[var(--color-play)]/40', inactive: PILL_OFF },
  LEAN: { active: 'bg-[var(--color-lean)]/15 text-[var(--color-lean)] border-[var(--color-lean)]/40', inactive: PILL_OFF },
  FADE: { active: 'bg-[var(--color-fade)]/15 text-[var(--color-fade)] border-[var(--color-fade)]/40', inactive: PILL_OFF },
}

/** Left accent per tier, used on rows and mobile cards. */
const TIER_ACCENT: Record<string, string> = {
  LOCK: 'shadow-[inset_3px_0_0_var(--color-lock)]',
  PLAY: 'shadow-[inset_3px_0_0_var(--color-play)]',
  FADE: 'shadow-[inset_3px_0_0_rgba(255,71,87,0.35)]',
}

// ── Shared small components ──────────────────────────────────────────────────

function TrendArrow({ score, prev }: { score: number | undefined | null; prev: number | undefined | null }) {
  if (score == null || prev == null) return null
  const delta = score - prev
  if (delta >= 2)  return <span className="text-[#00D68F] text-xs font-bold leading-none" title={`+${delta.toFixed(0)} vs yesterday`}>↑</span>
  if (delta <= -2) return <span className="text-red-400 text-xs font-bold leading-none" title={`${delta.toFixed(0)} vs yesterday`}>↓</span>
  return null
}

function SharpMoneyBadge({ opening, current, direction }: { opening: number | null | undefined; current: number; direction: 'over' | 'under' }) {
  if (opening == null) return null
  const delta = current - opening
  if (Math.abs(delta) < 0.5) return null
  const confirming = direction === 'over' ? delta > 0 : delta < 0
  return (
    <span
      className={`text-[9px] font-black px-1 py-0.5 rounded ${confirming ? 'bg-[#FFB800]/20 text-[#FFB800]' : 'bg-[#FF4757]/15 text-[#FF4757]'}`}
      title={confirming ? 'The line moved toward this side since it opened (often a sign of sharp money)' : 'The line moved away from this side since it opened (often a sign of sharp money on the other side)'}
    >
      {confirming ? 'LINE ↑ FOR' : 'LINE ↓ AGAINST'}
    </span>
  )
}

function LineMovement({ opening, current }: { opening: number | null | undefined; current: number }) {
  if (opening == null || opening === current) return null
  const delta = current - opening
  const moved = Math.abs(delta)
  if (moved < 0.5) return null
  const up = delta > 0
  return (
    <span
      className={`text-[9px] font-bold ml-1 ${up ? 'text-[#FFB800]' : 'text-[#00D68F]'}`}
      title={`Line moved from ${opening} → ${current}`}
    >
      {up ? '↑' : '↓'}{moved % 1 === 0 ? moved.toFixed(0) : moved.toFixed(1)}
    </span>
  )
}

function impliedProb(odds: number): number {
  if (odds < 0) return Math.abs(odds) / (Math.abs(odds) + 100)
  return 100 / (odds + 100)
}
function fmtOdds(odds: number): string {
  return odds > 0 ? `+${odds}` : `${odds}`
}

function AltLineChip({ alt, mainLine, mainDir }: { alt: AltLine; mainLine: number; mainDir: 'over' | 'under' }) {
  const prob    = alt.odds != null ? impliedProb(alt.odds) : null
  const probPct = prob != null ? Math.round(prob * 100) : null
  const probColor = probPct == null ? 'text-[var(--text-tertiary)]'
    : probPct >= 65 ? 'text-[#00D68F]'
    : probPct >= 50 ? 'text-[#FFB800]'
    : 'text-[#FF4757]'
  const safer   = alt.direction === mainDir && (mainDir === 'over' ? alt.line < mainLine : alt.line > mainLine)
  const riskier = alt.direction === mainDir && (mainDir === 'over' ? alt.line > mainLine : alt.line < mainLine)

  return (
    <div className="flex items-center gap-2.5 px-3 py-2 rounded-lg bg-[var(--bg-surface-2)] border border-[var(--border-default)] text-xs">
      <span className="font-mono text-[var(--text-primary)] font-medium">{alt.line}</span>
      <span className={`font-semibold text-[10px] ${alt.direction === 'over' ? 'text-blue-400' : 'text-orange-400'}`}>
        {alt.direction.toUpperCase()}
      </span>
      {safer   && <span title="Alternate line that is easier to hit than the main line (lower payout)" className="text-[9px] text-[#00D68F]/60">safer</span>}
      {riskier && <span title="Alternate line that is harder to hit than the main line (higher payout)" className="text-[9px] text-[#FF4757]/60">riskier</span>}
      {alt.odds != null && (
        <span className={`font-mono ${alt.odds > 0 ? 'text-[#00D68F]/80' : 'text-[var(--text-secondary)]'}`}>
          {fmtOdds(alt.odds)}
        </span>
      )}
      {probPct != null && (
        <span className={`font-bold ${probColor}`}>{probPct}%</span>
      )}
    </div>
  )
}

// ── Filter pill components ───────────────────────────────────────────────────

const PILL_BASE = 'rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-[background-color,border-color,color] duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
const PILL_INACTIVE = PILL_OFF
const PILL_ACTIVE = 'bg-primary/20 border-primary/50 text-[#C9C3FF]'

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={`${PILL_BASE} ${active ? PILL_ACTIVE : PILL_INACTIVE}`}>
      {children}
    </button>
  )
}

function ConfidencePill({ label, active, onClick }: { label: ConfidenceLabel; active: boolean; onClick: () => void }) {
  const colors = LABEL_COLORS[label]
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`${PILL_BASE} ${active ? colors.active : colors.inactive}`}
    >
      {label}
    </button>
  )
}

const ROWS_PER_PAGE = 60

// ── Main component ───────────────────────────────────────────────────────────

export function PropsTable({
  props,
  initialSearch = '',
  lineupMap,
}: {
  props: PropWithAlts[]
  initialSearch?: string
  /** Optional name→{role, status} map for the "STARTER" / "OUT" chip beside
   *  player names. When provided, renders a LineupBadge per prop. Undefined
   *  = no badges (e.g. on /trends where lineup context is less relevant). */
  lineupMap?: Map<string, import('@/lib/lineups').LineupBadgeInfo>
}) {
  const [search, setSearch] = useState(initialSearch)
  const [statFilter, setStatFilter] = useState<StatType | 'all'>('all')
  const [labelFilter, setLabelFilter] = useState<ConfidenceLabel | 'all'>('all')
  const [directionFilter, setDirectionFilter] = useState<'all' | 'over' | 'under'>('all')
  const [gameFilter, setGameFilter] = useState<string>('all')
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // Phone: filters live in a bottom sheet behind one button (desktop keeps them inline).
  const [filtersOpen, setFiltersOpen] = useState(false)

  // Derive unique games from props
  const games = useMemo(() => {
    const map = new Map<string, { home: string; away: string }>()
    for (const p of props) {
      if (p.game_id && !map.has(p.game_id)) {
        map.set(p.game_id, {
          home: p.home_team ?? '???',
          away: p.away_team ?? '???',
        })
      }
    }
    const abbr = (t: string) => TEAM_ABBR[t] ?? t
    return [...map.entries()].map(([id, teams]) => ({ id, label: `${abbr(teams.away)} @ ${abbr(teams.home)}` }))
  }, [props])

  // Filtered props
  const filtered = useMemo(() => {
    return props.filter((p) => {
      if (search && !p.player_name.toLowerCase().includes(search.toLowerCase())) return false
      if (statFilter !== 'all' && p.stat_type !== statFilter) return false
      if (labelFilter !== 'all' && p.confidence_label !== labelFilter) return false
      if (directionFilter !== 'all' && p.direction !== directionFilter) return false
      if (gameFilter !== 'all' && p.game_id !== gameFilter) return false
      return true
    })
  }, [props, search, statFilter, labelFilter, directionFilter, gameFilter])

  // Draw rows as they're scrolled to; a full slate is ~1,800. Any filter change starts over.
  const filterKey = [search, statFilter, labelFilter, directionFilter, gameFilter].join('|')
  const [drawn, setDrawn] = useState({ key: filterKey, count: ROWS_PER_PAGE })
  const count = drawn.key === filterKey ? drawn.count : ROWS_PER_PAGE
  const visible = filtered.slice(0, count)
  const hasMore = visible.length < filtered.length
  const endRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = endRef.current
    if (!el || !hasMore) return
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) setDrawn({ key: filterKey, count: count + ROWS_PER_PAGE })
    }, { rootMargin: '800px' })
    io.observe(el)
    return () => io.disconnect()
  }, [filterKey, count, hasMore])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-4 rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 backdrop-blur-sm p-3 sm:p-4">

      {/* ── Search bar ── */}
      <div className="relative">
        <svg
          className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--text-tertiary)] pointer-events-none"
          fill="none" stroke="currentColor" viewBox="0 0 24 24"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
            d="M21 21l-4.35-4.35M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z" />
        </svg>
        <input
          type="text"
          placeholder="Search player..."
          aria-label="Search player"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="bg-[#0F1117]/70 border border-white/[0.08] rounded-xl px-4 py-3 text-base sm:text-sm text-foreground placeholder:text-[var(--text-tertiary)] focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary/30 w-full pl-9"
        />
      </div>

      {/* ── Phone filter bar: one button + removable chips for what's applied ── */}
      {(() => {
        const chips: { key: string; label: string; clear: () => void }[] = []
        if (directionFilter !== 'all') chips.push({ key: 'dir', label: directionFilter === 'over' ? 'Over' : 'Under', clear: () => setDirectionFilter('all') })
        if (statFilter !== 'all') chips.push({ key: 'stat', label: STAT_LABELS[statFilter], clear: () => setStatFilter('all') })
        if (labelFilter !== 'all') chips.push({ key: 'tier', label: labelFilter, clear: () => setLabelFilter('all') })
        if (gameFilter !== 'all') chips.push({ key: 'game', label: games.find((g) => g.id === gameFilter)?.label ?? 'Game', clear: () => setGameFilter('all') })
        return (
          <div className="md:hidden flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => setFiltersOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface-2)] px-3 py-2 text-sm font-semibold text-foreground"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5h18M6 12h12M10 19h4" />
                </svg>
                Filters{chips.length > 0 && <span className="rounded-full bg-primary px-1.5 text-[10px] text-white">{chips.length}</span>}
              </button>
              <span className="text-sm text-[var(--text-secondary)]">{filtered.length} prop{filtered.length === 1 ? '' : 's'}</span>
            </div>
            {chips.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {chips.map((c) => (
                  <button key={c.key} type="button" onClick={c.clear}
                    className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-1 text-xs text-foreground">
                    {c.label} <span aria-hidden className="text-[var(--text-tertiary)]">×</span>
                    <span className="sr-only">remove filter</span>
                  </button>
                ))}
                <button type="button" className="px-1 text-xs text-[var(--text-tertiary)] underline"
                  onClick={() => { setDirectionFilter('all'); setStatFilter('all'); setLabelFilter('all'); setGameFilter('all') }}>
                  Clear all
                </button>
              </div>
            )}
          </div>
        )
      })()}

      {/* Sheet backdrop (phone only, while open) */}
      {filtersOpen && (
        <div className="md:hidden fixed inset-0 z-[60] bg-black/60" onClick={() => setFiltersOpen(false)} aria-hidden />
      )}

      {/* ── Filter rows: inline on desktop, bottom sheet on phone ── */}
      <div
        className={filtersOpen
          ? 'flex flex-col gap-3 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-[70] max-md:max-h-[80vh] max-md:overflow-y-auto max-md:rounded-t-2xl max-md:border-t max-md:border-[var(--border-default)] max-md:bg-[var(--bg-surface)] max-md:p-4 max-md:pb-[calc(env(safe-area-inset-bottom)+16px)]'
          : 'hidden md:grid md:grid-cols-[auto_1fr] md:gap-x-6 md:gap-y-3 md:items-center'}
        role={filtersOpen ? 'dialog' : undefined}
        aria-label={filtersOpen ? 'Filters' : undefined}
      >
        <div className="md:hidden flex items-center justify-between pb-1">
          <span className="text-base font-bold text-foreground">Filters</span>
          <button type="button" onClick={() => setFiltersOpen(false)} className="text-sm text-[var(--text-secondary)]">Close</button>
        </div>

        {/* Direction */}
        <div className="flex flex-col gap-1.5 md:contents">
          <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold">Direction</span>
          <div className="flex flex-wrap gap-1.5">
            <Pill active={directionFilter === 'all'} onClick={() => setDirectionFilter('all')}>Over + Under</Pill>
            <Pill active={directionFilter === 'over'} onClick={() => setDirectionFilter('over')}>Over</Pill>
            <Pill active={directionFilter === 'under'} onClick={() => setDirectionFilter('under')}>Under</Pill>
          </div>
        </div>

        {/* Stat type */}
        <div className="flex flex-col gap-1.5 md:contents">
          <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold">Stat Type</span>
          <div className="flex flex-wrap gap-1.5">
            <Pill active={statFilter === 'all'} onClick={() => setStatFilter('all')}>All</Pill>
            {STAT_ORDER.map((s) => (
              <Pill key={s} active={statFilter === s} onClick={() => setStatFilter(s)}>{STAT_LABELS[s]}</Pill>
            ))}
          </div>
        </div>

        {/* Confidence */}
        <div className="flex flex-col gap-1.5 md:contents">
          <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold">Confidence</span>
          <div className="flex flex-wrap gap-1.5">
            <Pill active={labelFilter === 'all'} onClick={() => setLabelFilter('all')}>All</Pill>
            {(['LOCK', 'PLAY', 'FADE'] as ConfidenceLabel[]).map((l) => (
              <ConfidencePill key={l} label={l} active={labelFilter === l} onClick={() => setLabelFilter(l)} />
            ))}
          </div>
        </div>

        {/* Games */}
        {games.length > 1 && (
          <div className="flex flex-col gap-1.5 md:contents">
            <span className="text-[10px] text-[var(--text-tertiary)] uppercase tracking-wider font-semibold">Game</span>
            <div className="flex flex-wrap gap-1.5">
              <Pill active={gameFilter === 'all'} onClick={() => setGameFilter('all')}>All Games</Pill>
              {games.map((g) => (
                <Pill key={g.id} active={gameFilter === g.id} onClick={() => setGameFilter(g.id)}>{g.label}</Pill>
              ))}
            </div>
          </div>
        )}

        {/* Prop count (desktop) / apply button (phone sheet) */}
        <div className="hidden md:flex md:col-span-2 items-center justify-between border-t border-white/[0.06] pt-3">
          <span className="text-sm text-[var(--text-secondary)]">
            Showing <span className="font-semibold text-foreground tabular-nums">{filtered.length}</span> of {props.length} props
          </span>
          {(directionFilter !== 'all' || statFilter !== 'all' || labelFilter !== 'all' || gameFilter !== 'all' || search) && (
            <button type="button" className="text-xs text-[var(--text-secondary)] hover:text-foreground underline-offset-4 hover:underline"
              onClick={() => { setSearch(''); setDirectionFilter('all'); setStatFilter('all'); setLabelFilter('all'); setGameFilter('all') }}>
              Reset filters
            </button>
          )}
        </div>
        <button type="button" onClick={() => setFiltersOpen(false)}
          className="md:hidden mt-1 w-full rounded-xl bg-primary py-3 text-sm font-bold text-white">
          Show {filtered.length} prop{filtered.length === 1 ? '' : 's'}
        </button>
      </div>

      </div>

      {/* ── Props list ── */}

      {/* Mobile cards */}
      <div className="sm:hidden flex flex-col gap-2">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-[var(--text-secondary)] rounded-2xl border border-dashed border-[var(--border-default)]">No props match your filters.</div>
        ) : visible.map((prop, i) => (
          <div key={`${prop.id}-${prop.stat_type}-${prop.line}-${i}`} className={`min-h-[44px] px-4 py-3 rounded-xl border border-white/[0.07] bg-[var(--bg-surface)] ${TIER_ACCENT[prop.confidence_label ?? ''] ?? ''}`}>
            <div className="flex items-center justify-between gap-2 mb-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <Link href={`/player/${encodeURIComponent(prop.player_name)}`}
                  className="font-semibold text-sm text-foreground leading-tight hover:text-primary transition-colors truncate">
                  {prop.player_name}
                </Link>
                {lineupMap && <LineupBadge info={lineupBadgeFor(lineupMap, prop.player_name)} />}
              </div>
              <div className="flex items-center gap-1.5">
                <TrendArrow score={prop.confidence_score} prev={prop.prev_confidence_score} />
                {prop.confidence_label && prop.confidence_score != null ? (
                  <ConfidenceBadge label={prop.confidence_label} score={prop.confidence_score} statType={prop.stat_type} />
                ) : (
                  <span className="text-[var(--text-secondary)] text-xs">—</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
              <span>
                <span className={prop.direction === 'over' ? 'text-blue-400 font-semibold' : 'text-orange-400 font-semibold'}>
                  {prop.direction === 'over' ? 'Over' : 'Under'}
                </span>{' '}
                <span className="font-mono text-foreground">{prop.line}</span>
                <LineMovement opening={prop.opening_line} current={prop.line} />{' '}
                <span className="font-semibold">{STAT_LABELS[prop.stat_type] ?? prop.stat_type}</span>
                {prop.odds != null && <span className="font-mono text-[var(--text-tertiary)]"> {fmtOdds(prop.odds)}</span>}
              </span>
              <SharpMoneyBadge opening={prop.opening_line} current={prop.line} direction={prop.direction} />
            </div>
            <PropReasonChips reason={prop.confidence_reason} max={4} />
            {prop.altLines && prop.altLines.length > 0 && (
              <AltLinesPanel mainLine={prop.line} altLines={prop.altLines} direction={prop.direction} />
            )}
          </div>
        ))}
      </div>

      {/* Desktop table */}
      <div className="hidden sm:block overflow-x-auto rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/60">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-white/[0.07] bg-white/[0.02] text-[var(--text-tertiary)] text-[11px] uppercase tracking-wider">
              <th className="px-4 py-3 text-left">Player</th>
              <th className="px-4 py-3 text-left">Stat</th>
              <th className="px-4 py-3 text-right">Line</th>
              <th className="px-4 py-3 text-left">Dir</th>
              <th className="px-4 py-3 text-left">Confidence</th>
              <th className="px-4 py-3 text-left">Reason</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((prop, i) => {
              const rowKey = `${prop.id}-${prop.stat_type}-${prop.line}-${i}`
              const isOpen = expandedId === rowKey
              const hasAlts = (prop.altLines?.length ?? 0) > 0

              return (
                <React.Fragment key={rowKey}>
                  <tr
                    className={`min-h-[44px] border-b border-white/[0.05] transition-colors ${isOpen ? 'bg-white/[0.03]' : ''} ${hasAlts ? 'cursor-pointer hover:bg-white/[0.035]' : 'hover:bg-white/[0.035]'}`}
                    onClick={hasAlts ? () => setExpandedId(expandedId === rowKey ? null : rowKey) : undefined}
                    aria-expanded={hasAlts ? isOpen : undefined}
                  >
                    <td className={`px-4 py-3 font-semibold text-sm text-foreground ${TIER_ACCENT[prop.confidence_label ?? ''] ?? ''}`}>
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/player/${encodeURIComponent(prop.player_name)}`}
                          className="hover:text-primary transition-colors"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {prop.player_name}
                        </Link>
                        {lineupMap && <LineupBadge info={lineupBadgeFor(lineupMap, prop.player_name)} />}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--text-secondary)] font-mono">{STAT_LABELS[prop.stat_type] ?? prop.stat_type}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-2">
                        <span className="flex items-center font-mono text-sm text-foreground">
                          {prop.line}
                          <LineMovement opening={prop.opening_line} current={prop.line} />
                        </span>
                        {hasAlts && (
                          <svg
                            className={`w-3.5 h-3.5 text-[var(--text-tertiary)] transition-transform duration-300 ${expandedId === rowKey ? 'rotate-180' : ''}`}
                            fill="none" stroke="currentColor" viewBox="0 0 24 24"
                          >
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
                          </svg>
                        )}
                      </div>
                      {prop.odds != null && (
                        <div className="text-[11px] font-mono text-[var(--text-secondary)] text-right" title={prop.sportsbook ?? undefined}>{fmtOdds(prop.odds)}</div>
                      )}
                      {hasAlts && (
                        <div className="text-[10px] text-[var(--text-tertiary)] text-right mt-0.5">
                          {prop.altLines!.length} alt{prop.altLines!.length !== 1 ? 's' : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`text-xs font-semibold ${prop.direction === 'over' ? 'text-blue-400' : 'text-orange-400'}`}>
                          {prop.direction === 'over' ? 'Over' : 'Under'}
                        </span>
                        <SharpMoneyBadge opening={prop.opening_line} current={prop.line} direction={prop.direction} />
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <TrendArrow score={prop.confidence_score} prev={prop.prev_confidence_score} />
                        {prop.confidence_label && prop.confidence_score != null ? (
                          <ConfidenceBadge label={prop.confidence_label} score={prop.confidence_score} statType={prop.stat_type} />
                        ) : (
                          <span className="text-[var(--text-secondary)]">—</span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 max-w-xs">
                      <PropReasonChips reason={prop.confidence_reason} max={4} />
                    </td>
                  </tr>

                  {/* Alt lines expansion */}
                  {hasAlts && isOpen && (
                    <tr className="border-t-0">
                      <td colSpan={6} className="p-0">
                        <div>
                          <div className="px-4 py-3 bg-[#0F1117]/50 border-t border-white/[0.05] flex flex-wrap gap-2">
                            {prop.altLines!.map((alt, j) => (
                              <AltLineChip key={j} alt={alt} mainLine={prop.line} mainDir={prop.direction} />
                            ))}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              )
            })}
          </tbody>
        </table>
        {filtered.length === 0 && (
          <div className="py-16 text-center text-[var(--text-secondary)]">No props match your filters.</div>
        )}
      </div>

      {hasMore && (
        <div ref={endRef} className="flex justify-center py-2">
          <button type="button" onClick={() => setDrawn({ key: filterKey, count: count + ROWS_PER_PAGE })}
            className="text-xs text-[var(--text-secondary)] hover:text-foreground">
            Showing {visible.length} of {filtered.length}. Show more
          </button>
        </div>
      )}
    </div>
  )
}
