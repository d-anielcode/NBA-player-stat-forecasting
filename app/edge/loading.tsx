import { Bone, HeroSkeleton, SkeletonPage, TableSkeleton } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage label="Loading edge picks">
      <HeroSkeleton eyebrow="Model vs. market" title="Edge" accent="amber">
        <Bone className="h-10 w-full max-w-2xl rounded-xl" />
      </HeroSkeleton>
      <Bone className="h-9 w-64 rounded-full" />
      <TableSkeleton rows={5} />
    </SkeletonPage>
  )
}
