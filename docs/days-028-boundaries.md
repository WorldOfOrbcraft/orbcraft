# Days 0.28 boundaries (`/content/days`)

Scope: `src/content/days.ts` (day calendars, day numbers, eras, axis conversion, `formatDay`) and
`tests/unit/days-028-boundaries.spec.ts`. No public names were added or removed; the export list and the
`/content/days` entry are unchanged.

## Defects found and fixed

The boundary tests cover the cases below.

| # | Input | Before | After |
| - | ----- | ------ | ----- |
| 1 | `dayNumber({year, slot: 1.5, day: 3})` | returned `NaN` (slot index not required to be whole) | `RangeError: no slot 1.5` |
| 2 | `date(2 ** 53 + 2)`, `date(1e20)`, `dayNumber({year: 1e15, …})` | returned a plausible but wrong date (day numbers past 2^53 are not exact) | `RangeError: … outside the safe day-number range` |
| 3 | `daysInYear(1.5)` | returned 365 silently (`yearStart` already refused fractional years) | `RangeError: year 1.5 is not a whole number` |
| 4 | `formatDay` with a template field or name key such as `{constructor}`, or a slot id `constructor` / `valueOf` | `in` looked up inherited `Object.prototype` members, so the output was `function Object() { [native code] }` | own keys only; `{constructor}` stays literal and the slot falls back to its id |
| 5 | `formatDay(bceCalendar, 5, …, {era: 'bce'})` (BCE holds years 0 and below) | `-4 BCE` | `RangeError: era bce does not hold year 5` (`dayEra` checks the explicit era's `from`/`to`) |
| 6 | `axisToDay(dayToAxis(n))` around year 10^8 | A fixed tolerance could lose a day to rounding. Scaling the tolerance could advance even Jan 1 by a full day near ±2 × 10^12. | Recognize the actual rounded boundary produced by `dayToAxis`. For other inputs keep the usual millionth-of-a-day tolerance. |

Defects 1–3 and 5 are guards: a call that used to return a wrong or `NaN` value now throws. For every input that worked
before (whole numbers, safe day numbers, years named by a holding era), the results are unchanged. Defect 6 changes
results only within float rounding of the value (a few 10^-6 days at 10^8 years), so the contract "a value a millionth
of a day short of a day's start counts as that day" holds unchanged for ordinary years.

## Checked and found correct (kept as tests)

- Gregorian (`gregorianDays`) against `Date` on 100,000 random days, and leap years and weekdays from -2000 to 2400
  (centuries included, with `setUTCFullYear`, since `Date.UTC` maps years 0–99 onto 1900–1999).
- Year 0 is 1 BCE; `yearOfEra` and `dayEra` round-trip over -5 to 5; eras with only `from` or only `to`.
- Leap rules with an `offset` count negative years from the same offset (-7, -3, -1, 0, 1, 2, 5 checked by hand).
- Zero-length slots at the start and end of a year (a leap day that opens or closes the year): they exist only in leap
  years, `dayNumber` refuses them in common years, and `yearSlots` leaves them out unless `empty`.
- Year starts tile the axis: `yearStart(y + 1) - yearStart(y) = daysInYear(y)` across year zero, for the Gregorian and
  a calendar with intercalary days and a leap rule.
- Definitions still refused: fractional `firstDay`, `every` that is not a whole number.

## Limits

- The day number and its difference from `firstDay` must both be safe integers. `dayNumber` checks the year
  start and the requested day independently. A day near the lower bound may belong to a year whose start is out of range.
- The tests cover all days and midpoints of the Gregorian years ±10^10 and ±2 × 10^12. A floating-point
  year eventually cannot distinguish adjacent dates. Store the integer day number for exact indexing.
- There is no cross-calendar conversion (Julian to Gregorian and similar). `gregorianDays` is proleptic throughout.
- `formatDay` still collapses runs of two or more spaces in its output, including spaces the caller put in a name.
- Calendar definitions are read by reference; a caller that mutates `slots` after `createDayCalendar` gets stale
  precomputed leap cycles.

## Tests

Run the boundary checks together with existing calendar and content use cases.

```sh
rtk bun test tests/unit/days-028-boundaries.spec.ts tests/unit/worlds-days-0160.spec.ts tests/unit/content-model-0200.spec.ts
```
