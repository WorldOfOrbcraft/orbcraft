import type {AgeInterval} from './types'

/**
 * Calendars counted in days, for settings whose time is told by day: months of any length, days
 * that belong to no month (festivals, epagomenal days), leap rules, eras with their own year
 * zero, and weeks that run on through the year or start again with each month. Every day has a
 * day number (an integer, the same count for every calendar that shares `firstDay`), and day
 * numbers convert to dates and back, to text in names the caller gives, and to the axis of the
 * content model's time systems (larger is older, in years), so day-dated records go into
 * `createTimeIndex` and the rest of `/content` with the year-dated ones.
 *
 * Definitions are plain data (JSON-safe); `createDayCalendar` checks one and precomputes its leap
 * cycle. Years are the calendar's own count, year 0 included (eras give the years people write).
 */
export interface DaySlot {
  id: string
  /** Days in a common year (0 for a day that exists only in leap years). */
  days: number
  /** Days added in a leap year. Default 0. */
  leapDays?: number
  /** A day or days outside the months (a festival): dated by the slot alone, outside `reset` weeks. */
  intercalary?: boolean
}
/**
 * One rule of the leap cycle: years with (year - offset) divisible by `every` are leap (`leap:
 * true`) or common. Rules are read in order and the last that applies wins: the Gregorian rule is
 * every 4 leap, every 100 common, every 400 leap. A year no rule applies to is common.
 */
export interface LeapRule {every: number; offset?: number; leap: boolean}
/**
 * A way of numbering years: era year = year - zero (or zero - year when `backward`), for the
 * calendar years from `from` to `to` (inclusive, open when left out). Gregorian CE: zero 0 from
 * 1; BCE: zero 1, backward, to 0.
 */
export interface DayEra {id: string; zero: number; backward?: boolean; from?: number; to?: number}
export interface DayWeek {
  /** Days in the week (seven, a tenday). */
  length: number
  /** `slot`: each month starts the week again (Harptos tendays); otherwise weeks run on across months and years. */
  reset?: 'slot'
  /** Weekday (0-based) of day number 0, for running weeks. Default 0. */
  firstWeekday?: number
  /** Running weeks: `outside` leaves intercalary days out of the week (they have no weekday). Default `counted`. */
  intercalary?: 'counted' | 'outside'
}
export interface DayCalendarDefinition {
  id: string
  /** The year in order. */
  slots: readonly DaySlot[]
  leap?: readonly LeapRule[]
  eras?: readonly DayEra[]
  week?: DayWeek
  /** Day number of the first day of year 0. Default 0. */
  firstDay?: number
  /**
   * Axis value of the start of year 0 is `epochOffset`, as for a `year-count` calendar of the
   * same world: the start of year y is at `epochOffset - y`. Default 0.
   */
  epochOffset?: number
}
export interface DayDate {
  year: number
  /** Index of the slot in `slots`, and its id. */
  slot: number
  slotId: string
  /** Day within the slot, from 1. */
  day: number
  /** Day within the year, from 1. */
  dayOfYear: number
  intercalary: boolean
  /** Weekday from 0; undefined without a week or for a day outside it. */
  weekday?: number
  /** With `reset: 'slot'`: the week of the slot, from 1 (the tenday). */
  week?: number
}
/** A date to find: a slot (id or index) and a day in it, or a day of the year. */
export type DayDateInput = {year: number; slot: string | number; day: number} | {year: number; dayOfYear: number}
export interface DayCalendar {
  readonly definition: DayCalendarDefinition
  isLeap(year: number): boolean
  daysInYear(year: number): number
  /** Days of a slot in a year. */
  slotDays(year: number, slot: number): number
  /** Day number of the first day of a year. */
  yearStart(year: number): number
  dayNumber(date: DayDateInput): number
  date(dayNumber: number): DayDate
}

const floorDiv = (a: number, b: number) => Math.floor(a / b)
const mod = (a: number, b: number) => ((a % b) + b) % b
const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a
const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** Longest leap cycle accepted, in years. */
const MAX_CYCLE = 1_000_000

