import type {AgeBasis, AgeInterval, AgeUnit, LocalizedText, TimeAxis} from './types'

/** Years before 1950 for each display unit. */
const UNIT_YEARS: Record<Exclude<AgeUnit, 'BCE/CE'>, number> = {Ga: 1e9, Ma: 1e6, ka: 1e3, 'a BP': 1}
export const PRESENT_YEAR = 1950

/** Scales by a power of ten and drops binary noise (66.043 Ma → 66043000, not 66043000.00000001). */
function scaled(value: number, factor: number): number {return Number((value * factor).toPrecision(15))}
export function fromMa(older: number, younger = older, basis: AgeBasis = 'stratigraphic', extra: Partial<AgeInterval> = {}): AgeInterval {
  return {older: scaled(older, 1e6), younger: scaled(younger, 1e6), basis, display: 'Ma', ...extra}
}
export function fromKa(older: number, younger = older, basis: AgeBasis = 'radiometric', extra: Partial<AgeInterval> = {}): AgeInterval {
  return {older: scaled(older, 1e3), younger: scaled(younger, 1e3), basis, display: 'ka', ...extra}
}
/** Calendar years (negative for BCE, no year zero) to a BP. */
export function calendarYearToBP(year: number): number {
  if (year === 0) throw new RangeError('The proleptic Gregorian calendar has no year 0')
  return PRESENT_YEAR - (year < 0 ? year + 1 : year)
}
export function bpToCalendarYear(bp: number): number {
  const astronomical = PRESENT_YEAR - bp
  return astronomical <= 0 ? astronomical - 1 : astronomical
}
export function fromCalendar(olderYear: number, youngerYear = olderYear, basis: AgeBasis = 'historical'): AgeInterval {
  return {older: calendarYearToBP(olderYear), younger: calendarYearToBP(youngerYear), basis, display: 'BCE/CE'}
}
/** Values in the given unit to a BP; source values are never rewritten. */
export function toBP(value: number, unit: AgeUnit): number {
  return unit === 'BCE/CE' ? calendarYearToBP(value) : scaled(value, UNIT_YEARS[unit])
}
export function fromBP(bp: number, unit: AgeUnit): number {
  return unit === 'BCE/CE' ? bpToCalendarYear(bp) : bp / UNIT_YEARS[unit]
}
export function midpoint(interval: Pick<AgeInterval, 'older' | 'younger'>): number {return (interval.older + interval.younger) / 2}
export function duration(interval: Pick<AgeInterval, 'older' | 'younger'>): number {return interval.older - interval.younger}
export function containsAge(interval: Pick<AgeInterval, 'older' | 'younger'>, bp: number): boolean {return bp <= interval.older && bp >= interval.younger}
export function overlaps(a: Pick<AgeInterval, 'older' | 'younger'>, b: Pick<AgeInterval, 'older' | 'younger'>): boolean {return a.older >= b.younger && b.older >= a.younger}
/** Outer envelope including stated uncertainty. */
export function envelope(interval: AgeInterval): {older: number; younger: number} {
  return {older: interval.older + (interval.olderUncertainty ?? 0), younger: interval.younger - (interval.youngerUncertainty ?? 0)}
}

/** Unit that keeps a value readable: Ga ≥ 1e9, Ma ≥ 1e6, ka ≥ 1e4, BCE/CE for the last 12,000 years. */
export function preferredUnit(bp: number): AgeUnit {
  const a = Math.abs(bp)
  return a >= 1e9 ? 'Ga' : a >= 1e6 ? 'Ma' : a >= 1.2e4 ? 'ka' : 'BCE/CE'
}
function trim(value: number, digits: number): string {
  return Number(value.toFixed(digits)).toString()
}
export function formatAgeValue(bp: number, unit = preferredUnit(bp), language: keyof LocalizedText = 'en'): string {
  if (unit === 'BCE/CE') {
    const year = bpToCalendarYear(bp)
    const label = Math.round(Math.abs(year)).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')
    if (language === 'zh') return year < 0 ? `公元前 ${label} 年` : `公元 ${label} 年`
    return year < 0 ? `${label} BCE` : `${label} CE`
  }
  // Up to four decimals: enough for 251.902 Ma or 66.043 Ma without inventing precision.
  return `${trim(fromBP(bp, unit), 4)} ${unit}`
}
/** Formats an interval in one unit chosen from its older bound, with ± where stated. */
export function formatAge(interval: AgeInterval, language: keyof LocalizedText = 'en'): string {
  const unit = interval.display ?? preferredUnit(interval.older)
  if (unit === 'BCE/CE') {
    const older = formatAgeValue(interval.older, unit, language)
    return interval.older === interval.younger ? older : `${older}–${formatAgeValue(interval.younger, unit, language)}`
  }
  const value = (bp: number, u?: number) => `${trim(fromBP(bp, unit), 4)}${u ? ` ± ${trim(fromBP(u, unit), 4)}` : ''}`
  if (interval.older === interval.younger) return `${value(interval.older, interval.olderUncertainty)} ${unit}`
  return `${value(interval.older, interval.olderUncertainty)}–${value(interval.younger, interval.youngerUncertainty)} ${unit}`
}

