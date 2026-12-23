import { Bone, CardGridSkeleton, SkeletonPage } from '@/components/layout/Skeletons'

// Home slate placeholder. It is also the fallback for any route that has no
// loading.tsx of its own, so it carries no page-specific text.
export default function Loading() {
  return (
    <SkeletonPage gap="gap-8">
      <section className="relative isolate overflow-hidden rounded-3xl border border-white/[0.07] bg-[radial-gradient(120%_120%_at_0%_0%,rgba(108,92,231,0.22),transparent_55%),radial-gradient(90%_90%_at_100%_100%,rgba(0,214,143,0.10),transparent_60%)]">
        <div className="px-5 sm:px-8 pt-8 pb-6 sm:pt-12 sm:pb-8 flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Bone className="h-4 w-32" />
            <Bone className="h-9 sm:h-12 w-64 sm:w-80" />
            <Bone className="h-5 w-44" />
          </div>
          <div className="grid grid-cols-2 gap-3 max-w-md">
            {[0, 1].map((i) => (
              <div key={i} className="rounded-2xl border border-white/10 bg-[#0F1117]/60 px-4 py-3">
                <Bone className="h-9 sm:h-10 w-14" />
                <Bone className="mt-1 h-4 w-24" />
              </div>
            ))}
          </div>
          <Bone className="h-8 sm:h-4 w-72 max-w-full" />
        </div>
      </section>

      <div className="flex gap-2 overflow-hidden">
        {Array.from({ length: 4 }, (_, i) => (
          <Bone key={i} className="h-[61px] w-[136px] shrink-0 rounded-xl" />
        ))}
      </div>

      <div className="flex flex-col gap-3">
        <Bone className="h-4 w-40" />
        <CardGridSkeleton count={4} lines={2} />
      </div>
    </SkeletonPage>
  )
}
