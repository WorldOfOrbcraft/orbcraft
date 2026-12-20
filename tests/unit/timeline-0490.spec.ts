import {describe, expect, test} from 'bun:test'
import {makePack, rng} from './content-tooling-fixture'
import {
  createCalendarRegistry, createTimeline, dayCalendarSystem, packTimeline, rangeInterval, resolveTimeRange, timelineEntries,
  type CalendarSystem, type DayCalendarSpec,
} from '../../src/content/timeline'
import {dateToBP} from '../../src/content/calendar'
import type {AgeInterval, ContentPack} from '../../src/content/types'

/**
 * An original calendar for the tests: ten months of 30 days, a festival day after every second month, and a leap
 * festival ("Lanternwatch") after the last month every fourth year except every hundredth. Weeks of ten days start
 * again with each month. Years up to 0 are counted backward "before the Founding" (BF), later ones in the Age of Lamps.
 */
const tide: DayCalendarSpec = {
  id: 'tide', kind: 'days', label: {en: 'Tide reckoning', zh: '潮历'},
  slots: [
    {id: 'ebb', days: 30}, {id: 'flow', days: 30}, {id: 'brine', days: 1, intercalary: true},
    {id: 'shoal', days: 30}, {id: 'reef', days: 30}, {id: 'gull', days: 1, intercalary: true},
    {id: 'kelp', days: 30}, {id: 'spume', days: 30}, {id: 'salt', days: 1, intercalary: true},
    {id: 'drift', days: 30}, {id: 'swell', days: 30}, {id: 'mist', days: 1, intercalary: true},
    {id: 'gale', days: 30}, {id: 'still', days: 30}, {id: 'lanternwatch', days: 0, leapDays: 1, intercalary: true},
  ],
  leap: [{every: 4, leap: true}, {every: 100, leap: false}],
  eras: [{id: 'al', zero: 0, from: 1}, {id: 'bf', zero: 1, backward: true, to: 0}],
  week: {length: 10, reset: 'slot'},
  firstDay: 10_000, epochOffset: 2000,
  names: {
    slots: {ebb: {en: 'Ebb', zh: '退潮月'}, flow: {en: 'Flow', zh: '涨潮月'}, brine: {en: 'Brinefeast', zh: '盐宴节'}, lanternwatch: {en: 'Lanternwatch', zh: '守灯节'}},
    eras: {al: {en: 'AL', zh: '灯纪'}, bf: {en: 'BF', zh: '建城前'}},
    weekdays: Array.from({length: 10}, (_, i) => ({en: `D${i + 1}`})),
  },
  templates: {date: {zh: '{era}{year}年{slot}{day}日'}, intercalary: {zh: '{era}{year}年{slot}'}},
}
const registry = () => createCalendarRegistry({calendars: [tide as unknown as {id: string}]})
const unix = (iso: string) => Date.parse(iso + 'T00:00:00Z') / 86_400_000

