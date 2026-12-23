// Returns unique player names from today's upcoming scored props
import { NextResponse } from 'next/server'
import { supabase, paginatedSelect } from '@/lib/supabase'

export async function GET() {
  const now = new Date().toISOString()

  const rows = await paginatedSelect<{ player_name: string }>(
    (from, to) => supabase
      .from('props')
      .select('player_name')
      .not('confidence_score', 'is', null)
      .or(`commence_time.is.null,commence_time.gt.${now}`)
      .order('id')
      .range(from, to),
    { context: 'load player names' },
  ).catch(() => null)

  if (!rows) return NextResponse.json([], { status: 500 })

  const names = [...new Set(rows.map((r) => r.player_name))]
    .filter(Boolean)
    .sort()

  return NextResponse.json(names)
}