/** Checks a definition and precomputes its leap cycle. Throws a RangeError naming what is wrong. */
export function createDayCalendar(definition: DayCalendarDefinition): DayCalendar {
  const {slots} = definition
  const leap = definition.leap ?? []
  const firstDay = definition.firstDay ?? 0
  const fail = (what: string) => {throw new RangeError(`Day calendar ${definition.id}: ${what}`)}
  if (!slots.length) fail('needs at least one slot')
  const ids = new Set<string>()
  for (const slot of slots) {
    if (ids.has(slot.id)) fail(`duplicate slot ${slot.id}`)
    ids.add(slot.id)
    if (!isInteger(slot.days) || slot.days < 0 || !isInteger(slot.leapDays ?? 0) || (slot.leapDays ?? 0) < 0) fail(`slot ${slot.id} needs whole, non-negative days`)
  }
  let cycle = 1
  for (const rule of leap) {
    if (!isInteger(rule.every) || rule.every < 1 || !isInteger(rule.offset ?? 0)) fail('leap rules need a positive whole `every` and a whole `offset`')
    cycle = cycle / gcd(cycle, rule.every) * rule.every
    if (cycle > MAX_CYCLE) fail(`leap cycle longer than ${MAX_CYCLE} years`)
  }
  if (!Number.isSafeInteger(firstDay)) fail('firstDay must be a whole number in the safe day-number range')
  const week = definition.week
  if (week && (!isInteger(week.length) || week.length < 1 || !isInteger(week.firstWeekday ?? 0))) fail('week needs a positive whole length')

  const isLeap = (year: number) => {
    let out = false
    for (const rule of leap) if (mod(year - (rule.offset ?? 0), rule.every) === 0) out = rule.leap
    return out
  }
  // Slot lengths and starts (0-based day of year), for common [0] and leap [1] years.
  const lengths = [slots.map(s => s.days), slots.map(s => s.days + (s.leapDays ?? 0))]
  const starts = lengths.map(list => {const out = [0]; for (const n of list) out.push(out[out.length - 1] + n); return out})
  const yearLength = [starts[0][slots.length], starts[1][slots.length]]
  if (!(yearLength[0] > 0) || (leap.some(r => r.leap) && !(yearLength[1] > 0))) fail('a year needs at least one day')
  const counted = lengths.map(list => list.reduce((sum, n, i) => sum + (slots[i].intercalary ? 0 : n), 0))
  // Days and week-counted days before each year of the cycle.
  const before = new Float64Array(cycle + 1), countedBefore = new Float64Array(cycle + 1)
  for (let r = 0; r < cycle; r++) {
    const k = isLeap(r) ? 1 : 0
    before[r + 1] = before[r] + yearLength[k]
    countedBefore[r + 1] = countedBefore[r] + counted[k]
  }
  const cycleDays = before[cycle]
  if (!Number.isSafeInteger(cycleDays)) fail('leap cycle exceeds the safe day-number range')
  const wholeYear = (year: number) => {
    if (!isInteger(year)) throw new RangeError(`Day calendar ${definition.id}: year ${year} is not a whole number`)
    return year
  }
  const yearStart = (year: number) => {
    const index = floorDiv(wholeYear(year), cycle), prior = before[mod(year, cycle)]
    // For a negative year count back from the following cycle. The product then stays in range
    // even if the first day of the current cycle is below the safe integer limit.
    const relative = index < 0 ? (index + 1) * cycleDays - (cycleDays - prior) : index * cycleDays + prior
    const start = firstDay + relative
    // Beyond 2^53 day numbers are no longer exact, so a year out there would name the wrong day.
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(relative)) throw new RangeError(`Day calendar ${definition.id}: year ${year} is outside the safe day-number range`)
    return start
  }
  const safeDay = (day: number) => {
    if (!Number.isSafeInteger(day) || !Number.isSafeInteger(day - firstDay))
      throw new RangeError(`Day calendar ${definition.id}: day number ${day} is outside the safe day-number range`)
    return day
  }
  const outside = week && !week.reset && week.intercalary === 'outside'
  /** Year, slot and 0-based day of year of a day number. */
  const locate = (n: number) => {
    const d = n - firstDay, q = floorDiv(d, cycleDays), rest = mod(d, cycleDays)
    let lo = 0, hi = cycle
    while (hi - lo > 1) {const mid = (lo + hi) >> 1; if (before[mid] <= rest) lo = mid; else hi = mid}
    const year = q * cycle + lo, kind = isLeap(year) ? 1 : 0, offset = rest - before[lo]
    let slot = 0
    while (slot + 1 < slots.length && starts[kind][slot + 1] <= offset) slot++
    return {year, kind, offset, slot, day: offset - starts[kind][slot] + 1}
  }
  /** Days from firstDay to a day that a running week with intercalary days `outside` counts. */
  const countedTo = ({year, kind, slot, day}: ReturnType<typeof locate>) => {
    let total = floorDiv(year, cycle) * countedBefore[cycle] + countedBefore[mod(year, cycle)]
    for (let s = 0; s < slot; s++) if (!slots[s].intercalary) total += lengths[kind][s]
    return slots[slot].intercalary ? total : total + day - 1
  }
  let countedZero: number | undefined

  const calendar: DayCalendar = {
    definition,
    isLeap,
    daysInYear: year => yearLength[isLeap(wholeYear(year)) ? 1 : 0],
    slotDays: (year, slot) => lengths[isLeap(year) ? 1 : 0][slot] ?? 0,
    yearStart,
    dayNumber(input) {
      const kind = isLeap(input.year) ? 1 : 0
      if ('dayOfYear' in input) {
        if (!isInteger(input.dayOfYear) || input.dayOfYear < 1 || input.dayOfYear > yearLength[kind]) throw new RangeError(`Day calendar ${definition.id}: year ${input.year} has no day ${input.dayOfYear}`)
        return safeDay(yearStart(input.year) + (input.dayOfYear - 1))
      }
      const slot = typeof input.slot === 'number' ? input.slot : slots.findIndex(s => s.id === input.slot)
      if (!(Number.isInteger(slot) && slot >= 0 && slot < slots.length)) throw new RangeError(`Day calendar ${definition.id}: no slot ${input.slot}`)
      if (!isInteger(input.day) || input.day < 1 || input.day > lengths[kind][slot]) throw new RangeError(`Day calendar ${definition.id}: ${slots[slot].id} of year ${input.year} has no day ${input.day}`)
      return safeDay(yearStart(input.year) + (starts[kind][slot] + (input.day - 1)))
    },
    date(n) {
      if (!isInteger(n)) throw new RangeError(`Day calendar ${definition.id}: day number ${n} is not a whole number`)
      safeDay(n)
      const at = locate(n), {year, slot, day} = at, intercalary = !!slots[slot].intercalary
      const out: DayDate = {year, slot, slotId: slots[slot].id, day, dayOfYear: at.offset + 1, intercalary}
      if (week) {
        if (week.reset) {
          if (!intercalary) {out.weekday = (day - 1) % week.length; out.week = Math.floor((day - 1) / week.length) + 1}
        } else if (!outside) out.weekday = mod(n + (week.firstWeekday ?? 0), week.length)
        else if (!intercalary) {
          countedZero ??= countedTo(locate(0))
          out.weekday = mod(countedTo(at) - countedZero + (week.firstWeekday ?? 0), week.length)
        }
      }
      return out
    },
  }
  return calendar
}

