'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

/** Re-reads the page's server data every `seconds` while the tab is visible, and on return to it. */
export function AutoRefresh({ seconds = 60 }: { seconds?: number }) {
  const router = useRouter()
  useEffect(() => {
    let last = Date.now()
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < seconds * 1000) return
      last = Date.now()
      router.refresh()
    }
    const timer = setInterval(refresh, 5_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router, seconds])
  return null
}
