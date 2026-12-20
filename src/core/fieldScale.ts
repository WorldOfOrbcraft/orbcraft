// Logarithmic display scale for weak fields that span many decades (docs/render-0290.md §3).
//
// A physical ground-motion field falls from about 1 m/s near the source to 10⁻³ m/s at 40° for Mw 8.5 (surface-wave
// geometric spreading and attenuation; docs/sim-realism-0280.md), so a linear ramp over 0–1 m/s leaves the far field
// invisible. Display value v = log₁₀(x / floor) / decades, clamped to [0, 1]: every decade above the floor gets the
// same share of the ramp, the floor and anything below it map to 0 and floor·10^decades to 1. The default for `shake`
// (10⁻⁵ to 1 m/s) is the mapping docs/sim-realism-0280.md asks for. A display mapping only: the field is unchanged.

export interface LogFieldScale {
  /** Value shown as 0 (and every value below it), > 0, in the field's unit. */
  readonly floor: number
  /** Decades from the floor to the value shown as 1, > 0. */
  readonly decades: number
}

/** Ground speed, m/s: 10⁻⁵ to 1 m/s. */
export const SHAKE_LOG_SCALE: LogFieldScale = /* @__PURE__ */ Object.freeze({floor: 1e-5, decades: 5})

export function checkLogFieldScale({floor, decades}: LogFieldScale) {
  if (!(floor > 0 && Number.isFinite(floor) && decades > 0 && Number.isFinite(decades)))
    throw new RangeError('A logarithmic field scale needs a finite floor > 0 and decades > 0')
}

/** Display value 0..1 of a field value (NaN and values at or below the floor give 0). */
export function logFieldScale(value: number, scale: LogFieldScale = SHAKE_LOG_SCALE) {
  if (!(value > scale.floor)) return 0
  return Math.min(1, Math.log10(value / scale.floor) / scale.decades)
}

/** Field value at a display value 0..1 (the inverse, for legends and probes). */
export function logFieldValue(display: number, scale: LogFieldScale = SHAKE_LOG_SCALE) {
  return scale.floor * 10 ** (Math.min(1, Math.max(0, display)) * scale.decades)
}

/** One tick per whole decade from the floor up, as [field value, display value] pairs for a legend. */
export function logFieldTicks(scale: LogFieldScale = SHAKE_LOG_SCALE): [number, number][] {
  checkLogFieldScale(scale)
  const ticks: [number, number][] = []
  const first = Math.ceil(Math.log10(scale.floor) - 1e-9), last = Math.floor(Math.log10(scale.floor) + scale.decades + 1e-9)
  for (let k = first; k <= last; k++) ticks.push([10 ** k, logFieldScale(10 ** k, scale)])
  return ticks
}

/** GLSL `ocLogField(value, vec2(floor, decades))`, the same mapping. */
export const logFieldGLSL = `
float ocLogField(float value, vec2 scale) {
  return value > scale.x ? min(1., log2(value / scale.x) * .30102999566 / scale.y) : 0.;
}
`