describe('calendar registry', () => {
  test('Gregorian is built in; kinds and calendars are pluggable and unique', () => {
    const r = registry()
    expect(r.list().map(c => c.id)).toEqual(['gregorian', 'tide'])
    expect(r.kinds()).toEqual(['days'])
    expect(() => r.define(tide as unknown as {id: string})).toThrow(/registered already/)
    expect(() => r.get('nope')).toThrow(/No calendar/)
    expect(() => r.define({id: 'x', kind: 'tally'})).toThrow(/no calendar kind/)
    // A kind of one's own: years of 52 seven-day weeks and one year-end day, numbered by week.
    const stop = r.registerKind<{id: string; epoch: number}>('weeks', spec => {
      const yearDays = 365
      const system: CalendarSystem = {
        id: spec.id, kind: 'weeks',
        dayNumber: date => spec.epoch + date.year * yearDays + ((typeof date.slot === 'number' ? date.slot : 0) * 7) + (date.day ?? 1) - 1,
        date: day => {const d = day - spec.epoch, year = Math.floor(d / yearDays), rest = d - year * yearDays; return {year, slot: Math.min(52, Math.floor(rest / 7)), slotId: `w${Math.floor(rest / 7)}`, day: rest % 7 + 1, dayOfYear: rest + 1, intercalary: rest === 364}},
        span: unit => {const first = spec.epoch + unit.year! * yearDays; return {first, last: first + yearDays - 1}},
        dayToAxis: day => -(day - spec.epoch) / yearDays,
        axisToDay: value => Math.round(spec.epoch - value * yearDays),
        format: day => `day ${day - spec.epoch}`,
        parse: text => spec.epoch + Number(text.replace('day ', '')),
      }
      return system
    })
    const weeks = r.define({id: 'wk', kind: 'weeks', epoch: unix('2026-01-01')})
    expect(r.kinds()).toEqual(['days', 'weeks'])
    expect(r.convert({year: 2026, slot: 'december', day: 31}, 'gregorian', 'wk')).toMatchObject({year: 0, intercalary: true})
    expect(weeks.parse(weeks.format(unix('2026-03-03')))).toBe(unix('2026-03-03'))
    stop()
    expect(r.kinds()).toEqual(['days'])
  })
  test('Gregorian dates, eras and the axis agree with the ISO calendar and `dateToBP`', () => {
    const g = registry().get('gregorian')
    const day = unix('2026-12-20')
    expect(g.dayNumber({year: 2026, slot: 'december', day: 20})).toBe(day)
    expect(g.date(day)).toMatchObject({year: 2026, slotId: 'december', day: 20, weekday: 0, era: {id: 'ce', year: 2026}})
    expect(g.format(day)).toBe('20 December 2026 CE')
    expect(g.format(day, {language: 'zh'})).toBe('公元2026年12月20日')
    expect(g.parse('20 December 2026 CE')).toBe(day)
    expect(g.parse('公元2026年12月20日')).toBe(day)
    expect(g.parse('20 december 2026')).toBe(day)
    // Year 1 BCE is year 0; there is no "year 0 CE".
    expect(g.dayNumber({era: 'bce', year: 1, slot: 'january', day: 1})).toBe(g.dayNumber({year: 0, slot: 'january', day: 1}))
    expect(() => g.dayNumber({era: 'ce', year: 0})).toThrow(/does not hold/)
    expect(g.date(g.dayNumber({year: -43, slot: 'march', day: 15})).era).toEqual({id: 'bce', year: 44})
    expect(g.format(g.dayNumber({era: 'bce', year: 44, slot: 'march', day: 15}))).toBe('15 March 44 BCE')
    // Leap days: 2000 and 2024 have one, 2100 not.
    expect(g.span({year: 2024, slot: 'february'})!.last - g.span({year: 2024, slot: 'february'})!.first).toBe(28)
    expect(() => g.dayNumber({year: 2100, slot: 'february', day: 29})).toThrow()
    expect(g.dayNumber({year: 2000, slot: 'february', day: 29})).toBe(unix('2000-02-29'))
    const r = registry()
    for (const iso of ['2000-01-01', '1950-01-01', '1066-10-14', '2024-02-29']) expect(r.dayToAxis(unix(iso))).toBeCloseTo(dateToBP(iso), 9)
    expect(r.axisCalendar!.id).toBe('gregorian')
    // A weekday that does not match is refused.
    expect(g.parse('20 December 2026 CE', {template: '{weekday} {day} {slot} {year} {era}'})).toBe(day)
    expect(g.parse('Sunday 20 December 2026 CE', {template: '{weekday} {day} {slot} {year} {era}'})).toBe(day)
    expect(() => g.parse('Monday 20 December 2026 CE', {template: '{weekday} {day} {slot} {year} {era}'})).toThrow(/another weekday/)
  })
  test('a fantasy calendar: festival days, a leap festival, eras with a backward count, weeks per month', () => {
    const t = registry().get('tide')
    expect(t.span({year: 4})!.last - t.span({year: 4})!.first + 1).toBe(305)
    expect(t.span({year: 5})!.last - t.span({year: 5})!.first + 1).toBe(304)
    expect(t.span({year: 100, slot: 'lanternwatch'})).toBeNull()
    expect(t.span({year: 104, slot: 'lanternwatch'})).not.toBeNull()
    expect(t.span({year: 5, slot: 'lanternwatch'})).toBeNull()
    expect(t.dayNumber({year: 0, slot: 'ebb', day: 1})).toBe(10_000)
    const brine = t.dayNumber({year: 4, slot: 'brine'})
    expect(t.date(brine)).toMatchObject({slotId: 'brine', intercalary: true, era: {id: 'al', year: 4}})
    expect(t.date(brine).weekday).toBeUndefined()
    expect(t.date(t.dayNumber({year: 4, slot: 'shoal', day: 13}))).toMatchObject({weekday: 2, week: 2})
    expect(t.format(brine)).toBe('Brinefeast 4 AL')
    expect(t.format(brine, {language: 'zh'})).toBe('灯纪4年盐宴节')
    expect(t.format(t.dayNumber({era: 'bf', year: 3, slot: 'ebb', day: 2}))).toBe('2 Ebb 3 BF')
    // Every day of years -3 to 9 (across the era change and two leap years) reads back from its text, in both languages.
    for (let day = t.span({year: -3})!.first; day <= t.span({year: 9})!.last; day++) {
      expect(t.parse(t.format(day))).toBe(day)
      expect(t.parse(t.format(day, {language: 'zh'}), {language: 'zh'})).toBe(day)
    }
    expect(() => t.parse('31 Ebb 4 AL')).toThrow()
    expect(() => t.parse('Lanternwatch 5 AL')).toThrow()
    expect(t.parse('Lanternwatch 4 AL')).toBe(t.dayNumber({year: 4, slot: 'lanternwatch'}))
    expect(t.span({era: 'bf'})).toEqual({first: -Infinity, last: t.span({year: 0})!.last})
    expect(t.span({era: 'al'})).toEqual({first: t.span({year: 1})!.first, last: Infinity})
    expect(() => t.span({slot: 'ebb'})).toThrow()
    expect(() => t.dayNumber({year: 1.5})).toThrow(/whole/)
    expect(() => t.span({year: 1e15})).toThrow(/safe/)
  })
  test('conversion between calendars of one registry goes through the day count', () => {
    const r = registry()
    const day = 10_000 + 4 * 305 + 17
    const g = r.get('gregorian').date(day), t = r.get('tide').date(day)
    expect(r.convert({year: g.year, slot: g.slotId, day: g.day}, 'gregorian', 'tide')).toEqual(t)
    expect(r.convert({year: t.year, slot: t.slotId, day: t.day}, 'tide', 'gregorian')).toEqual(g)
  })
})

