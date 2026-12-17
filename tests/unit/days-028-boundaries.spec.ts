import {describe, expect, test} from 'bun:test'
import {lcg} from '../../src/core/random'
import {axisToDay, createDayCalendar, dayEra, dayToAxis, formatDay, gregorianDays, yearOfEra, yearSlots, type DayCalendarDefinition} from '../../src/content/days.ts'

// 0.28 days boundaries (docs/days-028-boundaries.md): time-axis conversion, day-number round trips, zero and negative
// years, leap rules and eras at their edges, and the refusals that keep a wrong day from being written silently.

const g = createDayCalendar(gregorianDays)

describe('whole numbers and the safe day-number range', () => {
  test('a fractional slot index is refused instead of giving NaN', () => {
    expect(() => g.dayNumber({year: 2000, slot: 1.5, day: 3})).toThrow('no slot 1.5')
    expect(() => g.dayNumber({year: 2000, slot: -0.5, day: 3})).toThrow('no slot -0.5')
    expect(g.dayNumber({year: 2000, slot: 1, day: 3})).toBe(g.dayNumber({year: 2000, slot: 'february', day: 3}))
  })
  test('years that are not whole numbers are refused by daysInYear as by yearStart', () => {
    expect(() => g.daysInYear(1.5)).toThrow('is not a whole number')
    expect(() => g.yearStart(1.5)).toThrow('is not a whole number')
    expect(() => g.daysInYear(Number.NaN)).toThrow('is not a whole number')
  })
  test('day numbers beyond 2^53 are refused rather than named wrongly', () => {
    expect(() => g.date(2 ** 53 + 2)).toThrow('outside the safe day-number range')
    expect(() => g.date(1e20)).toThrow('outside the safe day-number range')
    expect(() => g.dayNumber({year: 1e15, slot: 0, day: 1})).toThrow('outside the safe day-number range')
    expect(() => g.dayNumber({year: 2 ** 50, dayOfYear: 1})).toThrow('outside the safe day-number range')
  })
  test('the largest safe day numbers still convert both ways, and one more is refused', () => {
    const top = Number.MAX_SAFE_INTEGER - 719528
    const d = g.date(top)
    expect(g.dayNumber({year: d.year, dayOfYear: d.dayOfYear})).toBe(top)
    expect(() => g.date(top + 1)).toThrow('outside the safe day-number range')
    // The bottom day is named, but its year starts below the safe range, so the calendar refuses to count back to it.
    const bottom = g.date(-Number.MAX_SAFE_INTEGER)
    expect(bottom.year).toBeLessThan(-2e13)
    expect(() => g.dayNumber({year: bottom.year, dayOfYear: bottom.dayOfYear})).toThrow('outside the safe day-number range')
  })
})

describe('names and templates keep to the names the caller gives', () => {
  test('template fields and names do not reach Object.prototype', () => {
    expect(formatDay(g, 0, {slots: {}}, {template: '{constructor} {toString} {__proto__}'})).toBe('{constructor} {toString} {__proto__}')
    expect(formatDay(g, 0, {slots: {}, eras: {}}, {template: '{era}|{year}'})).toBe('ce|1970')
  })
  test('a slot whose id is an Object.prototype key takes its own name or its id', () => {
    const c = createDayCalendar({id: 'proto', slots: [{id: 'constructor', days: 5}, {id: 'valueOf', days: 5}]})
    expect(formatDay(c, 0, {slots: {}}, {template: '{slot} {day}'})).toBe('constructor 1')
    expect(formatDay(c, 5, {slots: {valueOf: 'Festa'}}, {template: '{slot} {day}'})).toBe('Festa 1')
  })
})

