import {expect, test} from 'bun:test'
import {localeNumber} from '../../src/content/numberFormat.ts'
import {formatAgeValue} from '../../src/content/time.ts'

function rng(seed) {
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
    const wrong = []
    const check = value => {checked++; if (localeNumber(value, locale) !== format.format(value) && wrong.length < 5) wrong.push(`${value}: ${localeNumber(value, locale)} for ${format.format(value)}`)}
    for (let value = 0; value <= 120000; value++) check(value)
    for (let e = 0; e <= 53; e++) for (const d of [-2, -1, 0, 1, 2]) check(2 ** e + d)
    for (let k = 0; k < 60000; k++) check(Math.floor(random() * 10 ** (1 + Math.floor(random() * 16))))
    for (const value of [999, 1000, 9999, 10000, 99999, 100000, 999999, 1000000, 1e15, Number.MAX_SAFE_INTEGER]) check(value)
    // What is left to the formatter: negative numbers, the negative zero, fractions, and what is no whole number an engine can count on.
    for (const value of [-0, -1, -1234567, 0.5, 1234.5, 1234.56, 12345.678, NaN, Infinity, -Infinity, 2 ** 53 + 2, 2 ** 60, 1e21, 1e22]) check(value)
    expect(wrong).toEqual([])
  }
  expect(checked).toBeGreaterThan(360000)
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
  Object.defineProperty(Intl.NumberFormat.prototype, 'format', {configurable: true, get() {used++; return descriptor.get.call(this)}})
  try {
    expect(formatAgeValue(13949, 'BCE/CE', 'en')).toBe('12,000 BCE')
    expect(formatAgeValue(13949, 'BCE/CE', 'zh')).toBe('公元前 12,000 年')
    expect(formatAgeValue(-50, 'BCE/CE', 'en')).toBe('2,000 CE')
    expect(localeNumber(2026, 'zh-CN')).toBe('2,026')
    expect(used).toBe(0)
    // A year with a fraction is the formatter's.
    expect(localeNumber(1234.5, 'en-US')).toBe('1,234.5')
    expect(used).toBe(1)
  } finally {
    Object.defineProperty(Intl.NumberFormat.prototype, 'format', descriptor)
  }
})
