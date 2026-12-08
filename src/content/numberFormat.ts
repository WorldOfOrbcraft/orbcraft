/**
 * Locale number formatting with one `Intl.NumberFormat` per locale. `toLocaleString` builds a
 * formatter on every call, which dominated formatting thousands of dates; the text is the same
 * because both go through the same ECMA-402 formatter. Without Intl it falls back unchanged.
 */
const formats = new Map<string, Intl.NumberFormat>()
export function localeNumber(value: number, locale: string): string {
  if (typeof Intl === 'undefined' || typeof Intl.NumberFormat !== 'function') return value.toLocaleString(locale)
  let format = formats.get(locale)
  if (!format) formats.set(locale, format = new Intl.NumberFormat(locale))
  return format.format(value)
}
