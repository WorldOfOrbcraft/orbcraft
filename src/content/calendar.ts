import type {AgeInterval, Calendar, LocalizedText, OrdinalCalendar, OrdinalEra, TimeAxis, TimeSystem} from './types'
import {localeNumber} from './numberFormat'

/**
 * Time systems: every world (Earth, a game setting, a novel) stores time on one axis where
 * larger values are older, and shows it through calendars. Earth is one instance, with
 * years before 1950 on the axis and Ga/Ma/ka, BCE/CE and ISO-date calendars.
 */

type Lang = keyof LocalizedText
const text = (t: LocalizedText, language: Lang) => (language === 'zh' ? t.zh : undefined) ?? t.en
const locale = (language: Lang) => language === 'zh' ? 'zh-CN' : 'en-US'
function trim(value: number, digits: number): string {return Number(value.toFixed(digits)).toString()}

export const gregorianCalendar: Calendar = {id: 'ce', kind: 'year-count', label: {en: 'Common Era', zh: '公元纪年'}, era: {en: 'CE', zh: '公元'}, eraBefore: {en: 'BCE', zh: '公元前'}, epochOffset: 1950, noYearZero: true, gregorianDays: true}
export const earthTimeSystem: TimeSystem = {
  id: 'earth-bp', nature: 'earth', label: {en: 'Years before 1950', zh: '距 1950 年的年数'},
  calendars: [
    {id: 'Ga', kind: 'scaled', label: {en: 'Billions of years ago', zh: '十亿年前'}, unit: {en: 'Ga', zh: 'Ga'}, factor: 1e9, digits: 4},
    {id: 'Ma', kind: 'scaled', label: {en: 'Millions of years ago', zh: '百万年前'}, unit: {en: 'Ma', zh: 'Ma'}, factor: 1e6, digits: 4},
    {id: 'ka', kind: 'scaled', label: {en: 'Thousands of years ago', zh: '千年前'}, unit: {en: 'ka', zh: 'ka'}, factor: 1e3, digits: 4},
    {id: 'a BP', kind: 'scaled', label: {en: 'Years before present', zh: '年前（距 1950 年）'}, unit: {en: 'a BP', zh: 'a BP'}, factor: 1, digits: 0},
    {...gregorianCalendar, id: 'BCE/CE'},
  ],
  preferred: [{calendar: 'Ga', olderThan: 1e9}, {calendar: 'Ma', olderThan: 1e6}, {calendar: 'ka', olderThan: 1.2e4}, {calendar: 'BCE/CE'}],
}

/** A fictional system with one year-count calendar and optional extra calendars over the same axis. */
export function fictionalTimeSystem(id: string, label: LocalizedText, primary: Omit<Extract<Calendar, {kind: 'year-count'}>, 'kind'>, extra: Calendar[] = []): TimeSystem {
  return {id, label, nature: 'fictional', calendars: [{kind: 'year-count', ...primary}, ...extra]}
}
/** Normalizes the older `TimeAxis` forms into a time system. */
export function timeSystemOf(axis: TimeAxis | TimeSystem | undefined): TimeSystem {
  if (!axis) return earthTimeSystem
  if ('calendars' in axis) return axis
  if (axis.kind === 'system') return axis.system
  if (axis.kind === 'earth-bp') return earthTimeSystem
  return fictionalTimeSystem(axis.id, axis.label, {id: axis.id, label: axis.label, era: axis.era, eraBefore: axis.eraBefore, epochOffset: axis.epochOffset ?? 0})
}

export function calendarById(system: TimeSystem, id: string): Calendar | undefined {return system.calendars.find(c => c.id === id)}
export function preferredCalendar(system: TimeSystem, value: number): Calendar {
  for (const rule of system.preferred ?? []) if (rule.olderThan === undefined || Math.abs(value) >= rule.olderThan) {
    const found = calendarById(system, rule.calendar)
    if (found) return found
  }
  return system.calendars[0]
}

/** Calendar year (with era sign: negative is before the era) to an axis value. */
export function yearToAxis(calendar: Extract<Calendar, {kind: 'year-count'}>, year: number): number {
  if (calendar.noYearZero && year === 0) throw new RangeError(`${calendar.id} has no year 0`)
  return calendar.epochOffset - (calendar.noYearZero && year < 0 ? year + 1 : year)
}
export function axisToYear(calendar: Extract<Calendar, {kind: 'year-count'}>, value: number): number {
  const year = calendar.epochOffset - value
  return calendar.noYearZero && year <= 0 ? year - 1 : year
}
/** Values in a calendar's own units to the axis. An ordinal calendar has no units: use `eraInterval`. */
export function toAxis(calendar: Calendar, value: number): number {
  if (calendar.kind === 'ordinal') throw new RangeError(`${calendar.id} is ordinal: it has eras, not units`)
  return calendar.kind === 'scaled' ? Number((value * calendar.factor).toPrecision(15)) : yearToAxis(calendar, value)
}

/**
 * The era of an ordinal calendar that holds an axis value. Bounds are closed and the older era
 * wins a bound two eras share, unless `bound` says the value ends an interval (`older`: the era
 * it closes from above, i.e. the younger of the two) or starts one (`younger`: the older of the two).
 */
export function eraAt(calendar: OrdinalCalendar, value: number, bound?: 'older' | 'younger'): OrdinalEra | undefined {
  let found: OrdinalEra | undefined
  for (const era of calendar.eras) if (value <= era.older && value >= era.younger) {
    if (bound !== 'older' || value > era.younger) return era
    found = era
  }
  return found
}

