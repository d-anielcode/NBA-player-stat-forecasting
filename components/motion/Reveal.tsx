'use client'

import { useRef } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'

gsap.registerPlugin(useGSAP)

/**
 * Staggers in every descendant marked `data-reveal` when the container mounts
 * or when `deps` change (e.g. switching games). Transform + opacity only.
 */
export function Reveal({
  children,
  className,
  deps = [],
  stagger = 0.04,
}: {
  children: React.ReactNode
  className?: string
  deps?: unknown[]
  stagger?: number
}) {
  const scope = useRef<HTMLDivElement>(null)

  useGSAP(
    () => {
      const mm = gsap.matchMedia()
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        gsap.from('[data-reveal]', {
          y: 14,
          autoAlpha: 0,
          duration: 0.45,
          ease: 'power3.out',
          stagger,
          clearProps: 'transform,opacity,visibility',
        })
      })
      return () => mm.revert()
    },
    { scope, dependencies: deps, revertOnUpdate: true },
  )

  return (
    <div ref={scope} className={className}>
      {children}
    </div>
  )
}
