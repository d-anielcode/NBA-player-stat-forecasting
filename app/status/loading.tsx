import { Bone } from '@/components/layout/Skeletons'

export default function Loading() {
  return (
    <div role="status" aria-busy="true" className="max-w-5xl mx-auto px-4 sm:px-6 py-8 flex flex-col gap-8">
      <span className="sr-only">Loading pipeline status…</span>
      <h1 className="text-3xl font-bold">Pipeline status</h1>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {Array.from({ length: 5 }, (_, i) => <Bone key={i} className="h-[50px] rounded-lg" />)}
      </div>
      <div className="flex flex-col gap-2">
        <Bone className="h-4 w-28" />
        {Array.from({ length: 6 }, (_, i) => <Bone key={i} className="h-5 w-full max-w-md" />)}
      </div>
      <div className="flex flex-col gap-2">
        <Bone className="h-4 w-56" />
        {Array.from({ length: 8 }, (_, i) => <Bone key={i} className="h-6 w-full" />)}
      </div>
    </div>
  )
}