export type TimeScaleMode = 'linear' | 'log'
export interface TimeWindow {older: number; younger: number}
/**
 * Axis mapping. Log mode measures `bp - origin + knee`, so ages near `origin` keep resolution.
 * Keep `origin` fixed while zooming (default: the window's younger edge).
 */
export interface TimeAxisMapping {mode?: TimeScaleMode; knee?: number; origin?: number}
function warp(bp: number, origin: number, knee: number): number {return Math.log(Math.max(knee, bp - origin + knee))}
function unwarp(s: number, origin: number, knee: number): number {return Math.exp(s) + origin - knee}
/** Maps an age to [0,1] across a window, 0 at the older edge. */
export function timeToUnit(bp: number, window: TimeWindow, mapping: TimeAxisMapping = {}): number {
  if ((mapping.mode ?? 'linear') === 'linear') return (window.older - bp) / (window.older - window.younger)
  const knee = mapping.knee ?? 1000, origin = mapping.origin ?? window.younger
  const hi = warp(window.older, origin, knee), lo = warp(window.younger, origin, knee)
  return (hi - warp(bp, origin, knee)) / (hi - lo)
}
export function unitToTime(position: number, window: TimeWindow, mapping: TimeAxisMapping = {}): number {
  if ((mapping.mode ?? 'linear') === 'linear') return window.older - position * (window.older - window.younger)
  const knee = mapping.knee ?? 1000, origin = mapping.origin ?? window.younger
  const hi = warp(window.older, origin, knee), lo = warp(window.younger, origin, knee)
  return unwarp(hi - position * (hi - lo), origin, knee)
}
/** Zooms by `factor` (>1 zooms in) around an anchor age, keeping the anchor at the same position. */
export function zoomWindow(window: TimeWindow, anchor: number, factor: number, mapping: TimeAxisMapping = {}, limits?: TimeWindow): TimeWindow {
  const linear = (mapping.mode ?? 'linear') === 'linear'
  const knee = mapping.knee ?? 1000, origin = mapping.origin ?? window.younger
  const f = linear ? (t: number) => t : (t: number) => warp(t, origin, knee)
  const g = linear ? (s: number) => s : (s: number) => unwarp(s, origin, knee)
  const hi = f(window.older), lo = f(window.younger), a = f(anchor)
  let older = g(a + (hi - a) / factor), younger = g(a - (a - lo) / factor)
  if (limits) {older = Math.min(limits.older, older); younger = Math.max(limits.younger, younger)}
  return {older, younger}
}
/** Pans by a fraction of the axis length (positive moves toward the present). */
export function panWindow(window: TimeWindow, fraction: number, mapping: TimeAxisMapping = {}, limits?: TimeWindow): TimeWindow {
  let older = unitToTime(fraction, window, mapping), younger = unitToTime(1 + fraction, window, mapping)
  if (limits) {
    if (older > limits.older) {younger -= older - limits.older; older = limits.older}
    if (younger < limits.younger) {older += limits.younger - younger; younger = limits.younger}
    older = Math.min(older, limits.older)
  }
  return {older, younger}
}

type Fictional = Extract<TimeAxis, {kind: 'fictional'}>
/** Calendar year of a fictional setting to its axis value (larger is older). */
export function fictionalYearToAxis(calendar: Fictional, year: number): number {return (calendar.epochOffset ?? 0) - year}
export function axisToFictionalYear(calendar: Fictional, value: number): number {return (calendar.epochOffset ?? 0) - value}
export function fromFictional(calendar: Fictional, olderYear: number, youngerYear = olderYear): AgeInterval {
  return {older: fictionalYearToAxis(calendar, olderYear), younger: fictionalYearToAxis(calendar, youngerYear), basis: 'fictional'}
}
export function formatAxisValue(axis: TimeAxis | undefined, value: number, language: keyof LocalizedText = 'en'): string {
  if (!axis || axis.kind === 'earth-bp') return formatAgeValue(value, undefined, language)
  const year = axisToFictionalYear(axis, value)
  const era = year < 0 && axis.eraBefore ? axis.eraBefore : axis.era
  const label = (language === 'zh' ? era.zh : undefined) ?? era.en
  const n = Math.abs(Math.round(year * 100) / 100).toLocaleString(language === 'zh' ? 'zh-CN' : 'en-US')
  return language === 'zh' ? `${label} ${year < 0 && !axis.eraBefore ? '-' : ''}${n} 年` : `${year < 0 && !axis.eraBefore ? '-' : ''}${n} ${label}`
}
export function formatInterval(axis: TimeAxis | undefined, interval: AgeInterval, language: keyof LocalizedText = 'en'): string {
  if (!axis || axis.kind === 'earth-bp') return formatAge(interval, language)
  const older = formatAxisValue(axis, interval.older, language)
  return interval.older === interval.younger ? older : `${older} – ${formatAxisValue(axis, interval.younger, language)}`
}
