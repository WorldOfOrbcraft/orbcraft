import {createDayCalendar, dayEra, dayToAxis as dayStartAxis, axisToDay as dayAt, formatDay, gregorianDays, yearOfEra, type DayCalendar, type DayCalendarDefinition, type DayDate} from './days'
import {createTimeIndex} from './timeindex'
import {localized} from './evidence'
import type {AgeInterval, ContentPack, LocalizedText} from './types'

/**
 * Calendars by registry and time ranges over them (0.49). A registry holds calendar systems by id, made by kinds that
 * are plugged in: the built-in `days` kind takes a `DayCalendarDefinition` (`./days`: months of any length, festival
 * days outside the months, leap rules, eras, weeks) with its names per language, and any other kind is a factory a
 * site registers (`registerKind`). All calendars of a registry count the same days (`./days` day numbers), so a date
 * converts from one to another through its day number, and the registry places days on the content axis (years,
 * larger is older) through one calendar, its axis calendar, so that entries dated in any of its calendars line up.
 * A timeline (`createTimeline`, `timelineEntries`) answers range queries given as axis values or as calendar units: a
 * day, a month, a year, an era.
 */

type Lang = keyof LocalizedText

/** A calendar unit: an era, a year (of the era when one is named), a slot (month or festival) of it, a day of the slot. */
export interface CalendarUnit {era?: string; year?: number; slot?: string | number; day?: number}
/** A date of a calendar: the `./days` date, and the era and era year it is written in (when the calendar has eras). */
export interface CalendarDate extends DayDate {era?: {id: string; year: number}}
export interface CalendarFormatOptions {
  language?: Lang
  /** Template (see `formatDay`); default the calendar's own for the language. */
  template?: string
  /** Era to write the year in. */
  era?: string
}
/** One calendar of a registry. Day numbers are the registry's common count of days. */
export interface CalendarSystem {
  readonly id: string
  readonly kind: string
  readonly label?: LocalizedText
  /** The day number of a date: `year` is of `era` when one is named; `slot` and `day` default to the first. */
  dayNumber(date: CalendarUnit & {year: number}): number
  date(day: number): CalendarDate
  /**
   * The first and last day numbers of a unit: an era (open ends are infinite), a year, a slot of a year, a day. Null
   * when the unit has no days (a leap-year festival in a common year).
   */
  span(unit: CalendarUnit): {first: number; last: number} | null
  /** The axis value (years, larger is older) of the start of a day, in this calendar's own years. */
  dayToAxis(day: number): number
  axisToDay(value: number): number
  format(day: number, options?: CalendarFormatOptions): string
  /** Reads a date written as `format` writes it (in any of the calendar's languages); throws a RangeError. */
  parse(text: string, options?: {language?: Lang; template?: string}): number
}

