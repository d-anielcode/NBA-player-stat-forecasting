import { Bone, HeroSkeleton, SkeletonPage, TableSkeleton } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage label="Loading edge picks">
      <HeroSkeleton
        eyebrow="Model vs. market"
        title="Edge"
        accent="amber"
        description="Props where the model's probability beats the price, ranked by the model's estimated expected value (EV)."
      >
        <Bone className="h-[98px] sm:h-[59px] w-full max-w-2xl rounded-xl" />
      </HeroSkeleton>
      <Bone className="h-9 w-64 rounded-full" />
      <TableSkeleton rows={5} />
    </SkeletonPage>
  )
}
