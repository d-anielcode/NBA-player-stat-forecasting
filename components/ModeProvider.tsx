'use client'

import { createContext, useContext, useState, type ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { modeOf, type Mode } from '@/lib/mode'

const ModeContext = createContext<Mode>('markets')

/** Holds the mode in the root layout, so pages shared by both modes (a player) keep the one you came from. */
export function ModeProvider({ children }: { children: ReactNode }) {
  const own = modeOf(usePathname())
  const [last, setLast] = useState<Mode>(own ?? 'markets')
  if (own && own !== last) setLast(own)
  return <ModeContext value={own ?? last}>{children}</ModeContext>
}

export const useMode = () => useContext(ModeContext)
