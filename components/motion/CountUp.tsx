'use client'

import { useRef } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'

gsap.registerPlugin(useGSAP)

/** Settles quickly onto `value` with GSAP (never shows 0 for a real number). Renders the final value on the server and for reduced motion. */
export function CountUp({
  value,
  className,
  prefix = '',
  suffix = '',
  decimals = 0,
}: {
  value: number
  className?: string
  prefix?: string
  suffix?: string
  decimals?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const fmt = (n: number) => `${prefix}${n.toFixed(decimals)}${suffix}`

  useGSAP(
    () => {
      const el = ref.current
      if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
      const obj = { n: value * 0.8 }
      gsap.to(obj, {
        n: value,
        duration: 0.5,
        ease: 'power2.out',
        onUpdate: () => {
          el.textContent = fmt(obj.n)
        },
      })
    },
    { dependencies: [value] },
  )

  return (
    <span ref={ref} className={`tabular-nums ${className ?? ''}`}>
      {fmt(value)}
    </span>
  )
}
