import {describe, expect, test} from 'bun:test'
import {axisToDay, createDayCalendar, dayEra, dayInterval, dayToAxis, formatDay, gregorianDays, yearOfEra} from '../../src/content/days.ts'
import {createTimeIndex, dateToBP, fictionalTimeSystem, yearToAxis} from '../../src/content/index.ts'

// 0.16.0 lib-worlds (docs/worlds-0160.md, #74): calendars counted in days. The Gregorian calendar is checked against
// JavaScript's Date on 100,000 random days, the Calendar of Harptos against the Toril atlas's own day code
// (toril-atlas src/calendar/harptos.ts, read 2026-12-12) on every day of 1,511 years, and a calendar of 367 or 368
// days with weeks that leave out festival days against a day-by-day count.
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647

describe('Gregorian days against Date', () => {
  const g = createDayCalendar(gregorianDays)
  test('100,000 random days within ±100,000,000 days of 1970 agree in year, month, day and weekday, both ways', () => {
    const random = generator(20261212)
    let leapDays = 0
    for (let k = 0; k < 100000; k++) {
      const n = Math.floor((random() * 2 - 1) * 1e8)
      const date = new Date(n * 864e5), d = g.date(n)
      if (d.year !== date.getUTCFullYear() || d.slot !== date.getUTCMonth() || d.day !== date.getUTCDate() || d.weekday !== date.getUTCDay()) {
        throw new Error(`day ${n}: ${JSON.stringify(d)} against ${date.toISOString()}`)
      }
      if (g.dayNumber({year: d.year, slot: d.slotId, day: d.day}) !== n || g.dayNumber({year: d.year, dayOfYear: d.dayOfYear}) !== n) throw new Error(`day ${n} back`)
      if (axisToDay(g, dayToAxis(g, n)) !== n) throw new Error(`day ${n} through the axis`)
      if (d.slot === 1 && d.day === 29) leapDays++
    }
    expect(leapDays).toBeGreaterThan(10)
  })
  test('years, leap years and the axis of dateToBP', () => {
    expect(g.date(0)).toEqual({year: 1970, slot: 0, slotId: 'january', day: 1, dayOfYear: 1, intercalary: false, weekday: 4})
    expect([1900, 2000, 2024, 2100, -4, 0].map(y => g.isLeap(y))).toEqual([false, true, true, false, true, true])
    expect(g.daysInYear(2000)).toBe(366)
    for (const iso of ['1970-01-01', '2000-02-29', '1066-10-14', '0001-01-01', '-0043-03-15', '-9999-12-31']) {
      const [year, month, day] = iso.startsWith('-') ? [-Number(iso.slice(1, 5)), Number(iso.slice(6, 8)), Number(iso.slice(9))] : iso.split('-').map(Number)
      const n = g.dayNumber({year, slot: month - 1, day})
      expect(dayToAxis(g, n)).toBeCloseTo(dateToBP(iso), 9)
    }
  })
  test('eras and text in the caller\'s names', () => {
    const months = Object.fromEntries(gregorianDays.slots.map(s => [s.id, s.id[0].toUpperCase() + s.id.slice(1)]))
    const ides = g.dayNumber({year: yearOfEra(g, 'bce', 44), slot: 'march', day: 15})
    expect(dayEra(g, g.date(ides).year)).toEqual({era: gregorianDays.eras![1], year: 44})
    expect(formatDay(g, ides, {slots: months, eras: {bce: 'BC', ce: 'AD'}})).toBe('15 March 44 BC')
    expect(formatDay(g, 0, {slots: {january: '1月'}, eras: {ce: '公元'}, weekdays: ['日', '一', '二', '三', '四', '五', '六']}, {template: '{era}{year}年{slot}{day}日 星期{weekday}'})).toBe('公元1970年1月1日 星期四')
    expect(formatDay(g, 0, {slots: months}, {template: '{year}-{dayOfYear}', era: 'ce'})).toBe('1970-1')
  })
})

/** The Toril atlas's Harptos code, as it is (TypeScript types removed). */
const MONTHS = ['hammer', 'alturiak', 'ches', 'tarsakh', 'mirtul', 'kythorn', 'flamerule', 'eleasis', 'eleint', 'marpenoth', 'uktar', 'nightal'].map((id, i) => ({id: `month-${id}`, number: i + 1}))
const FESTIVALS = [
  {id: 'festival-midwinter', after: 1}, {id: 'festival-greengrass', after: 4}, {id: 'festival-midsummer', after: 7},
  {id: 'festival-shieldmeet', after: 7, leapOnly: true}, {id: 'festival-highharvestide', after: 9}, {id: 'festival-feast-of-the-moon', after: 11},
]
const isShieldmeetYear = (year: number) => ((year % 4) + 4) % 4 === 0
const daysInYear = (year: number) => 365 + (isShieldmeetYear(year) ? 1 : 0)
function yearLayout(year: number) {
  const out = []
  let day = 1
  for (const month of MONTHS) {
    out.push({kind: 'month' as const, month, start: day})
    day += 30
    for (const festival of FESTIVALS) {
      if (festival.after !== month.number || (festival.leapOnly && !isShieldmeetYear(year))) continue
      out.push({kind: 'festival' as const, festival, day})
      day += 1
    }
  }
  return out
}
function dateOfDay(year: number, dayOfYear: number) {
  for (const slot of yearLayout(year)) {
    if (slot.kind === 'festival' && slot.day === dayOfYear) return {kind: 'festival' as const, festival: slot.festival}
    if (slot.kind === 'month' && dayOfYear >= slot.start && dayOfYear < slot.start + 30) {
      const day = dayOfYear - slot.start + 1
      return {kind: 'month' as const, month: slot.month, day, tenday: Math.ceil(day / 10)}
    }
  }
}