describe('eras at their edges', () => {
  test('an explicit era must hold the year (BCE year 5 is not "-4 BCE")', () => {
    expect(() => dayEra(g, 5, 'bce')).toThrow('era bce does not hold year 5')
    expect(() => formatDay(g, g.dayNumber({year: 5, slot: 0, day: 1}), {slots: {}}, {era: 'bce'})).toThrow('does not hold year 5')
    expect(() => dayEra(g, 0, 'ce')).toThrow('era ce does not hold year 0')
  })
  test('year 0 is 1 BCE and the eras meet with no year lost', () => {
    expect(dayEra(g, 0)).toMatchObject({year: 1, era: {id: 'bce'}})
    expect(dayEra(g, 0, 'bce')).toMatchObject({year: 1})
    expect(dayEra(g, 1, 'ce')).toMatchObject({year: 1})
    for (let year = -5; year <= 5; year++) {
      const era = dayEra(g, year)!
      expect(yearOfEra(g, era.era.id, era.year)).toBe(year)
    }
  })
  test('an era with no end holds every later year, one with no start every earlier one', () => {
    const c = createDayCalendar({id: 'open', slots: [{id: 'a', days: 10}], eras: [{id: 'old', zero: 0, to: 100}, {id: 'new', zero: 100, from: 101}]})
    expect(dayEra(c, 100)).toMatchObject({era: {id: 'old'}, year: 100})
    expect(dayEra(c, 101)).toMatchObject({era: {id: 'new'}, year: 1})
    expect(dayEra(c, 101, 'new')).toMatchObject({year: 1})
    expect(() => dayEra(c, 101, 'old')).toThrow('era old does not hold year 101')
  })
})

describe('the axis at large and small magnitudes', () => {
  test('a day round-trips through the axis at 10^6 to 10^9 years, as does the start of every year', () => {
    const random = lcg(20261217)
    for (const year of [1e6, 1e7, 1e8, 3e8, 1e9, -1e9]) {
      const start = g.yearStart(year)
      expect(axisToDay(g, dayToAxis(g, start))).toBe(start)
      for (let k = 0; k < 200; k++) {
        const n = start + Math.floor(random() * g.daysInYear(year))
        expect(axisToDay(g, dayToAxis(g, n))).toBe(n)
      }
    }
  })
  test('rounding never advances exact boundaries while every day remains representable', () => {
    for (const year of [-2e12, -1e10, 1e10, 2e12]) {
      const start = g.yearStart(year)
      for (let d = 0; d < g.daysInYear(year); d++) {
        const axis = dayToAxis(g, start + d)
        expect(axisToDay(g, axis)).toBe(start + d)
        expect(axisToDay(g, axis - .5 / g.daysInYear(year))).toBe(start + d)
      }
    }
  })
  test('a safe year start does not admit a final day outside the safe range', () => {
    const c = createDayCalendar({id: 'edge', firstDay: Number.MAX_SAFE_INTEGER - 1, slots: [{id: 'a', days: 3}]})
    expect(c.dayNumber({year: 0, slot: 'a', day: 2})).toBe(Number.MAX_SAFE_INTEGER)
    expect(() => c.dayNumber({year: 0, slot: 'a', day: 3})).toThrow('safe day-number range')
    expect(() => c.dayNumber({year: 0, dayOfYear: 3})).toThrow('safe day-number range')
    expect(() => c.date(2**53)).toThrow('safe day-number range')
  })
  test('a value a little below a day start counts as that day, one a day short does not', () => {
    // Larger is older: a value slightly older than a day's start is the day before unless it is within a millionth of a day.
    const n = g.dayNumber({year: 1372, slot: 'march', day: 1}), start = dayToAxis(g, n), perDay = 1 / g.daysInYear(1372)
    expect(axisToDay(g, start)).toBe(n)
    expect(axisToDay(g, start + 1e-7 * perDay)).toBe(n)
    expect(axisToDay(g, start + 1e-5 * perDay)).toBe(n - 1)
    expect(axisToDay(g, start - 0.5 * perDay)).toBe(n)
    expect(axisToDay(g, start - 1.5 * perDay)).toBe(n + 1)
  })
})

