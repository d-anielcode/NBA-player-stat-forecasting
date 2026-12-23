import { supabase, paginatedSelect } from '@/lib/supabase'

/**
 * Players on the given Eastern day whose game has already tipped off. Reads
 * prop_history, because the live props table drops games once they start.
 */
export async function loadStartedPlayers(gameDate: string, now: Date = new Date()): Promise<Set<string>> {
  const rows = await paginatedSelect<{ player_name: string }>(
    (from, to) => supabase
      .from('prop_history')
      .select('player_name')
      .eq('game_date', gameDate)
      .lte('commence_time', now.toISOString())
      .order('id')
      .range(from, to),
    { context: 'load started players' },
  )
  return new Set(rows.map((r) => r.player_name))
}
