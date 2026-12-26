'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useMode } from '@/components/ModeProvider'
import { counterpartPath } from '@/lib/mode'

const MODES = [{ mode: 'markets', label: 'Kalshi' }, { mode: 'sportsbook', label: 'Sportsbook' }] as const

export function ModeToggle() {
  const pathname = usePathname()
  const current = useMode()
  return (
    <div className="flex items-center whitespace-nowrap rounded-full border border-white/10 p-0.5 text-xs font-semibold">
      {MODES.map(({ mode, label }) =>
        mode === current ? (
          <span key={mode} aria-current="true" className="rounded-full bg-primary/20 px-3 py-1 text-[var(--text-primary)]">
            {label}
          </span>
        ) : (
          <Link key={mode} href={counterpartPath(pathname, mode)} className="rounded-full px-3 py-1 text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]">
            {label}
          </Link>
        ),
      )}
    </div>
  )
}
