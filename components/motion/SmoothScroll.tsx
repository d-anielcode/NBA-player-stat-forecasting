'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import Lenis from 'lenis'

// Pages with their own scroll containers or long sortable tables keep native scroll:
// Lenis fights sticky table headers and nested overflow regions.
const NATIVE_SCROLL = ['/props', '/wnba/props']

export function SmoothScroll() {
  const pathname = usePathname()

  useEffect(() => {
    if (NATIVE_SCROLL.some((p) => pathname.startsWith(p))) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const lenis = new Lenis({ duration: 1.05, smoothWheel: true })
    let raf = 0
    const loop = (t: number) => {
      lenis.raf(t)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => {
      cancelAnimationFrame(raf)
      lenis.destroy()
    }
  }, [pathname])

  return null
}
