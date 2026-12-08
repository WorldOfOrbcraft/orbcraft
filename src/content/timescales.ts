import type {EphemerisRef, InstantScale} from './types'

/**
 * Instant time scales for ephemerides: UTC ↔ TAI through the leap-second table, TT = TAI + 32.184 s,
 * and TDB from TT with the standard two-term periodic approximation (error below 30 µs, far finer
 * than any display). Instants are ISO 8601 strings; UTC instants inside a leap second are not
 * representable. The table ends with the last leap second known to this release; pass a newer
 * table through `leapSeconds` when IERS announces one.
 */

/** [UTC start (ISO date), TAI − UTC seconds] since 1972. */
export const LEAP_SECONDS: readonly (readonly [string, number])[] = [
  ['1972-01-01', 10], ['1972-07-01', 11], ['1973-01-01', 12], ['1974-01-01', 13], ['1975-01-01', 14], ['1976-01-01', 15],
  ['1977-01-01', 16], ['1978-01-01', 17], ['1979-01-01', 18], ['1980-01-01', 19], ['1981-07-01', 20], ['1982-07-01', 21],
  ['1983-07-01', 22], ['1985-07-01', 23], ['1988-01-01', 24], ['1990-01-01', 25], ['1991-01-01', 26], ['1992-07-01', 27],
  ['1993-07-01', 28], ['1994-07-01', 29], ['1996-01-01', 30], ['1997-07-01', 31], ['1999-01-01', 32], ['2006-01-01', 33],
  ['2009-01-01', 34], ['2012-07-01', 35], ['2015-07-01', 36], ['2017-01-01', 37],
]
const TT_MINUS_TAI = 32.184

export interface ScaleOptions {leapSeconds?: readonly (readonly [string, number])[]}

/** Milliseconds since 1970 for an ISO instant read on its own scale's clock (no zone means Z). */
export function instantMs(iso: string): number {
  const withZone = /[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) || /^-?\d{4,6}-\d{2}-\d{2}$/.test(iso) ? iso : `${iso}Z`
  const ms = Date.parse(withZone)
  if (!Number.isFinite(ms)) throw new RangeError(`Not an ISO instant: ${iso}`)
  return ms
}
function isoOf(ms: number): string {return new Date(Math.round(ms)).toISOString()}

/** TAI − UTC in seconds at a UTC instant; before 1972 the offset is undefined and this throws. */
export function taiMinusUtc(utcMs: number, options: ScaleOptions = {}): number {
  const table = parsedLeapSeconds(options.leapSeconds ?? LEAP_SECONDS)
  let offset: number | undefined
  for (let i = 0; i < table.ms.length; i++) if (utcMs >= table.ms[i]) offset = table.seconds[i]
  if (offset === undefined) throw new RangeError('UTC before 1972 has no integer leap-second offset')
  return offset
}

interface ParsedLeapSeconds {starts: string[]; seconds: number[]; ms: Float64Array}
const parsedTables = new WeakMap<object, ParsedLeapSeconds>()
/**
 * The table with its start dates parsed once. A cached parse is reused only while every row
 * still holds the same start string and offset, so a table edited in place is parsed again.
 */
function parsedLeapSeconds(table: readonly (readonly [string, number])[]): ParsedLeapSeconds {
  const cached = parsedTables.get(table)
  if (cached && cached.starts.length === table.length) {
    let same = true
    for (let i = 0; i < table.length && same; i++) same = table[i][0] === cached.starts[i] && Object.is(table[i][1], cached.seconds[i])
    if (same) return cached
  }
  const starts: string[] = [], seconds: number[] = []
  for (const [start, offset] of table) {starts.push(start); seconds.push(offset)}
  const parsed = {starts, seconds, ms: Float64Array.from(starts, start => Date.parse(`${start}T00:00:00Z`))}
  parsedTables.set(table, parsed)
  return parsed
}
/** 2000-01-01T12:00:00Z (J2000.0) in milliseconds since 1970. */
const J2000_MS = 946_728_000_000
/** TDB − TT in seconds at a TT instant. */
export function tdbMinusTt(ttMs: number): number {
  const days = (ttMs - J2000_MS) / 86_400_000
  const g = (357.53 + 0.98560028 * days) * Math.PI / 180
  return 0.001657 * Math.sin(g) + 0.000014 * Math.sin(2 * g)
}

function toTaiMs(ms: number, scale: InstantScale, options: ScaleOptions): number {
  switch (scale) {
    case 'TAI': return ms
    case 'UTC': return ms + taiMinusUtc(ms, options) * 1000
    case 'TT': return ms - TT_MINUS_TAI * 1000
    case 'TDB': {
      // TT = TDB − (TDB − TT); one fixed-point step is exact to well below a microsecond.
      const tt = ms - tdbMinusTt(ms) * 1000
      return tt - TT_MINUS_TAI * 1000
    }
  }
}
function fromTaiMs(tai: number, scale: InstantScale, options: ScaleOptions): number {
  switch (scale) {
    case 'TAI': return tai
    case 'UTC': {
      let utc = tai - 37_000
      for (let i = 0; i < 3; i++) utc = tai - taiMinusUtc(utc, options) * 1000
      return utc
    }
    case 'TT': return tai + TT_MINUS_TAI * 1000
    case 'TDB': {
      const tt = tai + TT_MINUS_TAI * 1000
      return tt + tdbMinusTt(tt) * 1000
    }
  }
}

/** Converts an ISO instant between scales and returns it as ISO (millisecond precision). */
export function convertInstant(iso: string, from: InstantScale, to: InstantScale, options: ScaleOptions = {}): string {
  if (from === to) return isoOf(instantMs(iso))
  return isoOf(fromTaiMs(toTaiMs(instantMs(iso), from, options), to, options))
}
/** Julian date of an instant on its own scale (JD 2451545.0 = 2000-01-01T12:00 of that scale). */
export function julianDate(iso: string): number {
  return instantMs(iso) / 86_400_000 + 2_440_587.5
}

/** Whether an instant (in `scale`) lies inside an ephemeris coverage window. */
export function ephemerisCovers(ephemeris: EphemerisRef, iso: string, scale: InstantScale = 'UTC', options: ScaleOptions = {}): boolean {
  const at = instantMs(convertInstant(iso, scale, ephemeris.coverage.scale, options))
  return at >= instantMs(ephemeris.coverage.start) && at <= instantMs(ephemeris.coverage.end)
}
