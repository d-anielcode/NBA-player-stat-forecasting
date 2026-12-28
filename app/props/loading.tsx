import { Bone, HeroSkeleton, SkeletonPage, TableSkeleton } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <SkeletonPage label="Loading props">
      <HeroSkeleton eyebrow="Every line, scored" title="All Props" description={2} descriptionPhoneLines={3} />
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 flex flex-col gap-4">
        <Bone className="h-[46px] w-full rounded-xl" />
        <div className="hidden md:flex flex-col gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex items-center gap-2">
              <Bone className="h-3 w-20 mr-4" />
              {Array.from({ length: 4 }, (_, j) => <Bone key={j} className="h-[30px] w-16 rounded-full" />)}
            </div>
          ))}
        </div>
        <Bone className="h-5 w-40" />
      </div>
      <TableSkeleton rows={8} />
    </SkeletonPage>
  )
}
