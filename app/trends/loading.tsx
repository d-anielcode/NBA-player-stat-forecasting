import { CardGridSkeleton, CardSkeleton, HeroSkeleton, SectionSkeleton, SkeletonPage } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage gap="gap-8" label="Loading trends">
      <HeroSkeleton eyebrow="Streaks and accuracy" title="Trends" accent="blue" />
      <SectionSkeleton>
        <CardSkeleton lines={3} />
      </SectionSkeleton>
      <SectionSkeleton>
        <CardGridSkeleton count={6} lines={2} />
      </SectionSkeleton>
    </SkeletonPage>
  )
}
