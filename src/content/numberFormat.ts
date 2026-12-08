/**
 * Locale number formatting with one `Intl.NumberFormat` per locale. `toLocaleString` builds a
 * formatter on every call, which dominated formatting thousands of dates; the text is the same
 * because both go through the same ECMA-402 formatter. Without Intl it falls back unchanged.
 */
const formats = new Map<string, Intl.NumberFormat>()
export function localeNumber(value: number, locale: string): string {
  // A whole number that is not negative, as nearly every year is: its digits in groups of three, which is what
  // the formatter of either locale gives. The first formatter of a locale takes a browser several milliseconds
  // to make (some thirty on a slow phone); a page that shows only whole years now makes none.
  if ((locale === 'en-US' || locale === 'zh-CN') && Number.isSafeInteger(value) && (value > 0 || 1 / value > 0)) {
    const digits = String(value)
    if (digits.length < 4) return digits
    let out = digits.slice(0, digits.length % 3 || 3)
    for (let at = out.length; at < digits.length; at += 3) out += ',' + digits.slice(at, at + 3)
    return out
  }
  if (typeof Intl === 'undefined' || typeof Intl.NumberFormat !== 'function') return value.toLocaleString(locale)
  let format = formats.get(locale)
  if (!format) formats.set(locale, format = new Intl.NumberFormat(locale))
  return format.format(value)
}
