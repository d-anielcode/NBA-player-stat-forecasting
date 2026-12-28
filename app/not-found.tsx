import Link from 'next/link'

export const metadata = { title: 'Not found' }

export default function NotFound() {
  return (
    <div className="max-w-md mx-auto px-4 py-24 flex flex-col items-center gap-4 text-center">
      <h1 className="text-2xl font-bold text-white">Nothing here</h1>
      <p className="text-sm text-[var(--text-secondary)]">That page, player or game doesn&apos;t exist, or its lines are no longer up.</p>
      <Link href="/" className="rounded-xl bg-primary px-5 py-2.5 text-sm font-bold text-white">See tonight&apos;s picks</Link>
    </div>
  )
}