/** Harptos as a day calendar: the year in order, festival days between months, Shieldmeet in years divisible by four. */
const harptos: import('../../src/content/days').DayCalendarDefinition = {
  id: 'harptos',
  slots: MONTHS.flatMap(month => [{id: month.id, days: 30}, ...FESTIVALS.filter(f => f.after === month.number).map(f => ({id: f.id, days: f.leapOnly ? 0 : 1, leapDays: f.leapOnly ? 1 : 0, intercalary: true}))]),
  leap: [{every: 4, leap: true}],
  eras: [{id: 'dr', zero: 0}],
  week: {length: 10, reset: 'slot'},
  epochOffset: 1489,
}

describe('the Calendar of Harptos', () => {
  const h = createDayCalendar(harptos)
  test('every day of 1,511 years (-10 to 1500 DR) is the Toril atlas\'s date, and back', () => {
    let n = h.yearStart(-10), festivals = 0
    for (let year = -10; year <= 1500; year++) {
      expect(h.daysInYear(year)).toBe(daysInYear(year))
      for (let dayOfYear = 1; dayOfYear <= daysInYear(year); dayOfYear++, n++) {
        const theirs = dateOfDay(year, dayOfYear), ours = h.date(n)
        const same = ours.year === year && ours.dayOfYear === dayOfYear && (theirs!.kind === 'festival'
          ? ours.intercalary && ours.slotId === theirs!.festival!.id && ours.weekday === undefined
          : !ours.intercalary && ours.slotId === theirs!.month!.id && ours.day === theirs!.day && ours.week === theirs!.tenday && ours.weekday === (theirs!.day - 1) % 10)
        if (!same) throw new Error(`${year} DR day ${dayOfYear}: ${JSON.stringify(ours)} against ${JSON.stringify(theirs)}`)
        if (theirs!.kind === 'festival') festivals++
      }
    }
    expect(festivals).toBe(1511 * 5 + 378)
  })
  test('Shieldmeet only in leap years; text in English and Chinese names the site gives', () => {
    const names = {en: {'month-hammer': 'Hammer', 'festival-shieldmeet': 'Shieldmeet', 'month-eleasis': 'Eleasis'}, zh: {'month-hammer': '锤月', 'festival-shieldmeet': '盾会日', 'month-eleasis': '埃莱西斯月'}}
    const shieldmeet = h.dayNumber({year: 1372, slot: 'festival-shieldmeet', day: 1})
    expect(() => h.dayNumber({year: 1371, slot: 'festival-shieldmeet', day: 1})).toThrow('has no day 1')
    expect(formatDay(h, shieldmeet, {slots: names.en, eras: {dr: 'DR'}})).toBe('Shieldmeet 1372 DR')
    expect(formatDay(h, shieldmeet + 1, {slots: names.en, eras: {dr: 'DR'}}, {template: '{day} {slot} {year} {era} (tenday {week})'})).toBe('1 Eleasis 1372 DR (tenday 1)')
    expect(formatDay(h, h.dayNumber({year: 1489, slot: 'month-hammer', day: 21}), {slots: names.zh, eras: {dr: '谷地纪年'}}, {template: '{era} {year} 年 {slot} {day} 日（第 {week} 旬）'}))
      .toBe('谷地纪年 1489 年 锤月 21 日（第 3 旬）')
  })
  test('days go on the world\'s year axis and into a time index', () => {
    const dr = fictionalTimeSystem('dr', {en: 'Dale Reckoning'}, {id: 'dr', label: {en: 'DR'}, era: {en: 'DR'}, epochOffset: 1489}).calendars[0]
    for (const year of [-100, 0, 1372, 1489, 1500]) expect(dayToAxis(h, h.yearStart(year))).toBe(yearToAxis(dr as Parameters<typeof yearToAxis>[0], year))
    const day = (year: number, slot: string, d: number) => h.dayNumber({year, slot, day: d})
    const events = [
      {id: 'siege', time: dayInterval(h, day(1372, 'month-ches', 3), day(1372, 'month-tarsakh', 12))},
      {id: 'feast', time: dayInterval(h, day(1372, 'festival-greengrass', 1))},
      {id: 'later', time: dayInterval(h, day(1373, 'month-hammer', 1))},
    ]
    const index = createTimeIndex(events, e => e.time)
    expect(index.at(dayToAxis(h, day(1372, 'month-tarsakh', 1))).map(e => e.id)).toEqual(['siege'])
    expect(index.at(dayToAxis(h, day(1372, 'festival-greengrass', 1))).map(e => e.id)).toEqual(['feast'])
    expect(index.overlapping(dayToAxis(h, day(1372, 'month-hammer', 1)), dayToAxis(h, day(1372, 'month-nightal', 30))).map(e => e.id)).toEqual(['siege', 'feast'])
  })
})

