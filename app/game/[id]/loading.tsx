import { Bone, HeroSkeleton, SkeletonPage, TableSkeleton } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage label="Loading game">
      <Bone className="h-4 w-28" />
      <HeroSkeleton eyebrow="Game" />
      <TableSkeleton rows={8} />
    </SkeletonPage>
  )
}
