import { CardSkeleton, HeroSkeleton, SkeletonPage } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage gap="gap-8" label="Loading Kalshi picks">
      <HeroSkeleton
        eyebrow="Prediction markets · Kalshi"
        accent="violet"
        tileHints="always"
        descriptionPhoneLines={2}
        tilesClassName="grid grid-cols-2 gap-3 sm:grid-cols-3 [&>*:last-child]:hidden sm:[&>*:last-child]:block"
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => <CardSkeleton key={i} lines={7} />)}
      </div>
    </SkeletonPage>
  )
}
