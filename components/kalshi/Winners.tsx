import { CardFooter, CardShell, Figure, STATUS } from '@/components/kalshi/LockCard'
import { Panel, pct1 } from '@/components/kalshi/LockRecord'
import { cents, dayLabel, signedPct, team, TextLink, tipTime } from '@/components/ModelPicks'
import { Reveal } from '@/components/motion/Reveal'
import { breakEven } from '@/lib/kalshi/ladder'
import { profitPer100 } from '@/lib/kalshi/locks'
import type { WinnerRow } from '@/lib/kalshi/locks-data'
import { summarizeRecord } from '@/lib/kalshi/model-picks'
import { WINNER_BACKTEST as B, WINNER_RULE } from '@/lib/kalshi/winners'
import type { WinnerBoard, WinnerCardData } from '@/lib/kalshi/winners-data'
import { normalizeTeamAbbr, TEAM_ABBR } from '@/lib/team-abbr'

const WINNER_STATUS: typeof STATUS = {
  ...STATUS,
  preview: { ...STATUS.preview, title: `Qualifies right now. Teams are saved in the last ${WINNER_RULE.windowHours} hours before tip, so this can still change.` },
  locked: { ...STATUS.locked, label: 'Saved' },
  won: { ...STATUS.won, label: 'Won' },
  lost: { ...STATUS.lost, label: 'Lost' },
  void: { ...STATUS.void, label: 'No result', title: 'The game wasn’t played, so Kalshi settled at a fair price. Not counted.' },
}

function WinnerCard({ card: c }: { card: WinnerCardData }) {
  const s = WINNER_STATUS[c.status]
  const code = TEAM_ABBR[c.team] ?? ''
  const opponent = normalizeTeamAbbr(c.home) === code ? c.away : c.home
  return (
    <CardShell status={c.status}>
      <header className="flex items-center gap-3">
        <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-primary/40 bg-gradient-to-br from-primary/40 to-primary/10 text-xs font-bold text-white">{code}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold text-white">{c.team}</h3>
          <p className="truncate text-xs text-white/55">{team(c.away)} @ {team(c.home)}{c.tip && ` · ${tipTime(c.tip)}`}</p>
        </div>
        <span title={s.title} className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-bold tracking-wide ${s.tone}`}>{s.label}</span>
      </header>
      <p className="text-2xl font-bold tracking-tight text-white">Beat {team(opponent)}</p>
      <dl className="mt-auto grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3">
        <Figure label="Buy YES at" value={cents(c.price)} />
        <Figure label="Break-even" value={pct1(breakEven(c.price))} />
        <Figure label="$100 wins" value={`$${profitPer100(c.price).toFixed(2)}`} />
      </dl>
      <CardFooter status={c.status} price={c.price} priceNow={c.priceNow} series="kxnbagame" />
    </CardShell>
  )
}

/** Live results next to the replay, each with the hit rate the prices require. */
export function WinnerRecord({ rows, ok }: { rows: WinnerRow[]; ok: boolean }) {
  const r = summarizeRecord(rows)
  const first = rows.at(-1)?.game_date
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Panel title={first ? `Live since ${dayLabel(first)}` : 'Live record'} value={r.winRate == null ? '—' : pct1(r.winRate)} tone={(r.roi ?? 0) > 0 ? 'text-[var(--color-lock)]' : 'text-white/85'}>
          {!ok ? 'The record can’t be reached right now. It will be back shortly.'
            : r.n === 0 ? 'Starts with the next team that qualifies. Every one is saved before tip and graded automatically.'
            : <>{r.wins} of {r.n} won, {pct1(r.staked / r.n)} needed to break even, {signedPct(r.roi ?? 0)} return.{r.n < 50 && ' Too few to judge yet.'}</>}
        </Panel>
        <Panel title="Replay on past games" value={pct1(B.hit_rate)} tone="text-white/85">
          {B.hits} of {B.picks} won from {dayLabel(B.start)}, {B.start.slice(0, 4)} to {dayLabel(B.end)}, {B.end.slice(0, 4)}, at real Kalshi prices.{' '}
          {pct1(B.break_even)} was needed to break even. {B.spring} of the {B.picks} came in March and April.
        </Panel>
      </div>
      <p className="max-w-3xl text-xs leading-relaxed text-white/50">
        One loss cancels out about {Math.round(B.break_even / (1 - B.break_even))} wins. The price range was picked on these same games, so expect
        live results to run lower, and let the live record build up before putting money on it.
      </p>
    </>
  )
}

export function Winners({ board: b }: { board: WinnerBoard }) {
  const r = summarizeRecord(b.rows)
  return (
    <section aria-labelledby="winners" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="winners" className="text-lg font-bold text-white">Heavy favourites to win <span className="ml-1 rounded-md border border-white/15 bg-white/[0.06] px-2 py-0.5 align-middle text-[11px] font-bold text-white/70">Trial</span></h2>
        <TextLink href="/markets/performance#team-winners">Trial record</TextLink>
      </div>
      {b.cards.length > 0 ? (
        <Reveal className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {b.cards.map((c) => <WinnerCard key={c.ticker} card={c} />)}
        </Reveal>
      ) : (
        <p className="rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.02] px-4 py-3 text-sm text-white/65">
          {!b.live ? 'Kalshi isn’t answering right now. This page tries again by itself every minute.' : <>
            No team is priced 90–97¢ to win.
            {b.closest && <> The closest is {b.closest.team} at {cents(b.closest.price)}{b.closest.tip && `, ${tipTime(b.closest.tip)}`}.</>}
            {' '}Most days have none.
          </>}
        </p>
      )}
      <p className="max-w-3xl text-xs leading-relaxed text-white/50">
        {r.n > 0
          ? <>{r.wins} of {r.n} have won so far, {pct1(r.staked / r.n)} needed to break even.</>
          : <>No results yet.</>}
        {' '}In a replay, {B.hits} of {B.picks} past teams won and {pct1(B.break_even)} was needed. Let the live record build up before putting money on these.
      </p>
    </section>
  )
}
