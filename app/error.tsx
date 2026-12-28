'use client'

import { useEffect } from 'react'

export default function ErrorPage({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  useEffect(() => { console.error(error) }, [error])
  return (
    <div className="max-w-md mx-auto px-4 py-24 flex flex-col items-center gap-4 text-center">
      <h1 className="text-2xl font-bold text-white">This page didn&apos;t load</h1>
      <p className="text-sm text-[var(--text-secondary)]">It&apos;s usually temporary. Try again in a moment.</p>
      <button type="button" onClick={() => unstable_retry()} className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white">Try again</button>
    </div>
  )
}
