// Raw projections of d3-geo-projection 4.0, step for step, made by a call in the module that uses them. d3 makes its
// Mollweide (`mollweideRaw = mollweideBromleyRaw(...)`) once, in its own module: a value made by a call, which a
// bundle cannot copy into two maps loaded on demand (`copySharedChunks` of `/bundler`), so a second map that imported
// it would leave `/projections/mollweide` two requests. The maps of 0.18.0 that build on these take them from here.
//
// 0.33: each also carries `rows`, its arithmetic row by row (`RawRows`), beside the formula it repeats: the row-wise
// inverse of `/terrain` takes it for the interrupted maps built on these (`InterruptedLayout.rows`).
//
// Since 0.18.0 (docs/proj-0180.md).
import type {GeoRawProjection} from 'd3-geo'
import type {RawRows} from '../core/projection'

const PI = 3.141592653589793, HALF_PI = 1.5707963267948966, EPSILON = 1e-6
/** d3-geo-projection's sinuMollweidePhi and sinuMollweideY: where Goode's homolosine changes from the sinusoidal map to Mollweide's. */
const SINU_MOLLWEIDE_PHI = 0.7109889596207567, SINU_MOLLWEIDE_Y = 0.0528035274542

/** A raw projection with its inverse and its row-by-row arithmetic. */
export type RowedRaw = GeoRawProjection & {rows: () => RawRows}

/** d3-geo-projection's sinusoidal raw projection (sinusoidal.js), with its inverse. */
export function sinusoidalRaw(): RowedRaw {
  const raw = ((lambda: number, phi: number) => [lambda * Math.cos(phi), phi]) as RowedRaw
  raw.invert = (x: number, y: number) => [x / Math.cos(y), y]
  raw.rows = () => {
    let inverse = 1, forward = 1
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) { rows.phi = y; inverse = Math.cos(y) },
      lambda: x => x / inverse,
      at(phi) { rows.y = phi; forward = Math.cos(phi) },
      x: lambda => lambda * forward,
    }
    return rows
  }
  return raw
}

/** d3-geo-projection's mollweideBromleyTheta(cp, φ): θ of the forward map, by Newton's method. */
function bromleyTheta(cp: number, phi: number) {
  const p = cp * Math.sin(phi)
  let i = 30, delta
  do phi -= delta = (phi + Math.sin(phi) - p) / (1 + Math.cos(phi))
  while (Math.abs(delta) > EPSILON && --i > 0)
  return phi / 2
}

/** d3-geo-projection's Mollweide raw projection (mollweide.js, `mollweideBromleyRaw(√2 / (π/2), √2, π)`), with its inverse. */
export function mollweideRaw(): RowedRaw {
  const cx = Math.SQRT2 / HALF_PI, cy = Math.SQRT2, cp = PI
  const raw = ((lambda: number, phi: number) => {
    phi = bromleyTheta(cp, phi)
    return [cx * lambda * Math.cos(phi), cy * Math.sin(phi)]
  }) as RowedRaw
  raw.invert = (x: number, y: number) => {
    const theta = Math.asin(y / cy)
    return [x / (cx * Math.cos(theta)), Math.asin((2 * theta + Math.sin(2 * theta)) / cp)]
  }
  raw.rows = () => {
    let inverse = 1, forward = 1
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) {
        const theta = Math.asin(y / cy)
        inverse = cx * Math.cos(theta); rows.phi = Math.asin((2 * theta + Math.sin(2 * theta)) / cp)
      },
      lambda: x => x / inverse,
      at(phi) { const theta = bromleyTheta(cp, phi); forward = Math.cos(theta); rows.y = cy * Math.sin(theta) },
      x: lambda => cx * lambda * forward,
    }
    return rows
  }
  return raw
}

/** d3-geo-projection's Goode homolosine raw projection (homolosine.js), with its inverse. */
export function homolosineRaw(): RowedRaw {
  const mollweide = mollweideRaw(), sinusoidal = sinusoidalRaw()
  const raw = ((lambda: number, phi: number) => {
    if (Math.abs(phi) > SINU_MOLLWEIDE_PHI) {
      const p = mollweide(lambda, phi)
      p[1] -= phi > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y
      return p
    }
    return sinusoidal(lambda, phi)
  }) as RowedRaw
  raw.invert = (x: number, y: number) => Math.abs(y) > SINU_MOLLWEIDE_PHI
    ? mollweide.invert!(x, y + (y > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y))
    : sinusoidal.invert!(x, y)
  raw.rows = () => {
    const m = mollweide.rows(), s = sinusoidal.rows()
    let inverse = s, forward = s
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) {
        if (Math.abs(y) > SINU_MOLLWEIDE_PHI) { m.row(y + (y > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y)); inverse = m } else { s.row(y); inverse = s }
        rows.phi = inverse.phi
      },
      lambda: x => inverse.lambda(x),
      at(phi) {
        if (Math.abs(phi) > SINU_MOLLWEIDE_PHI) { m.at(phi); forward = m; rows.y = m.y - (phi > 0 ? SINU_MOLLWEIDE_Y : -SINU_MOLLWEIDE_Y) } else { s.at(phi); forward = s; rows.y = s.y }
      },
      x: lambda => forward.x(lambda),
    }
    return rows
  }
  return raw
}

/** d3-geo-projection's Boggs eumorphic raw projection (boggs.js, `boggsRaw`), with its inverse (0.33: from here, for `rows`). */
export function boggsRaw(): RowedRaw {
  const k = 2.00276, w = 1.11072, sqrt2 = Math.sqrt(2), quarterPi = PI / 4
  const raw = ((lambda: number, phi: number) => {
    const theta = bromleyTheta(PI, phi)
    return [k * lambda / (1 / Math.cos(phi) + w / Math.cos(theta)), (phi + sqrt2 * Math.sin(theta)) / k]
  }) as RowedRaw
  // The inverse's latitude and θ of raw y, by Newton's method.
  const solve = (y: number, out: {phi: number, theta: number}) => {
    const ky = k * y
    let theta = y < 0 ? -quarterPi : quarterPi, i = 25, delta, phi
    do {
      phi = ky - sqrt2 * Math.sin(theta)
      theta -= delta = (Math.sin(2 * theta) + 2 * theta - PI * Math.sin(phi)) / (2 * Math.cos(2 * theta) + 2 + PI * Math.cos(phi) * sqrt2 * Math.cos(theta))
    } while (Math.abs(delta) > EPSILON && --i > 0)
    out.phi = ky - sqrt2 * Math.sin(theta); out.theta = theta
  }
  const solved = {phi: 0, theta: 0}
  raw.invert = (x: number, y: number) => {
    solve(y, solved)
    const phi = solved.phi, theta = solved.theta
    return [x * (1 / Math.cos(phi) + w / Math.cos(theta)) / k, phi]
  }
  raw.rows = () => {
    let inverse = 1, forward = 1
    const row = {phi: 0, theta: 0}
    const rows: RawRows = {
      phi: 0, y: 0,
      row(y) { solve(y, row); rows.phi = row.phi; inverse = 1 / Math.cos(row.phi) + w / Math.cos(row.theta) },
      lambda: x => x * inverse / k,
      at(phi) { const theta = bromleyTheta(PI, phi); forward = 1 / Math.cos(phi) + w / Math.cos(theta); rows.y = (phi + sqrt2 * Math.sin(theta)) / k },
      x: lambda => k * lambda / forward,
    }
    return rows
  }
  return raw
}
