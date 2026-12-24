import Link from 'next/link'
import { supabase } from '@/lib/supabase'
import { CalibrationChart } from '@/components/CalibrationChart'
import { pocketLabel, STATUS_LABEL, type CalibrationRow, type PocketRow } from '@/lib/kalshi/edge'
import { EmptyNote, MarketsHeader } from '@/components/ModelPicks'
import { StatTile } from '@/components/layout/StatTile'

interface ScannerStats { n: number; roi: number; roiFirst: number; roiSecond: number; clv: number | null; first: string; last: string }

/** Graded book-price scanner paper trades: sportsbook fair value vs the Kalshi ask. */
async function loadScanner(): Promise<ScannerStats | null> {
  const rows: { scanned_at: string; price: number; fee: number | null; pnl: number; clv_mid: number | null }[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('kalshi_paper_trades')
      .select('scanned_at, price, fee, pnl, clv_mid').not('won', 'is', null)
      .order('scanned_at').range(from, from + 999)
    if (error) { console.error('[markets/edge] scanner', error.message); return null }
    rows.push(...((data ?? []) as typeof rows))
    if (!data || data.length < 1000) break
  }
  if (rows.length === 0) return null
  const roiOf = (rs: typeof rows) => {
    const staked = rs.reduce((a, r) => a + Number(r.price) + Number(r.fee ?? 0), 0)
    return staked ? rs.reduce((a, r) => a + Number(r.pnl), 0) / staked : 0
  }
  const half = Math.floor(rows.length / 2)
  const withClv = rows.filter((r) => r.clv_mid != null)
  return {
    n: rows.length, roi: roiOf(rows), roiFirst: roiOf(rows.slice(0, half)), roiSecond: roiOf(rows.slice(half)),
    clv: withClv.length ? withClv.reduce((a, r) => a + Number(r.clv_mid) - Number(r.price), 0) / withClv.length : null,
    first: rows[0].scanned_at.slice(0, 10), last: rows[rows.length - 1].scanned_at.slice(0, 10),
  }
}

const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** Go-live bar set before the test started (Oct 21): 300+ graded, ROI ≥ +3%, both halves > 0, mean CLV > 0. */
function ScannerVerdict({ s }: { s: ScannerStats | null }) {
  if (!s) return null
  const passes = s.n >= 300 && s.roi >= 0.03 && s.roiFirst > 0 && s.roiSecond > 0 && (s.clv ?? 0) > 0
  const decided = s.n >= 300
  const tone = (v: number) => (v >= 0.02 ? 'lock' : v <= -0.02 ? 'fade' : 'neutral') as 'lock' | 'fade' | 'neutral'
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-3 flex-wrap">
        <h2 className="text-lg font-bold text-white">Book-price scanner (paper)</h2>
        <span className="text-xs text-white/45">{s.n.toLocaleString()} graded · {fmtDay(s.first)} – {fmtDay(s.last)}</span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatTile value={s.roi * 100} decimals={1} suffix="%" label="Return" tone={tone(s.roi)} />
        <StatTile value={s.roiFirst * 100} decimals={1} suffix="%" label="First half" tone={tone(s.roiFirst)} />
        <StatTile value={s.roiSecond * 100} decimals={1} suffix="%" label="Second half" tone={tone(s.roiSecond)} />
        <StatTile value={s.clv == null ? null : s.clv * 100} decimals={1} suffix="¢" label="Price move after entry" hint="Positive = Kalshi moved your way" tone={s.clv == null ? 'neutral' : tone(s.clv)} />
      </div>
      <p className={`rounded-xl border px-4 py-3 text-sm max-w-3xl ${!decided ? 'border-white/[0.08] text-white/60' : passes ? 'border-[var(--color-lock)]/30 bg-[var(--color-lock)]/[0.06] text-white/80' : 'border-[var(--color-fade)]/30 bg-[var(--color-fade)]/[0.06] text-white/80'}`}>
        {!decided
          ? `Still collecting: the verdict comes at 300 graded trades (${s.n} so far).`
          : passes
            ? 'Passed the go-live bar set in October: 300+ trades, +3% return, both halves positive and prices moving its way.'
            : 'Failed the go-live bar set in October (300+ trades, +3% return, both halves positive, prices moving its way). Sportsbook prices, de-vigged, do not beat Kalshi after its fee; the gaps it flagged were mostly errors in its own fair price. Not worth real money.'}
      </p>
    </section>
  )
}

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Kalshi edge study' }

const pct = (v: number) => `${v >= 0 ? '+' : ''}${(Number(v) * 100).toFixed(1)}%`

