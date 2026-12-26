// Kalshi mode is the home page plus everything under /markets; Sportsbook mode is the rest.
export type Mode = 'sportsbook' | 'markets'

export const MARKETS_PREFIX = '/markets'
export const HOME: Record<Mode, string> = { markets: '/', sportsbook: '/sportsbook' }
/** Tabs that exist in both modes (sportsbook paths), besides each mode's home. */
export const SHARED_TABS = ['/feed', '/edge', '/trends', '/props', '/performance'] as const

const under = (pathname: string, base: string) => pathname === base || pathname.startsWith(`${base}/`)

/** Null for pages both modes link to (a player, the status page): they keep the mode you came from. */
export function modeOf(pathname: string): Mode | null {
  if (pathname === HOME.markets || under(pathname, MARKETS_PREFIX)) return 'markets'
  return [HOME.sportsbook, '/game', ...SHARED_TABS].some((base) => under(pathname, base)) ? 'sportsbook' : null
}

/** A tab ('/' or one of SHARED_TABS) as it appears in `mode`. */
export function tabHref(href: string, mode: Mode): string {
  if (href === '/') return HOME[mode]
  return mode === 'sportsbook' ? href : `${MARKETS_PREFIX}${href}`
}

export const isTabActive = (href: string, pathname: string) =>
  href === HOME.markets ? pathname === href : under(pathname, href)

/** The same tab in mode `to`; pages without a counterpart go to that mode's home. */
export function counterpartPath(pathname: string, to: Mode): string {
  const base = under(pathname, MARKETS_PREFIX) ? pathname.slice(MARKETS_PREFIX.length) : pathname
  return (SHARED_TABS as readonly string[]).includes(base) ? tabHref(base, to) : HOME[to]
}
