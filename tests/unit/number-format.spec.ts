import {expect, test} from 'bun:test'
import {localeNumber} from '../../src/content/numberFormat.ts'
import {formatAgeValue} from '../../src/content/time.ts'
import {formatInCalendar} from '../../src/content/calendar.ts'

function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test('whole numbers grouped without a formatter read as the formatter of the locale writes them', () => {
  const random = rng(5)
  let checked = 0
  for (const locale of ['en-US', 'zh-CN']) {
    const format = new Intl.NumberFormat(locale)
    const wrong: string[] = []
    const check = (value: number) => {checked++; if (localeNumber(value, locale) !== format.format(value) && wrong.length < 5) wrong.push(`${value}: ${localeNumber(value, locale)} for ${format.format(value)}`)}
    for (let value = 0; value <= 120000; value++) check(value)
    for (let e = 0; e <= 53; e++) for (const d of [-2, -1, 0, 1, 2]) check(2 ** e + d)
    for (let k = 0; k < 60000; k++) check(Math.floor(random() * 10 ** (1 + Math.floor(random() * 16))))
    for (const value of [999, 1000, 9999, 10000, 99999, 100000, 999999, 1000000, 1e15, Number.MAX_SAFE_INTEGER]) check(value)
    // Numbers with up to three digits after the point are written without a formatter too.
    for (const value of [0.5, 1234.5, 1234.56, 12345.678, 0.001, 0.999, 999.999, 1000.5, 4031.5, 123456789.25, 0.1 + 0.2 - 0.3 + 0.125, 1e14 + 0.5, 562949953421311.5]) check(value)
    for (let k = 0; k < 60000; k++) {
      const places = 1 + Math.floor(random() * 3), whole = Math.floor(random() * 10 ** (1 + Math.floor(random() * 9)))
      check(whole + Math.round(random() * 10 ** places) / 10 ** places)
      check(Math.round(random() * 1e7) / 100)
    }
    // Negative numbers are written the same way after their sign.
    for (let value = 1; value <= 20000; value++) check(-value)
    for (let k = 0; k < 40000; k++) {
      const places = 1 + Math.floor(random() * 3), whole = Math.floor(random() * 10 ** (1 + Math.floor(random() * 9)))
      check(-(whole + Math.round(random() * 10 ** places) / 10 ** places))
      check(-Math.floor(random() * 10 ** (1 + Math.floor(random() * 16))))
    }
    for (const value of [-1.63, -0.001, -999.999, -1000.5, -Number.MAX_SAFE_INTEGER, -1e15, -562949953421311.5, -179.25]) check(value)
    // What is left to the formatter: the negative zero, more than three digits after the point (which it rounds),
    // numbers written with an exponent, and what is no whole number an engine can count on.
    for (const value of [-0, -1, -1234567, -0.5, -1234.5, 1.0005, 1.0015, 2.00049, 0.0004, 0.0005, 1234.5678, 0.1 + 0.2, 1 / 3, 1e-7, 2.5e-7, 5e-324, 1e15 + 0.5, NaN, Infinity, -Infinity, 2 ** 53 + 2, 2 ** 60, 1e21, 1e22]) check(value)
    for (let k = 0; k < 20000; k++) check(random() * 10 ** (Math.floor(random() * 12) - 4))
    expect(wrong).toEqual([])
  }
  expect(checked).toBeGreaterThan(840000)
  expect(localeNumber(-1.63, 'en-US')).toBe('-1.63')
  expect(localeNumber(-12000, 'zh-CN')).toBe('-12,000')
  expect(localeNumber(4031.5, 'zh-CN')).toBe('4,031.5')
  expect(localeNumber(0.25, 'en-US')).toBe('0.25')
  expect(localeNumber(12000, 'en-US')).toBe('12,000')
  expect(localeNumber(1234567, 'zh-CN')).toBe('1,234,567')
  expect(localeNumber(0, 'en-US')).toBe('0')
  expect(localeNumber(999, 'zh-CN')).toBe('999')
  // A locale that groups otherwise goes to its formatter.
  expect(localeNumber(1234567, 'de-DE')).toBe(new Intl.NumberFormat('de-DE').format(1234567))
})

test('a whole year is written without a number formatter', () => {
  // A formatter made earlier is kept, so what is counted is the use of one, made now or before.
  const descriptor = Object.getOwnPropertyDescriptor(Intl.NumberFormat.prototype, 'format')
  let used = 0
  Object.defineProperty(Intl.NumberFormat.prototype, 'format', {configurable: true, get() {used++; return descriptor!.get!.call(this)}})
  try {
    expect(formatAgeValue(13949, 'BCE/CE', 'en')).toBe('12,000 BCE')
    expect(formatAgeValue(13949, 'BCE/CE', 'zh')).toBe('公元前 12,000 年')
    expect(formatAgeValue(-50, 'BCE/CE', 'en')).toBe('2,000 CE')
    expect(localeNumber(2026, 'zh-CN')).toBe('2,026')
    // So is the edge of a window of years, half a year off.
    expect(localeNumber(1234.5, 'en-US')).toBe('1,234.5')
    // And the centre of a map west of Greenwich or south of the equator.
    expect(localeNumber(-1.63, 'en-US')).toBe('-1.63')
    expect(localeNumber(-74, 'zh-CN')).toBe('-74')
    expect(formatInCalendar({id: 'sy', kind: 'year-count', label: {en: 'Years of a setting'}, era: {en: 'SY eq.'}, epochOffset: 5000}, 968.5, 'zh')).toBe('SY eq. 4,031.5 年')
    expect(used).toBe(0)
    // A number with more digits after the point than the formatter writes is the formatter's to round.
    expect(localeNumber(1234.5678, 'en-US')).toBe('1,234.568')
    expect(used).toBe(1)
  } finally {
    Object.defineProperty(Intl.NumberFormat.prototype, 'format', descriptor!)
  }
})