describe('a calendar that is not 365 days long', () => {
  // Eleven months of 33 days and four festival days (367 days); one more festival day every 6th year, except every
  // 30th; a six-day week that skips festival days.
  const definition: import('../../src/content/days').DayCalendarDefinition = {
    id: 'eleven',
    slots: [
      {id: 'thaw', days: 33}, {id: 'seed', days: 33}, {id: 'spring-rite', days: 1, intercalary: true}, {id: 'rain', days: 33}, {id: 'bloom', days: 33},
      {id: 'sun', days: 33}, {id: 'midyear', days: 1, leapDays: 1, intercalary: true}, {id: 'high', days: 33}, {id: 'ripe', days: 33}, {id: 'reap', days: 33},
      {id: 'autumn-rite', days: 1, intercalary: true}, {id: 'mist', days: 33}, {id: 'frost', days: 33}, {id: 'dark', days: 33}, {id: 'year-end', days: 1, intercalary: true},
    ],
    leap: [{every: 6, leap: true}, {every: 30, leap: false}],
    eras: [{id: 'ae', zero: 0, from: 1}, {id: 'before', zero: 1, backward: true, to: 0}],
    week: {length: 6, firstWeekday: 2, intercalary: 'outside'},
    firstDay: -12 * 367 - 2,
    epochOffset: 500,
  }
  const c = createDayCalendar(definition)
  test('a day-by-day count over 420 years agrees with every date, weekday and day number', () => {
    const naiveLeap = (year: number) => ((year % 6) + 6) % 6 === 0 && ((year % 30) + 30) % 30 !== 0
    let n = c.yearStart(-200), weekday = null, counted = 0, festival = 0
    for (let year = -200; year < 220; year++) {
      expect(c.daysInYear(year)).toBe(367 + (naiveLeap(year) ? 1 : 0))
      let dayOfYear = 1
      for (const [slot, s] of definition.slots.entries()) {
        const days = s.days + (naiveLeap(year) ? s.leapDays ?? 0 : 0)
        for (let day = 1; day <= days; day++, dayOfYear++, n++) {
          const d = c.date(n)
          if (d.year !== year || d.slot !== slot || d.day !== day || d.dayOfYear !== dayOfYear || d.intercalary !== !!s.intercalary) throw new Error(`day ${n}: ${JSON.stringify(d)}`)
          if (s.intercalary) {if (d.weekday !== undefined) throw new Error(`festival ${n} has a weekday`); festival++}
          else {
            if (weekday !== null && d.weekday !== (weekday! + 1) % 6) throw new Error(`day ${n}: weekday ${d.weekday} after ${weekday}`)
            weekday = d.weekday; counted++
          }
          if (c.dayNumber({year, slot: s.id, day}) !== n || axisToDay(c, dayToAxis(c, n)) !== n) throw new Error(`day ${n} back`)
        }
      }
    }
    expect(counted).toBeGreaterThan(150000)
    expect(festival).toBeGreaterThan(1600)
    // Years 0 to 11 have 12 × 367 + 1 days (6 is leap, 0 is not): day 0 is 2 Thaw of year 12, on weekday `firstWeekday`.
    expect(c.date(0)).toEqual({year: 12, slot: 0, slotId: 'thaw', day: 2, dayOfYear: 2, intercalary: false, weekday: 2})
  })
  test('eras without a year zero', () => {
    expect(dayEra(c, 1)).toMatchObject({year: 1, era: {id: 'ae'}})
    expect(dayEra(c, 0)).toMatchObject({year: 1, era: {id: 'before'}})
    expect(yearOfEra(c, 'before', 3)).toBe(-2)
  })
  test('definitions with mistakes are refused', () => {
    expect(() => createDayCalendar({id: 'x', slots: []})).toThrow('at least one slot')
    expect(() => createDayCalendar({id: 'x', slots: [{id: 'a', days: 1.5}]})).toThrow('whole, non-negative days')
    expect(() => createDayCalendar({id: 'x', slots: [{id: 'a', days: 0}]})).toThrow('at least one day')
    expect(() => createDayCalendar({id: 'x', slots: [{id: 'a', days: 10}], leap: [{every: 0, leap: true}]})).toThrow('positive whole')
    expect(() => createDayCalendar({id: 'x', slots: [{id: 'a', days: 10}, {id: 'a', days: 3}]})).toThrow('duplicate slot')
    expect(() => c.date(1.5)).toThrow('not a whole number')
  })
})
