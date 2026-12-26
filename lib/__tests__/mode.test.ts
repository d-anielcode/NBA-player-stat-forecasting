import { describe, it, expect } from 'vitest'
import { counterpartPath, isTabActive, modeOf, tabHref } from '@/lib/mode'

describe('mode', () => {
  it('home and /markets are Kalshi, the tabs and games are sportsbook', () => {
    for (const p of ['/', '/markets/props', '/markets/edge']) expect(modeOf(p)).toBe('markets')
    for (const p of ['/sportsbook', '/props', '/game/abc', '/performance']) expect(modeOf(p)).toBe('sportsbook')
  })
  it('pages both modes link to have none of their own', () => {
    for (const p of ['/player/LeBron%20James', '/status', '/marketsx', '/propsy']) expect(modeOf(p)).toBeNull()
  })
  it('puts tabs in the right mode', () => {
    expect(tabHref('/', 'markets')).toBe('/')
    expect(tabHref('/', 'sportsbook')).toBe('/sportsbook')
    expect(tabHref('/props', 'markets')).toBe('/markets/props')
    expect(tabHref('/props', 'sportsbook')).toBe('/props')
  })
  it('highlights home only on home, other tabs on their subpages too', () => {
    expect(isTabActive('/', '/')).toBe(true)
    expect(isTabActive('/', '/markets/props')).toBe(false)
    expect(isTabActive('/sportsbook', '/sportsbook')).toBe(true)
    expect(isTabActive('/props', '/props/x')).toBe(true)
    expect(isTabActive('/props', '/markets/props')).toBe(false)
  })
  it('maps a page to its counterpart in the other mode', () => {
    expect(counterpartPath('/props', 'markets')).toBe('/markets/props')
    expect(counterpartPath('/markets/edge', 'sportsbook')).toBe('/edge')
    expect(counterpartPath('/', 'sportsbook')).toBe('/sportsbook')
    expect(counterpartPath('/sportsbook', 'markets')).toBe('/')
    expect(counterpartPath('/game/abc', 'markets')).toBe('/')
    expect(counterpartPath('/player/LeBron%20James', 'sportsbook')).toBe('/sportsbook')
  })
})