/** One slot of a year (0.20.0): its index and id, day number and day of year of its first day, its length. */
export interface YearSlot {
  slot: number
  id: string
  /** Day number of the slot's first day. */
  first: number
  /** Day of the year of its first day, from 1. */
  dayOfYear: number
  days: number
  intercalary: boolean
}
/**
 * The slots of a year in order (0.20.0), for a calendar page: months and festival days with their
 * first day and length in that year. Slots without days that year (a leap day in a common year)
 * are left out unless `empty`. O(slots).
 */
export function yearSlots(calendar: DayCalendar, year: number, options: {empty?: boolean} = {}): YearSlot[] {
  const start = calendar.yearStart(year), slots = calendar.definition.slots, out: YearSlot[] = []
  let offset = 0
  for (let i = 0; i < slots.length; i++) {
    const days = calendar.slotDays(year, i)
    if (days || options.empty) out.push({slot: i, id: slots[i].id, first: start + offset, dayOfYear: offset + 1, days, intercalary: !!slots[i].intercalary})
    offset += days
  }
  return out
}

/** The era a year is written in: `era` by id, or the first whose range holds the year. Undefined without eras. */
export function dayEra(calendar: DayCalendar, year: number, era?: string): {era: DayEra; year: number} | undefined {
  const eras = calendar.definition.eras ?? []
  const holds = (e: DayEra) => (e.from === undefined || year >= e.from) && (e.to === undefined || year <= e.to)
  const found = era === undefined ? eras.find(holds) : eras.find(e => e.id === era)
  if (era !== undefined && !found) throw new RangeError(`Day calendar ${calendar.definition.id}: no era ${era}`)
  // An era named by the caller must hold the year: BCE year 5 would be "-4 BCE".
  if (era !== undefined && found && !holds(found)) throw new RangeError(`Day calendar ${calendar.definition.id}: era ${era} does not hold year ${year}`)
  return found && {era: found, year: found.backward ? found.zero - year : year - found.zero}
}
/** The calendar year of a year written in an era. */
export function yearOfEra(calendar: DayCalendar, era: string, eraYear: number): number {
  const found = (calendar.definition.eras ?? []).find(e => e.id === era)
  if (!found) throw new RangeError(`Day calendar ${calendar.definition.id}: no era ${era}`)
  return found.backward ? found.zero - eraYear : found.zero + eraYear
}

/**
 * Axis value (years; larger is older) of the start of a day: `epochOffset - (year + d / n)` for
 * the d-th day (from 0) of a year of n days, as `dateToBP` places Earth's days.
 */