describe('leap rules and years around zero', () => {
  test('Gregorian leap years match JavaScript Dates from 2000 BCE to 2400 CE, centuries included', () => {
    for (let year = -2000; year <= 2400; year++) {
      // setUTCFullYear, not Date.UTC: Date.UTC maps years 0 to 99 onto 1900 to 1999.
      const probe = new Date(0)
      probe.setUTCFullYear(year, 1, 29)
      const february29 = probe.getUTCMonth() === 1
      if (g.isLeap(year) !== february29) throw new Error(`year ${year}: isLeap ${g.isLeap(year)}`)
      if (g.daysInYear(year) !== (february29 ? 366 : 365)) throw new Error(`year ${year}: ${g.daysInYear(year)} days`)
    }
    expect([-400, -100, 0, 1600, 1700, 1900, 2000, 2100].map(y => g.isLeap(y))).toEqual([true, false, true, true, false, false, true, false])
  })
  test('a leap rule with an offset counts negative years from the same offset', () => {
    const c = createDayCalendar({id: 'off', slots: [{id: 'a', days: 10, leapDays: 1}], leap: [{every: 4, offset: 1, leap: true}]})
    expect([-7, -3, -1, 0, 1, 2, 5].map(y => c.isLeap(y))).toEqual([true, true, false, false, true, false, true])
    expect(c.daysInYear(-3)).toBe(11)
    expect(c.daysInYear(-2)).toBe(10)
  })
  test('year starts add up across year zero and in the negative years, with no gap or overlap', () => {
    const calendars = [g, createDayCalendar({
      id: 'eleven', firstDay: -12 * 367 - 2, slots: [{id: 'a', days: 33}, {id: 'b', days: 1, intercalary: true}, {id: 'c', days: 33, leapDays: 1}],
      leap: [{every: 6, leap: true}, {every: 30, leap: false}],
    })]
    for (const c of calendars) {
      for (let year = -1200; year < 1200; year++) expect(c.yearStart(year + 1) - c.yearStart(year)).toBe(c.daysInYear(year))
    }
  })
  test('a day number back from a year, a slot and a day is the day the axis puts it on, across year zero', () => {
    for (const year of [-1, 0, 1]) {
      const n = g.dayNumber({year, slot: 'december', day: 31})
      expect(dayToAxis(g, n + 1)).toBeCloseTo(dayToAxis(g, g.dayNumber({year: year + 1, slot: 'january', day: 1})), 12)
      expect(g.date(n)).toMatchObject({year, slotId: 'december', day: 31})
    }
  })
})

describe('slots of no length in a year', () => {
  const c = createDayCalendar({
    id: 'edges',
    slots: [{id: 'lead', days: 0, leapDays: 1}, {id: 'a', days: 10}, {id: 'tail', days: 0, leapDays: 1}],
    leap: [{every: 2, leap: true}],
  })
  test('a leap day that opens the year is the first day of a leap year only', () => {
    expect(c.daysInYear(0)).toBe(12)
    expect(c.daysInYear(1)).toBe(10)
    expect(c.date(c.yearStart(0))).toMatchObject({year: 0, slotId: 'lead', day: 1, dayOfYear: 1})
    expect(c.date(c.yearStart(1))).toMatchObject({year: 1, slotId: 'a', day: 1, dayOfYear: 1})
    expect(() => c.dayNumber({year: 1, slot: 'lead', day: 1})).toThrow('has no day 1')
  })
  test('a leap day that closes the year is the last day of a leap year only, and yearSlots leaves it out in common years', () => {
    expect(c.date(c.yearStart(0) + 10)).toMatchObject({year: 0, slotId: 'a', day: 10, dayOfYear: 11})
    expect(c.date(c.yearStart(0) + 11)).toMatchObject({year: 0, slotId: 'tail', day: 1, dayOfYear: 12})
    expect(c.date(c.yearStart(1) + 9)).toMatchObject({year: 1, slotId: 'a', day: 10, dayOfYear: 10})
    expect(() => c.dayNumber({year: 1, slot: 'tail', day: 1})).toThrow('has no day 1')
    expect(yearSlots(c, 1).map(s => s.id)).toEqual(['a'])
    expect(yearSlots(c, 0).map(s => s.id)).toEqual(['lead', 'a', 'tail'])
    expect(yearSlots(c, -1, {empty: true}).map(s => s.days)).toEqual([0, 10, 0])
  })
  test('the year starts of a calendar with leading and trailing slots of no length still tile the axis', () => {
    for (let year = -10; year < 10; year++) {
      expect(c.yearStart(year + 1) - c.yearStart(year)).toBe(c.daysInYear(year))
      expect(dayToAxis(c, c.yearStart(year))).toBeCloseTo(-year, 12)
    }
  })
})

describe('definitions still refused', () => {
  test('a definition with a fractional firstDay or a leap rule with no whole every is refused', () => {
    const base: DayCalendarDefinition = {id: 'x', slots: [{id: 'a', days: 10}]}
    expect(() => createDayCalendar({...base, firstDay: 0.5})).toThrow('firstDay must be a whole number')
    expect(() => createDayCalendar({...base, leap: [{every: 2.5, leap: true}]})).toThrow('positive whole')
  })
})
