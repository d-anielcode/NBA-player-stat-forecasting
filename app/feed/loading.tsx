import { Bone, CardGridSkeleton, HeroSkeleton, SectionSkeleton, SkeletonPage } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage label="Loading feed">
      <HeroSkeleton
        eyebrow="Model-built parlays"
        title="Feed"
        accent="teal"
        tileHints="always"
        description="The daily pick and the parlays the model builds from the strongest props each morning, with its estimated chance that every leg hits."
        tilesClassName="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 max-w-2xl [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1"
      >
        <Bone className="h-4 w-64" />
      </HeroSkeleton>
      <SectionSkeleton>
        <CardGridSkeleton count={4} lines={4} />
      </SectionSkeleton>
    </SkeletonPage>
  )
}
