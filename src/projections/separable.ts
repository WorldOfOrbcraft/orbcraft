// Pseudocylindrical raw projections whose x is λ times a function of φ and whose y is a function of φ alone (0.49):
// each is written as two functions of the latitude (`at` for the forward map, `row` for the inverse), so that the raw
// projection, its inverse and its arithmetic row by row (`RawRows`) are one arithmetic, bit for bit, and the row-wise
// inverses (`./row-inverse`, the lobes of `/terrain`) take a row's Newton solve once.
//
// The families below follow PROJ's spherical forms (src/projections/{sts,putp2,putp3,putp4p,putp5,putp6,urmfps,
// hatano,wag2,wag3,wink1}.cpp) and J. P. Snyder, "Flattening the Earth" (1993) and "Map Projections — A Working
// Manual" (USGS PP 1395, 1987). An equal-area family is equal-area by its algebra (`tests/unit/proj-0490.spec.ts`
// checks the Jacobian against cos φ at 10⁻⁹), whatever its constants.
import type {RawRows} from '../core/projection'
import type {RowedRaw} from './raws'

const HALF_PI = 1.5707963267948966
const asin = (x: number) => x >= 1 ? HALF_PI : x <= -1 ? -HALF_PI : Math.asin(x)

/** Per latitude: the x per radian of longitude `g`, and `y`. */
export interface Parallel {g: number; y: number}
/** Per raw y: the latitude `phi`, and the x per radian of longitude `g`, so that λ = x / g. */
export interface Row {phi: number; g: number}

/**
 * A raw projection x = λ g(φ), y = f(φ) from its two latitude functions, with its inverse and its rows. `at` writes
 * g and y for φ; `row` writes φ and g for y. The raw projection is d3's units, y up.
 */
export function separableRaw(at: (phi: number, out: Parallel) => void, row: (y: number, out: Row) => void): RowedRaw {
  const p: Parallel = {g: 0, y: 0}, r: Row = {phi: 0, g: 0}
  const raw = ((lambda: number, phi: number) => { at(phi, p); return [lambda * p.g, p.y] }) as RowedRaw
  raw.invert = (x: number, y: number) => { row(y, r); return [x / r.g, r.phi] }
  raw.rows = () => {
    const fp: Parallel = {g: 0, y: 0}, ir: Row = {phi: 0, g: 0}
    let inverse = 1, forward = 1
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) { row(y, ir); rows.phi = ir.phi; inverse = ir.g },
      lambda: x => x / inverse,
      at(phi) { at(phi, fp); rows.y = fp.y; forward = fp.g },
      x: lambda => lambda * forward,
    }
    return rows
  }
  return raw
}

/**
 * Snyder's sine series (PROJ sts.cpp, sine mode): x = (q / p) λ cos φ / cos(φ / q), y = p sin(φ / q). Equal-area for
 * every p and q (the product of the partial derivatives is cos φ). PROJ: Kavrayskiy V (1.50488, 1.35439), quartic
 * authalic (2, 2), McBryde–Thomas sine No. 1 (1.48875, 1.36509).
 */
export function sineSeriesRaw(p: number, q: number): RowedRaw {
  const cx = q / p, cy = p, cp = 1 / q
  return separableRaw((phi, out) => {
    const t = cp * phi
    out.g = cx * Math.cos(phi) / Math.cos(t); out.y = cy * Math.sin(t)
  }, (y, out) => {
    const t = asin(y / cy), phi = t / cp
    out.phi = phi; out.g = cx * Math.cos(phi) / Math.cos(t)
  })
}

/**
 * Urmaev's flat-polar sinusoidal (PROJ urmfps.cpp): sin θ = n sin φ, x = 0.8773826753 λ cos θ, y = (1.139753528477 /
 * n) θ. Equal-area. Wagner I (Kavrayskiy VI) is n = √3 / 2.
 */
export function urmaevRaw(n: number): RowedRaw {
  const cx = 0.8773826753, cy = 1.139753528477 / n
  return separableRaw((phi, out) => {
    const t = asin(n * Math.sin(phi))
    out.g = cx * Math.cos(t); out.y = cy * t
  }, (y, out) => {
    const t = y / cy
    out.phi = asin(Math.sin(t) / n); out.g = cx * Math.cos(t)
  })
}

