import type { ReactNode } from 'react'
import { PageHero } from '@/components/layout/PageHero'

/**
 * Loading placeholders shown by each route's loading.tsx while the page's data
 * loads. They reuse the real page frame (same widths, paddings and hero) so the
 * content swaps in without the layout jumping.
 *
 * Server components, no client JS. The pulse stops under reduced motion.
 */

/** One grey placeholder block. Size it with Tailwind classes. */
export function Bone({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse motion-reduce:animate-none rounded-md bg-white/[0.07] ${className}`}
    />
  )
}

/** Same outer frame as the pages: centered column with the page's gap. */
export function SkeletonPage({
  children,
  gap = 'gap-6',
  label = 'Loading',
}: {
  children: ReactNode
  gap?: 'gap-6' | 'gap-8'
  label?: string
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      className={`max-w-5xl mx-auto px-4 sm:px-6 py-6 flex flex-col ${gap}`}
    >
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  )
}

/** Placeholder with the exact box of a StatTile. */
export function StatTileSkeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`rounded-2xl border border-white/10 bg-[#0F1117]/60 px-4 py-3 min-w-0 ${className}`}>
      <Bone className="h-[30px] sm:h-[38px] w-14" />
      <Bone className="mt-1.5 h-3.5 w-20" />
      <Bone className="mt-1.5 h-3 w-24 hidden sm:block" />
    </div>
  )
}

/**
 * The real PageHero with the real eyebrow and title (they are static text, so
 * they can show at once) and placeholder stat tiles.
 */
export function HeroSkeleton({
  eyebrow,
  title,
  accent,
  description = true,
  tiles = 3,
  tilesClassName = 'grid grid-cols-3 gap-2 sm:gap-3 max-w-xl',
  children,
}: {
  eyebrow: string
  /** Pass a string for a fixed title, or omit for a placeholder bar. */
  title?: string
  accent?: 'violet' | 'teal' | 'amber' | 'blue'
  description?: boolean
  tiles?: number
  tilesClassName?: string
  children?: ReactNode
}) {
  return (
    <PageHero
      eyebrow={eyebrow}
      title={title ?? <Bone className="h-9 sm:h-10 w-56" />}
      accent={accent}
      description={description ? <Bone className="h-4 w-full max-w-md mt-1" /> : undefined}
    >
      {tiles > 0 && (
        <div className={tilesClassName}>
          {Array.from({ length: tiles }, (_, i) => <StatTileSkeleton key={i} />)}
        </div>
      )}
      {children}
    </PageHero>
  )
}

/** Generic surface card with a few text bars. */
export function CardSkeleton({ lines = 3, className = '' }: { lines?: number; className?: string }) {
  return (
    <div className={`rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <Bone className="h-5 w-36" />
        <Bone className="h-5 w-14 rounded-full" />
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {Array.from({ length: lines }, (_, i) => (
          <Bone key={i} className={`h-3.5 ${i % 2 === 0 ? 'w-3/4' : 'w-1/2'}`} />
        ))}
      </div>
    </div>
  )
}

/** A grid of cards: one column on phones, two from the sm breakpoint. */
export function CardGridSkeleton({ count = 4, lines = 3 }: { count?: number; lines?: number }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {Array.from({ length: count }, (_, i) => <CardSkeleton key={i} lines={lines} />)}
    </div>
  )
}

/** A table-shaped block: header bar plus rows. */
export function TableSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] overflow-hidden">
      <div className="flex items-center gap-4 px-4 h-10 border-b border-[var(--border-subtle)]">
        <Bone className="h-3 w-16" />
        <Bone className="h-3 w-10" />
        <Bone className="h-3 w-10" />
        <Bone className="h-3 w-20 ml-auto" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 h-[60px] border-b border-[var(--border-subtle)] last:border-b-0">
          <Bone className="h-4 w-32 sm:w-40" />
          <Bone className="h-4 w-10 hidden sm:block" />
          <Bone className="h-4 w-12" />
          <Bone className="h-5 w-16 rounded-full ml-auto" />
          <Bone className="h-4 w-40 hidden md:block" />
        </div>
      ))}
    </div>
  )
}

/** Section heading placeholder followed by its content. */
export function SectionSkeleton({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <Bone className="h-5 w-40" />
      {children}
    </div>
  )
}