export function dayToAxis(calendar: DayCalendar, dayNumber: number): number {
  const date = calendar.date(dayNumber)
  return (calendar.definition.epochOffset ?? 0) - (date.year + (date.dayOfYear - 1) / calendar.daysInYear(date.year))
}
/** Day number of the day an axis value falls in (a value a millionth of a day, or its float rounding, short of a day's start counts as that day). */
export function axisToDay(calendar: DayCalendar, value: number): number {
  if (!Number.isFinite(value)) throw new RangeError(`Day calendar ${calendar.definition.id}: axis value ${value} is not finite`)
  const epoch = calendar.definition.epochOffset ?? 0, position = epoch - value
  let year = Math.floor(position)
  const days = calendar.daysInYear(year), day = (position - year) * days, nearest = Math.round(day)
  // Match the actual rounded boundary from dayToAxis. Scaling an additive tolerance with the
  // magnitude of the year would eventually advance even exact year starts by one or more days.
  let offset = epoch - (year + nearest / days) === value ? nearest : Math.floor(day + 1e-6)
  if (offset >= days) {year++; offset = 0}
  return calendar.dayNumber({year, dayOfYear: offset + 1})
}
/** An interval from the start of one day to the start of another (the same day by default), for packs and time indexes. */
export function dayInterval(calendar: DayCalendar, first: number, last = first, basis: AgeInterval['basis'] = 'fictional'): AgeInterval {
  return {older: dayToAxis(calendar, first), younger: dayToAxis(calendar, last), basis}
}

export interface DayNames {
  /** Name of each slot (months and festivals), by id. */
  slots: Readonly<Record<string, string>> | ((slot: DaySlot, date: DayDate) => string)
  /** Era abbreviations by id. */
  eras?: Readonly<Record<string, string>>
  /** Weekday names from weekday 0. */
  weekdays?: readonly string[]
}
export interface FormatDayOptions {
  /**
   * Template with {day}, {slot}, {year}, {era}, {weekday}, {week} and {dayOfYear}. Default
   * '{day} {slot} {year} {era}'; empty fields and the spaces they leave are dropped.
   */
  template?: string
  /** Template of an intercalary day. Default '{slot} {year} {era}'. */
  intercalaryTemplate?: string
  /** Era to write the year in (default: the first whose range holds it). */
  era?: string
  /** Numbers as text. Default `String`. */
  number?: (value: number) => string
}
/** A day as text in names the caller gives (any language). */
export function formatDay(calendar: DayCalendar, dayNumber: number, names: DayNames, options: FormatDayOptions = {}): string {
  const date = calendar.date(dayNumber)
  const number = options.number ?? String
  const era = dayEra(calendar, date.year, options.era)
  const slot = calendar.definition.slots[date.slot]
  // Own keys only: a name or template field such as `constructor` must not reach Object.prototype.
  const own = (record: Readonly<Record<string, string>> | undefined, key: string) => record && Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
  const fields: Record<string, string> = {
    day: number(date.day), year: number(era ? era.year : date.year), era: era ? own(names.eras, era.era.id) ?? era.era.id : '',
    slot: typeof names.slots === 'function' ? names.slots(slot, date) : own(names.slots, slot.id) ?? slot.id,
    weekday: date.weekday === undefined ? '' : names.weekdays?.[date.weekday] ?? number(date.weekday + 1),
    week: date.week === undefined ? '' : number(date.week), dayOfYear: number(date.dayOfYear),
  }
  const template = date.intercalary ? options.intercalaryTemplate ?? '{slot} {year} {era}' : options.template ?? '{day} {slot} {year} {era}'
  return template.replace(/\{(\w+)\}/g, (match, key: string) => Object.prototype.hasOwnProperty.call(fields, key) ? fields[key] : match).replace(/ {2,}/g, ' ').trim()
}

/**
 * The proleptic Gregorian calendar with day numbers counted from 1970-01-01 (the day number of
 * a date is its JavaScript `Date` time divided by 86,400,000), weekdays from Sunday = 0, eras
 * CE and BCE, and `epochOffset` 1950 so that `dayToAxis` gives `dateToBP`'s years before 1950.
 */
export const gregorianDays: DayCalendarDefinition = {
  id: 'gregorian',
  slots: [
    {id: 'january', days: 31}, {id: 'february', days: 28, leapDays: 1}, {id: 'march', days: 31}, {id: 'april', days: 30},
    {id: 'may', days: 31}, {id: 'june', days: 30}, {id: 'july', days: 31}, {id: 'august', days: 31},
    {id: 'september', days: 30}, {id: 'october', days: 31}, {id: 'november', days: 30}, {id: 'december', days: 31},
  ],
  leap: [{every: 4, leap: true}, {every: 100, leap: false}, {every: 400, leap: true}],
  eras: [{id: 'ce', zero: 0, from: 1}, {id: 'bce', zero: 1, backward: true, to: 0}],
  week: {length: 7, firstWeekday: 4},
  firstDay: -719528,
  epochOffset: 1950,
}
