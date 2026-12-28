'use client'

import Link from 'next/link'
import { useMode } from '@/components/ModeProvider'

/** Back to the props table, or to the Kalshi picks when that's the side you came from. */
export function PlayerBackLink() {
  const kalshi = useMode() === 'markets'
  return (
    <Link href={kalshi ? '/' : '/props'} className="inline-flex items-center gap-1.5 text-sm text-white/50 hover:text-white transition-colors w-fit rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
      {kalshi ? 'Back to Kalshi picks' : 'Back to props'}
    </Link>
  )
}
