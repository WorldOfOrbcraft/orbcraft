import {exp} from './libm'

// native/compute/climate.rs ported to TypeScript (0.42), so `illustrativeClimate` no longer carries the kernel. Each
// row runs in the kernel's order with its arithmetic: `exp` is its libm's (musl, ./libm), `max` and `min` are
// `f64::max` and `f64::min` as wasm32 compiles them (the other operand where one is NaN, the argument when equal),
// and the means are rounded to f32 after every period as the kernel does. tests/unit/native-ports-0420 compares the
// output with the crate's on random fields. The crate stays the reference.

/** The kernel's inputs: parameters, per row (`wind`, `east` in metres, `mean`), per row and period (`zonal`, `rain`,
 * `[y * periods + p]`) and per node (`land` nonzero on land, `height`, `coast` in km). */
export interface ClimateInput {
  width: number
  height: number
  columns: number
  periods: number
  sea: number
  edge: number
  recharge: number
  rainout: number
  gain: number
  loss: number
  continental: number
  ocean: number
  landFactor: number
  lapse: number
  wind: ArrayLike<number>
  east: ArrayLike<number>
  zonal: ArrayLike<number>
  mean: ArrayLike<number>
  rain: ArrayLike<number>
  land: ArrayLike<number>
  elevation: ArrayLike<number>
  coast: ArrayLike<number>
}
type Out = {[index: number]: number; readonly length: number}

/** Writes temperature and precipitation (period-major, `[p * width * height + i]`) and their f32 means; nodes the
 * kernel does not visit are left as they are (zero in fresh arrays). */
export function climateKernel(input: ClimateInput, temperature: Out, precipitation: Out, meanTemperature: Out, annualPrecipitation: Out) {
  const {width: w, height: h, columns: c, periods, sea, edge, recharge, rainout, gain, loss, continental, ocean, landFactor, lapse,
    wind, east, zonal, mean, rain, land, elevation, coast} = input
  const n = w * h, wraps = c < w
  for (let y = 0; y < h; y++) {
    const row = y * w, dx = east[y] / 1000, west = wind[y] > 0
    let start = west ? 0 : c - 1, moisture = edge
    if (wraps) {
      moisture = 0
      for (let x = 0; x < c; x++) if (land[row + x] === 0) {start = x; moisture = 1; break}
    }
    let previous = elevation[row + start]
    const decay = exp(-dx / rainout), restore = 1 - exp(-dx / recharge), meanY = mean[y]
    for (let k = 0, steps = wraps ? 2 * c : c; k < steps; k++) {
      const i = row + (west ? (start + k) % c : (start + c - k % c) % c)
      const dry = land[i] !== 0
      let z = sea, humidity = 1
      if (dry) {
        const v = elevation[i]
        z = v > sea || sea !== sea ? v : sea
        const climb = z - previous, rise = (climb > 0 ? climb : 0) / 1000, wet = moisture * (1 + gain * rise)
        humidity = wet < 3 ? wet : 3
        moisture *= decay * exp(-loss * rise)
      } else moisture += (1 - moisture) * restore
      previous = z
      if (wraps && k < c) continue
      const factor = dry ? 1 - exp(-coast[i] / continental) : 0
      const season = ocean + (landFactor - ocean) * factor, lift = lapse * (z - sea)
      // The sums stay in locals: each step is rounded to f32 as the kernel's store and load would round it.
      let meanT = meanTemperature[i], annualR = annualPrecipitation[i]
      for (let p = 0, idx = y * periods, at = i; p < periods; p++, idx++, at += n) {
        const t = meanY + season * (zonal[idx] - meanY) - lift, r = rain[idx] * humidity
        temperature[at] = t
        precipitation[at] = r
        meanT = Math.fround(meanT + t / periods)
        annualR = Math.fround(annualR + r)
      }
      meanTemperature[i] = meanT
      annualPrecipitation[i] = annualR
    }
  }
}
