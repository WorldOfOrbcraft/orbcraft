// Trigonometry that gives the same bits on every JavaScript engine (0.18.0). ECMAScript leaves Math.sin, Math.cos,
// Math.atan2, Math.acos, Math.tan and Math.hypot "implementation-approximated", and engines differ in the last bits
// (V8 in Node and JavaScriptCore in Bun do). +, −, ×, ÷, Math.sqrt, Math.round and Math.abs are exactly rounded
// (IEEE 754) and the language forbids fusing them, so a function made of them alone is the same everywhere. These are
// such functions: polynomial series after exact-operation argument reduction, within a few units in the last place of
// Math's (tests/unit/bodies-0180.spec.mjs measures it). Used where results must replay byte for byte across engines
// (`sphereSurface`); elsewhere Math is faster and as good.

const HALF_PI_HI = 1.5707963267341256 // π/2 to 33 bits: k·HALF_PI_HI is exact for |k| < 2²⁰
const HALF_PI_LO = 6.077100506506192e-11 // the rest of π/2
const HALF_PI = 1.5707963267948966, QUARTER_PI = 0.7853981633974483, PI = 3.141592653589793
const TAN_EIGHTH_PI = 0.41421356237309503

/** sin r and cos r for |r| ≤ π/4: Taylor series to r¹⁹ and r²⁰ (the remainder is below 1e-19 there). */
function sinSmall(r: number) {
  const z = r * r
  return r + r * z * (-1 / 6 + z * (1 / 120 + z * (-1 / 5040 + z * (1 / 362880 + z * (-1 / 39916800 + z * (1 / 6227020800
    + z * (-1 / 1307674368000 + z * (1 / 355687428096000 + z * (-1 / 121645100408832000)))))))))
}
function cosSmall(r: number) {
  const z = r * r
  return 1 + z * (-1 / 2 + z * (1 / 24 + z * (-1 / 720 + z * (1 / 40320 + z * (-1 / 3628800 + z * (1 / 479001600
    + z * (-1 / 87178291200 + z * (1 / 20922789888000 + z * (-1 / 6402373705728000 + z * (1 / 2432902008176640000))))))))))
}
/** x = k π/2 + r with |r| ≤ π/4 (Cody and Waite), and k mod 4. */
function reduce(x: number): [number, number] {
  const k = Math.round(x / HALF_PI)
  return [(x - k * HALF_PI_HI) - k * HALF_PI_LO, ((k % 4) + 4) % 4]
}
/** sin x, the same on every engine. Accurate for |x| up to about 1e5 (the arguments of geometry). */
export function sin(x: number) {
  const [r, q] = reduce(x)
  return q === 0 ? sinSmall(r) : q === 1 ? cosSmall(r) : q === 2 ? -sinSmall(r) : -cosSmall(r)
}
/** cos x, the same on every engine. */
export function cos(x: number) {
  const [r, q] = reduce(x)
  return q === 0 ? cosSmall(r) : q === 1 ? -sinSmall(r) : q === 2 ? -cosSmall(r) : sinSmall(r)
}
/** tan x, the same on every engine. */
export function tan(x: number) {
  const [r, q] = reduce(x)
  return q % 2 === 0 ? sinSmall(r) / cosSmall(r) : -cosSmall(r) / sinSmall(r)
}
/** atan t for 0 ≤ t ≤ 1: π/4 + atan((t − 1)/(t + 1)) above tan π/8, then the half-angle step to |v| ≤ 0.2, then the series. */
function atanUnit(t: number) {
  let base = 0
  if (t > TAN_EIGHTH_PI) {base = QUARTER_PI; t = (t - 1) / (t + 1)}
  const v = t / (1 + Math.sqrt(1 + t * t)), z = v * v
  // atan v = v − v³/3 + v⁵/5 − …, to v²⁷ (below 1e-20 for |v| ≤ 0.2).
  let s = 1 / 27
  for (let n = 25; n >= 1; n -= 2) s = 1 / n - z * s
  return base + 2 * v * s
}
/** atan2(y, x), the same on every engine (signed zeros as Math.atan2 for the finite cases). */
export function atan2(y: number, x: number) {
  if (y !== y || x !== x) return NaN
  const ay = Math.abs(y), ax = Math.abs(x)
  if (ay === 0) return x > 0 || (x === 0 && 1 / x > 0) ? y : (1 / y > 0 ? PI : -PI)
  let a = ay <= ax ? atanUnit(ay / ax) : HALF_PI - atanUnit(ax / ay)
  if (x < 0) a = PI - a
  return y < 0 ? -a : a
}
/** acos x for −1 ≤ x ≤ 1 (clamped), the same on every engine. */
export function acos(x: number) {
  const c = Math.max(-1, Math.min(1, x))
  return atan2(Math.sqrt((1 - c) * (1 + c)), c)
}
/** √(x² + y²) by Math.sqrt (Math.hypot is implementation-approximated; this may overflow past 1e154). */
export function hypot2(x: number, y: number) {
  return Math.sqrt(x * x + y * y)
}
