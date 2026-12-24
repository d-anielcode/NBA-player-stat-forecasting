import { CardSkeleton, HeroSkeleton } from '@/components/layout/Skeletons'

// Covers /markets and every page under it. Their titles differ, so the title
// is a placeholder bar under the shared eyebrow.
export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
      <span className="sr-only">Loading prediction markets…</span>
      <HeroSkeleton
        eyebrow="Prediction markets · Kalshi"
        accent="violet"
        tiles={4}
        tilesClassName="grid grid-cols-2 sm:grid-cols-4 gap-3"
      />
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => <CardSkeleton key={i} lines={5} />)}
      </div>
    </div>
  )
}