export default async function MarketsEdge() {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' })
  const [{ data: cal, error: calError }, { data: pockets }, { data: paper }, scanner] = await Promise.all([
    supabase.from('kalshi_calibration').select('season, band, n, mean_ask, mean_mid, yes_rate'),
    supabase.from('kalshi_pockets').select('id, status, disc_n, disc_roi, disc_p, conf_n, conf_roi, fwd_n, fwd_roi'),
    supabase.from('kalshi_pocket_trades').select('pocket_id, ticker, side, price').eq('game_date', today).order('ticker'),
    loadScanner(),
  ])
  const all = (pockets ?? []) as PocketRow[]
  const shown = all.filter((p) => p.status !== 'rejected').sort((a, b) => Number(b.disc_roi) - Number(a.disc_roi))
  const rejected = all.length - shown.length

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 space-y-10">
      <MarketsHeader
        title="Is Kalshi priced right?"
        description="Mostly, yes. We check every settled player prop since Nov 2025 for groups of contracts that pay better than they should. A group has to win last season, this season and in paper trading before we’d trust it."
      />

      <ScannerVerdict s={scanner} />

      {calError ? (
        <EmptyNote title="The study isn’t loading right now">It’s safe, just out of reach for the moment. Try again in a few minutes.</EmptyNote>
      ) : !cal?.length && all.length === 0 ? (
        // One clear empty state instead of three sections saying "not run yet".
        <div className="rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-5">
          <p className="text-sm font-semibold text-[var(--text-primary)]">Waiting on last season&apos;s data</p>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            The study runs automatically once every settled 2025-26 Kalshi player prop has loaded; that backfill is
            still in progress. After that it updates weekly, and this page will show the calibration chart, any pockets
            that pass, and their paper trades.
          </p>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
            <Link href="/markets" className="text-sm font-semibold text-[#A29BFE] hover:text-white">Today&apos;s LOCKs →</Link>
            <Link href="/markets/props" className="text-sm font-semibold text-[#A29BFE] hover:text-white">All player props →</Link>
          </div>
        </div>
      ) : (<>
      <section>
        <h2 className="mb-3 text-lg font-bold text-white">Calibration</h2>
        {cal?.length ? <CalibrationChart rows={cal as CalibrationRow[]} /> :
          <p className="text-sm text-[var(--text-secondary)]">The study has not run yet.</p>}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-white">Pockets</h2>
        {all.length > 0 && <p className="mb-3 text-xs text-[var(--text-tertiary)]">{rejected} of {all.length} tested pockets rejected.</p>}
        {all.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">The study has not run yet.</p>
        ) : shown.length === 0 ? (
          <p className="text-sm text-[var(--text-secondary)]">No pocket passed the pre-registered test.</p>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-white/[0.07] bg-[var(--bg-surface)]/70 p-4">
            <table className="w-full min-w-[640px] text-xs tabular-nums">
              <thead className="text-left text-[var(--text-tertiary)]">
                <tr><th className="py-1 pr-3">Pocket</th><th className="pr-3">2025-26</th><th className="pr-3">2026-27</th><th className="pr-3">Forward</th><th>Status</th></tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={p.id} className="border-t border-white/5">
                    <td className="py-1.5 pr-3 font-semibold text-[var(--text-primary)]">{pocketLabel(p.id)}</td>
                    <td className="pr-3">{pct(p.disc_roi)} <span className="text-[var(--text-tertiary)]">n={p.disc_n}</span></td>
                    <td className="pr-3">{pct(p.conf_roi)} <span className="text-[var(--text-tertiary)]">n={p.conf_n}</span></td>
                    <td className="pr-3">{p.fwd_n ? <>{pct(p.fwd_roi)} <span className="text-[var(--text-tertiary)]">n={p.fwd_n}</span></> : '—'}</td>
                    <td>{STATUS_LABEL[p.status] ?? p.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-3 text-lg font-bold text-white">Today&apos;s paper rungs</h2>
        {paper?.length ? (
          <ul className="space-y-1 text-xs">
            {paper.map((t) => (
              <li key={`${t.pocket_id}|${t.ticker}|${t.side}`} className="flex flex-wrap gap-x-3">
                <span className="rounded bg-white/10 px-1.5 text-[10px] font-semibold uppercase">paper</span>
                <span className="font-semibold text-[var(--text-primary)]">{t.ticker}</span>
                <span>{String(t.side).toUpperCase()} at {Math.round(Number(t.price) * 100)}¢</span>
                <span className="text-[var(--text-tertiary)]">{pocketLabel(t.pocket_id)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-[var(--text-secondary)]">
            {shown.some((p) => p.status === 'confirmed' || p.status === 'live')
              ? 'Paper rungs are logged in the 30 minutes before each tip.'
              : 'No pocket has confirmed yet, so nothing is being paper traded.'}
          </p>
        )}
      </section>
      </>)}
    </div>
  )
}
