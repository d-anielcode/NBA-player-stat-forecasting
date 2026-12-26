import type { ReactNode } from 'react'

type Accent = 'violet' | 'teal' | 'amber' | 'blue'

const GLOW: Record<Accent, string> = {
  violet: 'bg-[radial-gradient(120%_120%_at_0%_0%,rgba(108,92,231,0.22),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(0,214,143,0.08),transparent_60%)]',
  teal:   'bg-[radial-gradient(120%_120%_at_0%_0%,rgba(0,214,143,0.16),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(108,92,231,0.14),transparent_60%)]',
  amber:  'bg-[radial-gradient(120%_120%_at_0%_0%,rgba(255,184,0,0.14),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(108,92,231,0.14),transparent_60%)]',
  blue:   'bg-[radial-gradient(120%_120%_at_0%_0%,rgba(59,130,246,0.18),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(108,92,231,0.12),transparent_60%)]',
}

/**
 * Shared page header in the home-hero style (gradient panel, eyebrow, big
 * title). No WebGL here: Vanta stays on the home page only.
 */
export function PageHero({
  eyebrow,
  title,
  description,
  accent = 'violet',
  actions,
  children,
}: {
  eyebrow: string
  title: ReactNode
  description?: ReactNode
  accent?: Accent
  /** Right-aligned controls beside the title (desktop) / below it (phone). */
  actions?: ReactNode
  /** Usually a row of StatTiles. */
  children?: ReactNode
}) {
  return (
    <section className={`relative isolate overflow-hidden rounded-3xl border border-white/[0.07] ${GLOW[accent]}`}>
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 opacity-[0.35] [background-image:linear-gradient(rgba(255,255,255,0.04)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,0.04)_1px,transparent_1px)] [background-size:32px_32px] [mask-image:radial-gradient(ellipse_at_top_left,black_20%,transparent_70%)]"
      />
      <div className="px-5 sm:px-8 pt-7 pb-6 sm:pt-10 sm:pb-8 flex flex-col gap-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="flex flex-col gap-2 min-w-0">
            <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-white/50">{eyebrow}</span>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">{title}</h1>
            {description && <p className="text-sm text-white/60 max-w-2xl leading-relaxed">{description}</p>}
          </div>
          {actions && <div className="shrink-0">{actions}</div>}
        </div>
        {children}
      </div>
    </section>
  )
}
