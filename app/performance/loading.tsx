import { Bone, CardSkeleton, HeroSkeleton, SectionSkeleton, SkeletonPage, TableSkeleton } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage gap="gap-8" label="Loading performance">
      <HeroSkeleton eyebrow="Track record" title="Performance" accent="teal">
        <Bone className="h-[42px] w-72 max-w-full rounded-full" />
      </HeroSkeleton>
      <SectionSkeleton>
        <CardSkeleton lines={3} />
      </SectionSkeleton>
      <SectionSkeleton>
        <TableSkeleton rows={5} />
      </SectionSkeleton>
    </SkeletonPage>
  )
}