/** Putniņš P3 and P3′ (PROJ putp3.cpp): x = C λ (1 − a φ²), y = C φ, C = √(2/π); a = 4/π² (P3) or 2/π² (P3′). */
export function putnins3Raw(a: number): RowedRaw {
  const c = 0.79788456
  return separableRaw((phi, out) => { out.g = c * (1 - a * phi * phi); out.y = c * phi },
    (y, out) => { const phi = y / c; out.phi = phi; out.g = c * (1 - a * phi * phi) })
}

/** Putniņš P5 and P5′ (PROJ putp5.cpp): x = C λ (a − b √(1 + D φ²)), y = C φ; P5 a = 2, b = 1; P5′ a = 1.5, b = 0.5. */
export function putnins5Raw(a: number, b: number): RowedRaw {
  const c = 1.01346, d = 1.2158542
  return separableRaw((phi, out) => { out.g = c * (a - b * Math.sqrt(1 + d * phi * phi)); out.y = c * phi },
    (y, out) => { const phi = y / c; out.phi = phi; out.g = c * (a - b * Math.sqrt(1 + d * phi * phi)) })
}

/**
 * Putniņš P4′ and Werenskiold I (PROJ putp4p.cpp): sin θ = (5√2 / 8) sin φ, x = cx λ cos θ / cos(θ / 3), y = cy
 * sin(θ / 3). Equal-area. P4′ cx = 0.874038744, cy = 3.883251825; Werenskiold I cx = 1, cy = 4.442882938.
 */
export function putnins4Raw(cx: number, cy: number): RowedRaw {
  return separableRaw((phi, out) => {
    const t = asin(0.883883476 * Math.sin(phi)), third = t * 0.333333333333333
    out.g = cx * Math.cos(t) / Math.cos(third); out.y = cy * Math.sin(third)
  }, (y, out) => {
    const third = asin(y / cy), t = third * 3
    out.phi = asin(1.13137085 * Math.sin(t)); out.g = cx * Math.cos(t) / Math.cos(third)
  })
}

/**
 * Putniņš P2 (PROJ putp2.cpp): θ + sin θ (cos θ − 1) = C_p sin φ by Newton's method, x = 1.8949 λ (cos θ − 1/2), y =
 * 1.71848 sin θ. Equal-area.
 */
export function putnins2Raw(): RowedRaw {
  const cx = 1.8949, cy = 1.71848, cp = 0.6141848493043784, third = 1.0471975511965976
  return separableRaw((phi, out) => {
    const p = cp * Math.sin(phi)
    let s = phi * phi, t = phi * (0.615709 + s * (0.00909953 + s * 0.0046292)), i = 10, v
    do {
      const c = Math.cos(t)
      s = Math.sin(t)
      t -= v = (t + s * (c - 1) - p) / (1 + c * (c - 1) - s * s)
    } while (Math.abs(v) > 1e-10 && --i > 0)
    if (!i) t = t < 0 ? -third : third
    out.g = cx * (Math.cos(t) - 0.5); out.y = cy * Math.sin(t)
  }, (y, out) => {
    const t = asin(y / cy), c = Math.cos(t)
    out.phi = asin((t + Math.sin(t) * (c - 1)) / cp); out.g = cx * (c - 0.5)
  })
}

/**
 * Putniņš P6 and P6′ (PROJ putp6.cpp): (a − r) θ − asinh θ = b sin φ with r = √(1 + θ²), by Newton's method; x = cx λ
 * (d − r), y = cy θ. asinh θ in place of PROJ's log(θ + r): the same function, odd to the bit and without the
 * cancellation of log(θ + r) south of the equator. Equal-area (a = 2d). P6: cx 1.01346, cy 0.9191, a 4, b 2.1471437182129378784, d 2; P6′: cx 0.44329,
 * cy 0.80404, a 6, b 5.61125, d 3.
 */