function isLeap(year: number) {return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0}
/** ISO date (YYYY-MM-DD, astronomical years allowed) to years before 1950 with day precision. */
export function dateToBP(iso: string): number {
  const match = /^(-?\d{1,6})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) throw new RangeError(`Not an ISO date: ${iso}`)
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  const days = [31, isLeap(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  if (month < 1 || month > 12 || day < 1 || day > days[month - 1]) throw new RangeError(`Invalid date: ${iso}`)
  const ordinal = days.slice(0, month - 1).reduce((a, b) => a + b, 0) + day - 1
  return 1950 - (year + ordinal / (isLeap(year) ? 366 : 365))
}
/** Day-precise interval; the ISO strings are kept verbatim for display. */
export function fromDate(older: string, younger = older, basis: AgeInterval['basis'] = 'historical'): AgeInterval {
  return {older: dateToBP(older), younger: dateToBP(younger), basis, display: 'BCE/CE', dates: {older, younger}}
}

function formatIsoDate(iso: string, language: Lang): string {
  const [y, m, d] = iso.replace(/^-/, '').split('-').map(Number)
  const negative = iso.startsWith('-')
  if (language === 'zh') return `${negative ? '公元前' : ''}${y}年${m}月${d}日`
  return `${negative ? '-' : ''}${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** One axis value in a calendar. */
export function formatInCalendar(calendar: Calendar, value: number, language: Lang = 'en'): string {
  if (calendar.kind === 'ordinal') {const era = eraAt(calendar, value); return era ? text(era.name, language) : '?'}
  if (calendar.kind === 'scaled') return `${trim(value / calendar.factor, calendar.digits ?? 3)} ${text(calendar.unit, language)}`
  const year = axisToYear(calendar, value)
  const before = year < 0
  const era = before && calendar.eraBefore ? calendar.eraBefore : calendar.era
  const abs = Math.abs(Math.round(year * 100) / 100)
  const n = localeNumber(abs, locale(language))
  const sign = before && !calendar.eraBefore ? '-' : ''
  return language === 'zh' ? `${text(era, language)} ${sign}${n} 年` : `${sign}${n} ${text(era, language)}`
}

const qualifierWords: Record<string, {en: [string, string]; zh: [string, string]}> = {
  approximate: {en: ['c. ', ''], zh: ['约', '']},
  before: {en: ['before ', ''], zh: ['', '以前']},
  after: {en: ['after ', ''], zh: ['', '以后']},
  disputed: {en: ['', ' (disputed)'], zh: ['', '（有争议）']},
}

export interface FormatTimeOptions {language?: Lang; calendar?: string}
/** Formats an interval in a time system, honouring ±, qualifiers, open bounds and verbatim dates. */
export function formatTime(interval: AgeInterval, system: TimeSystem | TimeAxis | undefined = earthTimeSystem, options: FormatTimeOptions = {}): string {
  const language = options.language ?? 'en'
  const ts = timeSystemOf(system)
  if (interval.qualifier === 'undated') return language === 'zh' ? '未定年' : 'undated'
  const calendar = (options.calendar && calendarById(ts, options.calendar)) || (interval.display && calendarById(ts, interval.display)) || preferredCalendar(ts, interval.older)
  const one = (value: number, iso: string | undefined, uncertainty?: number) => {
    if (iso && calendar.kind === 'year-count' && calendar.gregorianDays) return formatIsoDate(iso, language)
    if (calendar.kind === 'scaled') {
      const v = trim(value / calendar.factor, calendar.digits ?? 3)
      return uncertainty ? `${v} ± ${trim(uncertainty / calendar.factor, calendar.digits ?? 3)}` : v
    }
    const s = formatInCalendar(calendar, value, language)
    return uncertainty ? `${s} ± ${Math.round(uncertainty)}` : s
  }
  const unit = calendar.kind === 'scaled' ? ` ${text(calendar.unit, language)}` : ''
  let body: string
  if (calendar.kind === 'ordinal') {
    const name = (value: number, bound: 'older' | 'younger') => {const era = eraAt(calendar, value, bound); return era ? text(era.name, language) : '?'}
    const older = interval.openOlder ? '?' : name(interval.older, 'older'), younger = interval.openYounger ? '?' : name(interval.younger, 'younger')
    body = older === younger ? older : `${older}–${younger}`
  } else if (interval.older === interval.younger && !interval.openOlder && !interval.openYounger) body = one(interval.older, interval.dates?.older, interval.olderUncertainty) + unit
  else {
    const older = interval.openOlder ? '?' : one(interval.older, interval.dates?.older, interval.olderUncertainty)
    const younger = interval.openYounger ? '?' : one(interval.younger, interval.dates?.younger, interval.youngerUncertainty)
    body = `${older}–${younger}${unit}`
  }
  const words = interval.qualifier && qualifierWords[interval.qualifier]
  if (!words) return body
  const [prefix, suffix] = words[language === 'zh' ? 'zh' : 'en']
  return `${prefix}${body}${suffix}`
}
/** One axis value in the system's preferred (or named) calendar. */
export function formatTimeValue(value: number, system: TimeSystem | TimeAxis | undefined = earthTimeSystem, options: FormatTimeOptions = {}): string {
  const ts = timeSystemOf(system)
  const calendar = (options.calendar && calendarById(ts, options.calendar)) || preferredCalendar(ts, value)
  return formatInCalendar(calendar, value, options.language ?? 'en')
}
/** The same interval in every calendar of the system, for "parallel calendars" displays. */
export function formatInAllCalendars(interval: AgeInterval, system: TimeSystem | TimeAxis | undefined, language: Lang = 'en'): {calendar: Calendar; text: string}[] {
  const ts = timeSystemOf(system)
  return ts.calendars.map(calendar => ({calendar, text: formatTime(interval, ts, {language, calendar: calendar.id})}))
}