/** A `days` calendar: a `./days` definition with names per language for its slots, eras and weekdays. */
export interface DayCalendarSpec extends DayCalendarDefinition {
  kind?: 'days'
  label?: LocalizedText
  names?: {
    slots?: Readonly<Record<string, LocalizedText>>
    eras?: Readonly<Record<string, LocalizedText>>
    weekdays?: readonly LocalizedText[]
  }
  /** Templates per language for ordinary and festival days (see `formatDay`). */
  templates?: {date?: Partial<Record<Lang, string>>; intercalary?: Partial<Record<Lang, string>>}
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const fail = (id: string, what: string): never => {throw new RangeError(`Calendar ${id}: ${what}`)}

/** A `days` calendar system from its definition (the factory of the built-in `days` kind). */
export function dayCalendarSystem(spec: DayCalendarSpec): CalendarSystem {
  const calendar: DayCalendar = createDayCalendar(spec)
  const id = spec.id
  const slots = spec.slots, eras = spec.eras ?? []
  const names = (language: Lang) => ({
    slots: Object.fromEntries(slots.map(s => [s.id, spec.names?.slots?.[s.id] ? localized(spec.names.slots[s.id], language) : s.id])),
    eras: Object.fromEntries(eras.map(e => [e.id, spec.names?.eras?.[e.id] ? localized(spec.names.eras[e.id], language) : e.id])),
    ...(spec.names?.weekdays ? {weekdays: spec.names.weekdays.map(w => localized(w, language))} : {}),
  })
  const slotIndex = (slot: string | number) => {
    const i = typeof slot === 'number' ? slot : slots.findIndex(s => s.id === slot)
    if (!(Number.isInteger(i) && i >= 0 && i < slots.length)) fail(id, `no slot ${String(slot)}`)
    return i
  }
  /** The calendar year of a unit's year, read in its era. */
  const yearOf = (unit: CalendarUnit & {year: number}) => {
    if (!Number.isInteger(unit.year)) fail(id, `year ${unit.year} is not a whole number`)
    if (unit.era === undefined) return unit.year
    const year = yearOfEra(calendar, unit.era, unit.year)
    dayEra(calendar, year, unit.era)
    return year
  }
  const dateOf = (day: number): CalendarDate => {
    const date: CalendarDate = calendar.date(day)
    const era = eras.length ? dayEra(calendar, date.year) : undefined
    if (era) date.era = {id: era.era.id, year: era.year}
    return date
  }
  const span = (unit: CalendarUnit): {first: number; last: number} | null => {
    if (unit.year === undefined) {
      if (unit.slot !== undefined || unit.day !== undefined) fail(id, 'a slot or day needs a year')
      if (unit.era === undefined) fail(id, 'a unit needs an era or a year')
      const era = eras.find(e => e.id === unit.era) ?? fail(id, `no era ${unit.era}`)
      const first = era.from === undefined ? -Infinity : calendar.yearStart(era.from)
      const last = era.to === undefined ? Infinity : calendar.yearStart(era.to) + calendar.daysInYear(era.to) - 1
      return {first, last}
    }
    const year = yearOf(unit as CalendarUnit & {year: number})
    const start = calendar.yearStart(year)
    if (unit.slot === undefined) {
      if (unit.day !== undefined) fail(id, 'a day needs a slot')
      return {first: start, last: start + calendar.daysInYear(year) - 1}
    }
    const slot = slotIndex(unit.slot)
    let offset = 0
    for (let i = 0; i < slot; i++) offset += calendar.slotDays(year, i)
    const days = calendar.slotDays(year, slot)
    if (unit.day === undefined) return days ? {first: start + offset, last: start + offset + days - 1} : null
    const day = calendar.dayNumber({year, slot, day: unit.day})
    return {first: day, last: day}
  }
  const template = (language: Lang, kind: 'date' | 'intercalary') => spec.templates?.[kind]?.[language] ?? spec.templates?.[kind]?.en
  const system: CalendarSystem = {
    id, kind: 'days', ...(spec.label ? {label: spec.label} : {}),
    dayNumber(date) {
      const year = yearOf(date)
      if (date.slot === undefined) {
        if (date.day !== undefined) fail(id, 'a day needs a slot')
        return calendar.yearStart(year)
      }
      return calendar.dayNumber({year, slot: slotIndex(date.slot), day: date.day ?? 1})
    },
    date: dateOf,
    span,
    dayToAxis: day => dayStartAxis(calendar, day),
    axisToDay: value => dayAt(calendar, value),
    format(day, options = {}) {
      const language = options.language ?? 'en'
      return formatDay(calendar, day, names(language), {
        ...(options.template ?? template(language, 'date') ? {template: options.template ?? template(language, 'date')} : {}),
        ...(template(language, 'intercalary') ? {intercalaryTemplate: template(language, 'intercalary')} : {}),
        ...(options.era ? {era: options.era} : {}),
      })
    },
    parse(text, options = {}) {
      const languages: Lang[] = options.language ? [options.language] : ['en', 'zh']
      const wanted = text.trim().replace(/\s+/g, ' ')
      for (const language of languages) {
        const words = names(language)
        const templates = [options.template ?? template(language, 'date') ?? '{day} {slot} {year} {era}', template(language, 'intercalary') ?? '{slot} {year} {era}']
        for (const form of templates) {
          const found = readTemplate(form, wanted, words, slots.map(s => s.id), eras.map(e => e.id))
          if (!found) continue
          const slot = slotIndex(found.slot)
          if (form === templates[1] && !slots[slot].intercalary && found.day === undefined) continue
          const day = system.dayNumber({...(found.era !== undefined ? {era: found.era} : {}), year: found.year, slot, day: found.day ?? 1})
          if (found.weekday !== undefined && dateOf(day).weekday !== found.weekday) fail(id, `${text} falls on another weekday`)
          return day
        }
      }
      return fail(id, `cannot read ${JSON.stringify(text)}`)
    },
  }
  return system
}

/** Matches `text` against a `formatDay` template; the names map ids to words. */
function readTemplate(template: string, text: string, words: {slots: Record<string, string>; eras: Record<string, string>; weekdays?: readonly string[]}, slotIds: readonly string[], eraIds: readonly string[]) {
  const alternation = (pairs: [string, string][]) => pairs.slice().sort((a, b) => b[0].length - a[0].length).map(([word]) => escape(word)).join('|')
  const slotWords: [string, string][] = [...slotIds.map(id => [words.slots[id], id] as [string, string]), ...slotIds.map(id => [id, id] as [string, string])]
  const eraWords: [string, string][] = [...eraIds.map(id => [words.eras[id], id] as [string, string]), ...eraIds.map(id => [id, id] as [string, string])]
  const weekdayWords: [string, string][] = (words.weekdays ?? []).map((w, i) => [w, String(i)])
  const order: string[] = []
  let source = ''
  for (const piece of template.trim().replace(/\s+/g, ' ').split(/(\{\w+\})/)) {
    const field = /^\{(\w+)\}$/.exec(piece)?.[1]
    if (!field) {source += piece.split(' ').map(escape).join(' ?'); continue}
    // A field that may be empty (era, weekday, week) is optional with the space before it.
    order.push(field)
    if (field === 'day' || field === 'year' || field === 'week' || field === 'dayOfYear') source += '(-?\\d+)'
    else if (field === 'slot') source += `(${alternation(slotWords)})`
    else if (field === 'era') source += eraWords.length ? `(${alternation(eraWords)})?` : '()?'
    else if (field === 'weekday') source += weekdayWords.length ? `(${alternation(weekdayWords)})?` : '(\\d+)?'
    else return null
  }
  const match = new RegExp(`^${source.replace(/ \?\(/g, ' ?(')}$`, 'iu').exec(text)
  if (!match) return null
  const pick = (list: [string, string][], value: string) => list.find(([word]) => word.toLowerCase() === value.toLowerCase())?.[1]
  let year: number | undefined, day: number | undefined, slot: string | undefined, era: string | undefined, weekday: number | undefined
  order.forEach((field, i) => {
    const value = match[i + 1]
    if (value === undefined || value === '') return
    if (field === 'day') day = Number(value)
    else if (field === 'year') year = Number(value)
    else if (field === 'slot') slot = pick(slotWords, value)
    else if (field === 'era') era = pick(eraWords, value)
    else if (field === 'weekday') weekday = weekdayWords.length ? Number(pick(weekdayWords, value)) : Number(value) - 1
  })
  if (year === undefined || slot === undefined) return null
  return {year, slot, day, era, weekday}
}

// ---------------------------------------------------------------------------------------------------------------------

/** Makes a calendar system of a kind from its definition. */
export type CalendarFactory<S extends {id: string} = {id: string}> = (spec: S) => CalendarSystem

export interface CalendarRegistry {
  /** Plugs in a kind of calendar; returns the function that takes it out. Throws for a kind registered already. */
  registerKind<S extends {id: string}>(kind: string, factory: CalendarFactory<S>): () => void
  /** Makes a calendar of `spec.kind` (default `days`) and registers it. */
  define(spec: {id: string; kind?: string} & Record<string, unknown>): CalendarSystem
  /** Registers a calendar system; returns the function that takes it out. Throws for an id registered already. */
  register(system: CalendarSystem): () => void
  get(id: string): CalendarSystem
  has(id: string): boolean
  list(): CalendarSystem[]
  kinds(): string[]
  /** The calendar that places days on the axis: `options.axis`, else Gregorian when it is registered, else the first. */
  readonly axisCalendar: CalendarSystem | undefined
  /** The axis value of the start of a day, through the axis calendar; infinite days give infinite values. */
  dayToAxis(day: number): number
  /** The same day in another calendar. */
  convert(date: CalendarUnit & {year: number}, from: string, to: string): CalendarDate
}

/**
 * A registry with the `days` kind and, unless `gregorian: false`, the proleptic Gregorian calendar (`gregorian`,
 * day numbers counted from 1970-01-01). Calendars given in `calendars` are defined in order.
 */
export function createCalendarRegistry(options: {gregorian?: boolean; axis?: string; calendars?: readonly ({id: string; kind?: string} & Record<string, unknown>)[]} = {}): CalendarRegistry {
  const kinds = new Map<string, CalendarFactory<never>>([['days', dayCalendarSystem as CalendarFactory<never>]])
  const systems = new Map<string, CalendarSystem>()
  const registry: CalendarRegistry = {
    registerKind(kind, factory) {
      if (kinds.has(kind)) throw new RangeError(`registerKind: a kind ${kind} is registered already`)
      kinds.set(kind, factory as CalendarFactory<never>)
      return () => {if (kinds.get(kind) === factory as unknown) kinds.delete(kind)}
    },
    define(spec) {
      const kind = spec.kind ?? 'days'
      const factory = kinds.get(kind)
      if (!factory) throw new RangeError(`define: no calendar kind ${kind}`)
      const system = (factory as CalendarFactory<typeof spec>)(spec)
      registry.register(system)
      return system
    },
    register(system) {
      if (systems.has(system.id)) throw new RangeError(`register: a calendar ${system.id} is registered already`)
      systems.set(system.id, system)
      return () => {if (systems.get(system.id) === system) systems.delete(system.id)}
    },
    get(id) {
      const found = systems.get(id)
      if (!found) throw new RangeError(`No calendar ${id}`)
      return found
    },
    has: id => systems.has(id),
    list: () => [...systems.values()],
    kinds: () => [...kinds.keys()],
    get axisCalendar() {
      if (options.axis !== undefined) return systems.get(options.axis)
      return systems.get('gregorian') ?? systems.values().next().value
    },
    dayToAxis(day) {
      if (day === -Infinity) return Infinity
      if (day === Infinity) return -Infinity
      const axis = registry.axisCalendar
      if (!axis) throw new RangeError('dayToAxis: the registry has no calendar')
      return axis.dayToAxis(day)
    },
    convert(date, from, to) {return registry.get(to).date(registry.get(from).dayNumber(date))},
  }
  if (options.gregorian !== false) registry.define({...gregorianDays, kind: 'days', names: {
    slots: Object.fromEntries(gregorianDays.slots.map((s, i) => [s.id, {en: s.id[0].toUpperCase() + s.id.slice(1), zh: `${i + 1}月`}])),
    eras: {ce: {en: 'CE', zh: '公元'}, bce: {en: 'BCE', zh: '公元前'}},
    weekdays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((en, i) => ({en, zh: `星期${'日一二三四五六'[i]}`})),
  }, templates: {date: {zh: '{era}{year}年{slot}{day}日'}, intercalary: {zh: '{era}{year}年{slot}'}}} as unknown as {id: string} & Record<string, unknown>)
  for (const spec of options.calendars ?? []) registry.define(spec)
  return registry
}

// ---------------------------------------------------------------------------------------------------------------------
// Time ranges and timelines.

/**
 * A time range: axis values (`older` ≥ `younger`, both bounds closed), or calendar units of a registry's calendar
 * from the start of `from` to the end of `to` (default `from`): `{calendar: 'harptos', from: {year: 1372, slot:
 * 'mirtul'}}` is the month, `{calendar: 'gregorian', from: {era: 'bce'}}` the era. Days may be given as day numbers.
 * A calendar range covers whole days: it ends where the day after `to` starts, which it leaves out.
 */
export type TimeRange = {older: number; younger: number} | CalendarRange
/** A range of calendar units (see `TimeRange`). */
export interface CalendarRange {calendar: string; from: CalendarUnit | number; to?: CalendarUnit | number}
/** A range on the axis: `older` and `younger` bounds, the younger open (left out) when `openYounger`. */
export interface AxisRange {older: number; younger: number; openYounger: boolean}

/**
 * A range as axis bounds, or null when it holds no time: `to` before `from`, or a unit without days. Calendar units go
 * through the registry's axis calendar (`CalendarRegistry.dayToAxis`).
 */
export function resolveTimeRange(range: TimeRange, registry?: CalendarRegistry): AxisRange | null {
  if (!('calendar' in range)) {
    if (!(range.older >= range.younger)) return null
    return {older: range.older, younger: range.younger, openYounger: false}
  }
  if (!registry) throw new RangeError('resolveTimeRange: a calendar range needs a registry')
  const days = rangeDays(range, registry)
  if (!days) return null
  return {older: registry.dayToAxis(days.first), younger: registry.dayToAxis(days.last + 1), openYounger: true}
}

/**
 * How an entry must lie in a range: `overlap` (any shared time, the default), `within` (wholly inside), `starts` (its
 * older bound, where it starts, inside) or `ends` (its younger bound inside).
 */
export type TimelineMode = 'overlap' | 'within' | 'starts' | 'ends'
export interface TimelineQuery {
  mode?: TimelineMode
  /** `time`: oldest start first (then oldest end, then input order); `input` (default): in input order. */
  sort?: 'input' | 'time'
}
export interface Timeline<T> {
  readonly size: number
  between(range: TimeRange, query?: TimelineQuery): T[]
  /** Entries alive at an axis value, or on a calendar day (`{calendar, day}`: a unit or a day number). */
  at(when: number | {calendar: string; day: CalendarUnit | number}, query?: Omit<TimelineQuery, 'mode'>): T[]
}

/**
 * A timeline over items with spans on the axis (`createTimeIndex`), queried by `TimeRange`s. Calendar ranges need
 * `registry`. Items without a valid span are left out; infinite bounds are allowed. The input is not changed.
 */
export function createTimeline<T>(items: readonly T[], span: (item: T) => {older: number; younger: number} | null | undefined, options: {registry?: CalendarRegistry} = {}): Timeline<T> {
  const spans = items.map(item => span(item))
  const index = createTimeIndex(items.map((_, i) => i), i => spans[i])
  const run = (range: AxisRange | null, query: TimelineQuery = {}): T[] => {
    if (!range) return []
    const mode = query.mode ?? 'overlap', {older: qo, younger: qy, openYounger} = range
    const above = (v: number) => openYounger ? v > qy : v >= qy
    const hits = index.overlapping(qo, qy).filter(i => {
      const {older, younger} = spans[i]!
      if (mode === 'overlap') return above(older)
      if (mode === 'within') return older <= qo && above(younger)
      if (mode === 'starts') return older <= qo && above(older)
      return above(younger)
    })
    if (query.sort === 'time') hits.sort((a, b) => spans[b]!.older - spans[a]!.older || spans[b]!.younger - spans[a]!.younger || a - b)
    return hits.map(i => items[i])
  }
  return {
    get size() {return index.size},
    between: (range, query) => run(resolveTimeRange(range, options.registry), query),
    at: (when, query) => typeof when === 'number'
      ? run(Number.isNaN(when) ? null : {older: when, younger: when, openYounger: false}, query)
      : run(resolveTimeRange({calendar: when.calendar, from: when.day}, options.registry), query),
  }
}

/** A dated item of a pack, for `createTimeline`. */
export interface TimelineEntry {
  kind: 'event' | 'phase' | 'entity' | 'relation' | 'assignment' | 'leg' | 'dating'
  /** The item's id (an entity's ref), and for phases, legs and datings the id of the item they belong to. */
  id: string
  of?: string
  ref?: string
  older: number
  younger: number
  time: AgeInterval
}
/**
 * The dated items of a pack: events, their phases, entities and relations with a time, region assignments, legs of
 * dispersals and (with `datings`) the other published datings of events and entities. `open: 'infinite'` reads an
 * open bound (`openOlder`, `openYounger`) as reaching to the end of time; by default the stored bound, the latest
 * known limit, is used. Undated items (`qualifier: 'undated'`) are left out.
 */
export function timelineEntries(pack: ContentPack, options: {datings?: boolean; open?: 'bound' | 'infinite'} = {}): TimelineEntry[] {
  const out: TimelineEntry[] = []
  const add = (kind: TimelineEntry['kind'], id: string, time: AgeInterval | undefined, extra: {of?: string; ref?: string} = {}) => {
    if (!time || time.qualifier === 'undated') return
    const infinite = options.open === 'infinite'
    out.push({kind, id, ...extra, older: infinite && time.openOlder ? Infinity : time.older, younger: infinite && time.openYounger ? -Infinity : time.younger, time})
  }
  for (const event of pack.events ?? []) {
    add('event', event.id, event.time, {ref: event.ref})
    for (const phase of event.phases ?? []) add('phase', phase.id, phase.time, {of: event.id})
    if (options.datings) for (const dating of event.datings ?? []) add('dating', dating.id, dating.time, {of: event.id})
  }
  for (const entity of pack.entities ?? []) {
    add('entity', entity.ref, entity.time, {ref: entity.ref})
    if (options.datings) for (const dating of entity.datings ?? []) add('dating', dating.id, dating.time, {of: entity.ref})
  }
  for (const relation of pack.relations ?? []) add('relation', relation.id, relation.time)
  for (const assignment of pack.regionAssignments ?? []) add('assignment', assignment.id, assignment.time)
  for (const dispersal of pack.dispersals ?? []) for (const leg of dispersal.legs) add('leg', leg.id, leg.time, {of: dispersal.id})
  return out
}
/** A timeline of the dated items of a pack (`timelineEntries`). */
export function packTimeline(pack: ContentPack, options: {registry?: CalendarRegistry; datings?: boolean; open?: 'bound' | 'infinite'} = {}): Timeline<TimelineEntry> {
  return createTimeline(timelineEntries(pack, options), entry => entry, {registry: options.registry})
}
/**
 * The first and last day numbers of a calendar range, or null when it holds no day (`to` before `from`, a unit
 * without days).
 */
export function rangeDays(range: CalendarRange, registry: CalendarRegistry): {first: number; last: number} | null {
  const calendar = registry.get(range.calendar)
  const days = (unit: CalendarUnit | number) => typeof unit === 'number' ? (Number.isSafeInteger(unit) ? {first: unit, last: unit} : fail(calendar.id, `day number ${unit} is not a whole number`)) : calendar.span(unit)
  const from = days(range.from), to = range.to === undefined ? from : days(range.to)
  return !from || !to || to.last < from.first ? null : {first: from.first, last: to.last}
}
/**
 * An interval for dating an item over a calendar range, as `dayInterval` of `./days` writes days: from the start of
 * its first day to the start of its last (an item of one day is a point). Such an item lies `within` the range.
 */
export function rangeInterval(range: CalendarRange, registry: CalendarRegistry, basis: AgeInterval['basis'] = 'fictional'): AgeInterval {
  const days = rangeDays(range, registry)
  if (!days) throw new RangeError('rangeInterval: the range holds no time')
  return {older: registry.dayToAxis(days.first), younger: registry.dayToAxis(days.last), basis}
}
