import { describe, it, expect } from 'vitest'
import { playerNameVariants } from '../player-aliases'
import { normalizePlayerName } from '../lineups'

describe('playerNameVariants', () => {
  // Regression: enrich matched logs by exact prop spelling, so a "Nikola Jokic"
  // prop missed every game stored as "Nikola Jokić" (and vice versa).
  it('covers accented and plain spellings from either side', () => {
    expect(playerNameVariants('Nikola Jokic')).toEqual(expect.arrayContaining(['Nikola Jokic', 'Nikola Jokić']))
    expect(playerNameVariants('Nikola Jokić')).toEqual(expect.arrayContaining(['Nikola Jokic', 'Nikola Jokić']))
  })

  it('covers initials with and without periods', () => {
    expect(playerNameVariants('RJ Barrett')).toEqual(expect.arrayContaining(['RJ Barrett', 'R.J. Barrett']))
    expect(playerNameVariants('R.J. Barrett')).toEqual(expect.arrayContaining(['RJ Barrett', 'R.J. Barrett']))
  })

  it('strips accents for names missing from the alias table', () => {
    expect(playerNameVariants('Dennis Schröder')).toContain('Dennis Schroder')
  })
})

describe('playerNameVariants suffix and initials forms', () => {
  it('toggles the Jr period', () => {
    expect(playerNameVariants('Jaime Jaquez Jr')).toContain('Jaime Jaquez Jr.')
    expect(playerNameVariants('Jaime Jaquez Jr.')).toContain('Jaime Jaquez Jr')
  })

  it('toggles periods in two-letter initials', () => {
    expect(playerNameVariants('CJ McCollum')).toContain('C.J. McCollum')
    expect(playerNameVariants('C.J. McCollum')).toContain('CJ McCollum')
  })

  it('adds accents for listed names', () => {
    expect(playerNameVariants('Dennis Schroder')).toContain('Dennis Schröder')
  })
})

// Regression: about 10% of props (Jokic, Doncic, Sengun, Sarr, Barrett, Porter Jr.) never
// matched a box score by exact name and were graded "did not play".
describe('normalizePlayerName', () => {
  it.each([
    ['Nikola Jokic', 'Nikola Jokić'], ['RJ Barrett', 'R.J. Barrett'], ['Alex Sarr', 'Alexandre Sarr'],
    ['Nic Claxton', 'Nicolas Claxton'], ['Michael Porter Jr.', 'Michael Porter Jr'], ['Darius Acuff', 'Darius Acuff Jr.'],
    ['Green, Jalen', 'Jalen Green'], ['Kevin Porter, Jr.', 'Kevin Porter Jr.'], ['Alperen Sengun', 'Alperen Sengün'],
  ])('%s = %s', (a, b) => expect(normalizePlayerName(a)).toBe(normalizePlayerName(b)))
  it('keeps different players apart', () => {
    expect(normalizePlayerName('Jalen Williams')).not.toBe(normalizePlayerName('Jaylin Williams'))
    expect(normalizePlayerName('Jalen Green')).not.toBe(normalizePlayerName('Josh Green'))
  })
  it('variants include suffix forms the logs may use', () => {
    expect(playerNameVariants('Kevin Porter')).toContain('Kevin Porter Jr.')
  })
})
