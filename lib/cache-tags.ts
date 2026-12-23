/**
 * lib/cache-tags.ts — server-side data cache for pages whose data only changes
 * when the pipeline writes (grading, results, parlay generation).
 *
 * Pages wrap their loaders in `cachedUnlessEmpty(...)`; the pipeline routes that
 * write the underlying tables call `expireResultsCache()` when they succeed, so
 * the next visitor gets fresh data instead of waiting out the time limit.
 *
 * SERVER-ONLY (imports next/cache).
 */

import { revalidateTag, unstable_cache } from 'next/cache'

/** Graded results: prop_grades, prop_results, performance_snapshot, curated_parlays. */
export const RESULTS_TAG = 'results'

/** Backstop if a pipeline route never fires: results change once a night. */
export const RESULTS_TTL_SECONDS = 1800

/**
 * Drop every cache entry tagged as graded results. `expire: 0` means the next
 * read recomputes instead of serving the old value once more.
 * Never throws: a cache hiccup must not fail a pipeline step.
 */
export function expireResultsCache(): void {
  try {
    revalidateTag(RESULTS_TAG, { expire: 0 })
  } catch (err) {
    console.error('[cache] could not expire results cache:', err)
  }
}

class EmptyResult extends Error {
  constructor(readonly value: unknown) {
    super('empty result, not cached')
  }
}

/**
 * Cache a loader's result, except when it comes back empty. The Supabase loaders
 * swallow query errors and return empty values, so caching an empty result would
 * pin a transient failure on screen for the whole time limit.
 *
 * The result must survive JSON (no Map, Set or Date).
 */
export function cachedUnlessEmpty<T>(
  load: () => Promise<T>,
  isEmpty: (value: T) => boolean,
  key: string,
): () => Promise<T> {
  const cached = unstable_cache(
    async () => {
      const value = await load()
      if (isEmpty(value)) throw new EmptyResult(value)
      return value
    },
    [key],
    { revalidate: RESULTS_TTL_SECONDS, tags: [RESULTS_TAG] },
  )
  return async () => {
    try {
      return await cached()
    } catch (err) {
      if (err instanceof EmptyResult) return err.value as T
      throw err
    }
  }
}
