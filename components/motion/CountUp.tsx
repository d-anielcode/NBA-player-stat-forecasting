'use client'

import { useRef } from 'react'
import gsap from 'gsap'
import { useGSAP } from '@gsap/react'

gsap.registerPlugin(useGSAP)

/** Counts from 0 to `value` with GSAP. Renders the final value on the server and for reduced motion. */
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
      const obj = { n: 0 }
      gsap.to(obj, {
        n: value,
        duration: 1.1,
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
