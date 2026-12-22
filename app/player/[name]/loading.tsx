import { Bone, CardSkeleton, HeroSkeleton, SectionSkeleton, SkeletonPage } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage gap="gap-8" label="Loading player">
      <Bone className="h-4 w-28" />
      <HeroSkeleton eyebrow="Player" description={false} />
      <SectionSkeleton>
        <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
          {Array.from({ length: 7 }, (_, i) => <Bone key={i} className="h-16 rounded-xl" />)}
        </div>
      </SectionSkeleton>
      <SectionSkeleton>
        <CardSkeleton lines={5} />
        <CardSkeleton lines={5} />
      </SectionSkeleton>
    </SkeletonPage>
  )
}