export function putnins6Raw(cx: number, cy: number, a: number, b: number, d: number): RowedRaw {
  const pole = Math.sqrt(3)
  // Only P6 has F'(pole) = 0. For u = pole - |t|, expand
  // (F(pole) - F(pole-u)) / u² instead of subtracting nearly equal values.
  // F(t) = (4 - sqrt(1+t²))t - asinh(t). The omitted term is O(u³).
  const polarFactor = (u: number) => pole / 2 - u * (1 / 24 + u * pole / 128)
  return separableRaw((phi, out) => {
    if (a === 4 && Math.abs(phi) > HALF_PI - 1e-4) {
      const delta = Math.max(0, HALF_PI - Math.abs(phi))
      const chord = Math.sqrt(2 * b) * Math.sin(delta / 2)
      let u = chord / Math.sqrt(pole / 2)
      for (let j = 0; j < 2; j++) u = chord / Math.sqrt(polarFactor(u))
      const t = pole - u
      out.g = cx * (2 - Math.sqrt(1 + t * t))
      if (!delta) out.g = 0
      out.y = cy * (phi < 0 ? -t : t)
      return
    }
    const p = b * Math.sin(phi)
    let t = phi * 1.10265779, i = 10, v, r
    do {
      r = Math.sqrt(1 + t * t)
      t -= v = ((a - r) * t - Math.asinh(t) - p) / (a - 2 * r)
    } while (Math.abs(v) > 1e-10 && --i > 0)
    if (!i) t = p < 0 ? -pole : pole
    out.g = cx * (d - Math.sqrt(1 + t * t)); out.y = cy * t
  }, (y, out) => {
    const t = y / cy, r = Math.sqrt(1 + t * t)
    if (a === 4 && Math.abs(t) > pole - 1.2e-4 && Math.abs(t) <= pole) {
      const u = pole - Math.abs(t)
      const delta = 2 * asin(u * Math.sqrt(polarFactor(u) / (2 * b)))
      out.phi = y < 0 ? delta - HALF_PI : HALF_PI - delta
      out.g = cx * (d - r)
      return
    }
    out.phi = asin(((a - r) * t - Math.asinh(t)) / b); out.g = cx * (d - r)
  })
}

/**
 * Hatano's asymmetrical equal-area (PROJ hatano.cpp): Mollweide's θ with C = 2.67595 north and 2.43763 south, x = 0.85
 * λ cos θ, y = 1.75859 sin θ north and 1.93052 sin θ south. Equal-area in each hemisphere.
 */
export function hatanoRaw(): RowedRaw {
  const CN = 2.67595, CS = 2.43763, FYN = 1.75859, FYS = 1.93052, FX = 0.85
  return separableRaw((phi, out) => {
    const c = Math.sin(phi) * (phi < 0 ? CS : CN)
    let t = phi, i = 20, v
    do t -= v = (t + Math.sin(t) - c) / (1 + Math.cos(t))
    while (Math.abs(v) > 1e-7 && --i > 0)
    t *= 0.5
    out.g = FX * Math.cos(t); out.y = Math.sin(t) * (t < 0 ? FYS : FYN)
  }, (y, out) => {
    const t = asin(y / (y < 0 ? FYS : FYN)), t2 = 2 * t
    out.phi = asin((t2 + Math.sin(t2)) / (y < 0 ? CS : CN)); out.g = FX * Math.cos(t)
  })
}

/** Wagner II (PROJ wag2.cpp): sin θ = 0.88022 sin(0.8855 φ), x = 0.92483 λ cos θ, y = 1.38725 θ. */
export function wagner2Raw(): RowedRaw {
  const cx = 0.92483, cy = 1.38725, p1 = 0.88022, p2 = 0.8855
  return separableRaw((phi, out) => {
    const t = asin(p1 * Math.sin(p2 * phi))
    out.g = cx * Math.cos(t); out.y = cy * t
  }, (y, out) => {
    const t = y / cy
    out.phi = asin(Math.sin(t) / p1) / p2; out.g = cx * Math.cos(t)
  })
}

/** Wagner III (PROJ wag3.cpp) with true scale on the equator: x = λ cos(2φ / 3), y = φ. */
export function wagner3Raw(): RowedRaw {
  const k = 2 / 3
  return separableRaw((phi, out) => { out.g = Math.cos(k * phi); out.y = phi },
    (y, out) => { out.phi = y; out.g = Math.cos(k * y) })
}

/** Winkel I (PROJ wink1.cpp): x = λ (cos φ₁ + cos φ) / 2, y = φ; φ₁ = arccos(2/π) ≈ 50.46°, PROJ's default. */
export function winkel1Raw(cosStandard = 0.6366197723675814): RowedRaw {
  return separableRaw((phi, out) => { out.g = (cosStandard + Math.cos(phi)) / 2; out.y = phi },
    (y, out) => { out.phi = y; out.g = (cosStandard + Math.cos(y)) / 2 })
}
