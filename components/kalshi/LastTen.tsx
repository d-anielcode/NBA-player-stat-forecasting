/** The last ten games as bars, with the number needed drawn across them. */
export function LastTen({ games, strike }: { games: { value: number; hit: boolean }[]; strike: number }) {
  if (games.length === 0) return null
  // Tall enough for the best game, but never so tall that the line hugs the floor.
  const top = Math.max(strike * 1.6, ...games.map((g) => g.value), 1)
  const hits = games.filter((g) => g.hit).length
  return (
    <div role="img" aria-label={`Last ${games.length} games, oldest first: ${games.map((g) => g.value).join(', ')}. ${hits} reached ${strike}.`}>
      <div className="relative flex h-14 items-end gap-1" aria-hidden="true">
        {games.map((g, i) => (
          <div key={i} className="flex h-full flex-1 flex-col items-center justify-end gap-0.5">
            <span className="text-[10px] font-mono leading-none text-white/55">{g.value}</span>
            <div
              className={`w-full rounded-[3px] ${g.hit ? 'bg-[var(--color-lock)]/70' : 'bg-[var(--color-fade)]/70'}`}
              style={{ height: `${Math.max(4, (g.value / top) * 70)}%` }}
            />
          </div>
        ))}
        <div className="absolute inset-x-0 border-t border-dashed border-white/40" style={{ bottom: `${(strike / top) * 70}%` }} />
      </div>
    </div>
  )
}