describe('time ranges and timelines', () => {
  const r = registry()
  const t = r.get('tide')
  const on = (unit: {year: number; slot: string; day?: number}): AgeInterval => rangeInterval({calendar: 'tide', from: unit}, r)
  const point = (day: number): AgeInterval => {const v = r.dayToAxis(day); return {older: v, younger: v, basis: 'fictional'}}
  const d = (year: number, slot: string, day = 1) => t.dayNumber({year, slot, day})
  const entries = [
    {id: 'day-1', time: point(d(4, 'ebb', 1))},
    {id: 'day-2', time: point(d(4, 'ebb', 2))},
    {id: 'day-30', time: point(d(4, 'ebb', 30))},
    {id: 'flow-1', time: point(d(4, 'flow', 1))},
    {id: 'ebb-month', time: on({year: 4, slot: 'ebb'})},
    {id: 'brine', time: point(d(4, 'brine'))},
    {id: 'lantern', time: point(d(4, 'lanternwatch'))},
    {id: 'year-5', time: on({year: 5, slot: 'ebb', day: 1})},
    {id: 'long', time: {older: r.dayToAxis(d(-2, 'ebb')), younger: r.dayToAxis(d(6, 'ebb')), basis: 'fictional' as const}},
    {id: 'forever', time: {older: r.dayToAxis(d(3, 'ebb')), younger: -Infinity, basis: 'fictional' as const}},
  ]
  const line = createTimeline(entries, e => e.time, {registry: r})
  const ids = (list: {id: string}[]) => list.map(e => e.id)

  test('a day holds what happens on it and what spans it, not the day after', () => {
    expect(ids(line.between({calendar: 'tide', from: {year: 4, slot: 'ebb', day: 1}}))).toEqual(['day-1', 'ebb-month', 'long', 'forever'])
    expect(ids(line.between({calendar: 'tide', from: {year: 4, slot: 'ebb', day: 30}}))).toEqual(['day-30', 'ebb-month', 'long', 'forever'])
    expect(ids(line.at({calendar: 'tide', day: d(4, 'flow', 1)}))).toEqual(['flow-1', 'long', 'forever'])
    expect(ids(line.between({calendar: 'tide', from: d(4, 'ebb', 2), to: d(4, 'ebb', 2)}))).toEqual(['day-2', 'ebb-month', 'long', 'forever'])
  })
  test('months, festivals, years and eras; a festival that does not happen holds nothing', () => {
    expect(ids(line.between({calendar: 'tide', from: {year: 4, slot: 'ebb'}}, {mode: 'within'}))).toEqual(['day-1', 'day-2', 'day-30', 'ebb-month'])
    expect(ids(line.between({calendar: 'tide', from: {year: 4, slot: 'lanternwatch'}}, {mode: 'within'}))).toEqual(['lantern'])
    expect(line.between({calendar: 'tide', from: {year: 5, slot: 'lanternwatch'}})).toEqual([])
    expect(ids(line.between({calendar: 'tide', from: {year: 4}}, {mode: 'within'}))).toEqual(['day-1', 'day-2', 'day-30', 'flow-1', 'ebb-month', 'brine', 'lantern'])
    expect(ids(line.between({calendar: 'tide', from: {year: 4}, to: {year: 5}}, {mode: 'within'}))).toContain('year-5')
    expect(ids(line.between({calendar: 'tide', from: {era: 'bf'}}))).toEqual(['long'])
    expect(ids(line.between({calendar: 'tide', from: {era: 'bf'}}, {mode: 'within'}))).toEqual([])
    expect(ids(line.between({calendar: 'tide', from: {era: 'al'}}, {mode: 'starts'}))).toEqual(['day-1', 'day-2', 'day-30', 'flow-1', 'ebb-month', 'brine', 'lantern', 'year-5', 'forever'])
    expect(ids(line.between({calendar: 'tide', from: {era: 'bf', year: 3}, to: {era: 'al', year: 3}}, {mode: 'ends'}))).toEqual([])
    expect(ids(line.between({calendar: 'tide', from: {year: 5}, to: {year: 6}}, {mode: 'ends'}))).toEqual(['year-5', 'long'])
  })
  test('a range that ends before it starts is empty; axis ranges are closed; sorting by time', () => {
    expect(line.between({calendar: 'tide', from: {year: 5}, to: {year: 4}})).toEqual([])
    expect(line.between({older: 1, younger: 2})).toEqual([])
    const v = r.dayToAxis(d(4, 'ebb', 2))
    expect(ids(line.between({older: v, younger: v}))).toEqual(['day-2', 'ebb-month', 'long', 'forever'])
    expect(ids(line.at(v, {sort: 'time'}))).toEqual(['long', 'forever', 'ebb-month', 'day-2'])
    expect(line.at(NaN)).toEqual([])
    // The month dated with rangeInterval lies within the month, and touches neither day beside it.
    const month = on({year: 4, slot: 'ebb'})
    expect(month).toEqual({older: r.dayToAxis(d(4, 'ebb', 1)), younger: r.dayToAxis(d(4, 'ebb', 30)), basis: 'fictional'})
    expect(ids(line.at({calendar: 'tide', day: d(4, 'flow', 1)}))).not.toContain('ebb-month')
    expect(resolveTimeRange({calendar: 'tide', from: {year: 4}}, r)).toEqual({older: r.dayToAxis(d(4, 'ebb')), younger: r.dayToAxis(d(5, 'ebb')), openYounger: true})
    expect(() => resolveTimeRange({calendar: 'tide', from: {year: 4}})).toThrow(/registry/)
    expect(() => rangeInterval({calendar: 'tide', from: {year: 5, slot: 'lanternwatch'}}, r)).toThrow(/no time/)
  })
  test('queries agree with a scan, for random ranges over a pack', () => {
    const pack = makePack({entities: 800, seed: 13}) as unknown as ContentPack
    const timeline = packTimeline(pack)
    const all = timelineEntries(pack)
    const rand = rng(5)
    for (let k = 0; k < 300; k++) {
      const a = rand() * 6000 - 500, b = rand() * 6000 - 500, older = Math.max(a, b), younger = Math.min(a, b)
      for (const mode of ['overlap', 'within', 'starts', 'ends'] as const) {
        const expected = all.filter(e => mode === 'overlap' ? e.older >= younger && e.younger <= older : mode === 'within' ? e.older <= older && e.younger >= younger : mode === 'starts' ? e.older <= older && e.older >= younger : e.younger <= older && e.younger >= younger)
        expect(timeline.between({older, younger}, {mode})).toEqual(expected)
      }
    }
    const kinds = new Set(all.map(e => e.kind))
    expect([...kinds].sort()).toEqual(['assignment', 'entity', 'event', 'leg', 'relation'])
  })
  test('open bounds read as the end of time on request; undated items are left out', () => {
    const pack = {
      format: 'orbcraft.content/v1', id: 'p', version: '1', producer: 't', generatedAt: '2026-12-20', sources: [], claims: [],
      entities: [
        {id: 'a', ref: 't:a', type: 'x', name: {en: 'A'}, claims: [], time: {older: 100, younger: 50, openOlder: true, basis: 'fictional'}},
        {id: 'b', ref: 't:b', type: 'x', name: {en: 'B'}, claims: [], time: {older: 0, younger: 0, qualifier: 'undated', basis: 'fictional'}},
      ],
    } as ContentPack
    expect(packTimeline(pack).between({older: 500, younger: 400})).toEqual([])
    expect(packTimeline(pack, {open: 'infinite'}).between({older: 500, younger: 400}).map(e => e.id)).toEqual(['t:a'])
    expect(timelineEntries(pack).length).toBe(1)
  })
  test('dayCalendarSystem stands alone', () => {
    const alone = dayCalendarSystem({...tide, id: 'alone'})
    expect(alone.kind).toBe('days')
    expect(alone.dayToAxis(10_000)).toBe(2000)
  })
})
