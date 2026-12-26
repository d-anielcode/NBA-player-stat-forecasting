'use client'

import { useEffect, useRef } from 'react'

type VantaEffect = { destroy: () => void }

/**
 * Vanta FOG background, loaded client-side only (three.js is ~600 KB, so it is
 * imported lazily and never blocks the first paint). Skipped for reduced motion
 * and small screens, where the static gradient underneath shows instead.
 */
export function VantaFog({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    if (window.matchMedia('(max-width: 640px)').matches) return

    let effect: VantaEffect | null = null
    let cancelled = false
    ;(async () => {
      const THREE = await import('three')
      // @ts-expect-error vanta ships no types
      const FOG = (await import('vanta/dist/vanta.fog.min')).default
      if (cancelled) return
      effect = FOG({
        el,
        THREE,
        mouseControls: true,
        touchControls: false,
        gyroControls: false,
        highlightColor: 0x6c5ce7,
        midtoneColor: 0x2a1f6b,
        lowlightColor: 0x0b3b39,
        baseColor: 0x0f1117,
        blurFactor: 0.62,
        speed: 0.9,
        zoom: 0.8,
      }) as VantaEffect
    })()

    return () => {
      cancelled = true
      effect?.destroy()
    }
  }, [])

  return <div ref={ref} aria-hidden="true" className={`absolute inset-0 -z-10 ${className}`} />
}
