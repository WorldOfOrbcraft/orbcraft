/**
 * Locale number formatting with one `Intl.NumberFormat` per locale. `toLocaleString` builds a
 * formatter on every call, which dominated formatting thousands of dates; the text is the same
 * because both go through the same ECMA-402 formatter. Without Intl it falls back unchanged.
 */
const formats = new Map<string, Intl.NumberFormat>()
/** The digits of a whole number in groups of three. */
function grouped(digits: string): string {
  if (digits.length < 4) return digits
  let out = digits.slice(0, digits.length % 3 || 3)
  for (let at = out.length; at < digits.length; at += 3) out += ',' + digits.slice(at, at + 3)
  return out
}
export function localeNumber(value: number, locale: string): string {
  // A whole number, as nearly every year is: its digits in groups of three, which is what the formatter of
  // either locale gives, after the hyphen-minus both write before a negative number. The first formatter of a
  // locale takes a browser several milliseconds to make (some thirty on a slow phone); a page that shows only
  // whole years now makes none, and neither does a map that shows the longitude of its centre, west of Greenwich.
  if (locale === 'en-US' || locale === 'zh-CN') {
    // The negative zero stays the formatter's, which writes its sign.
    const sign = value < 0 ? '-' : '', size = value < 0 ? -value : value
    if (Number.isSafeInteger(size)) {
      if (size > 0 || 1 / value > 0) return sign + grouped(String(size))
    } else if (size > 0 && size < 1e15) {
      // A number with one to three digits after the point, as the edge of a window of years has (4,031.5): the
      // formatter writes the digits a number is written with, and rounds only what has more than three of them.
      const digits = String(size), point = digits.indexOf('.')
      if (point > 0 && digits.length - point <= 4 && digits.indexOf('e') < 0) return sign + grouped(digits.slice(0, point)) + digits.slice(point)
    }
  }
  if (typeof Intl === 'undefined' || typeof Intl.NumberFormat !== 'function') return value.toLocaleString(locale)
  let format = formats.get(locale)
  if (!format) formats.set(locale, format = new Intl.NumberFormat(locale))
  return format.format(value)
}
