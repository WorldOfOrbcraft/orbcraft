import {RAD} from '../../core/angles'
import {forCap, unitAt, type ForceGrid} from './grid'

/** Dimensionless cone height and heat from the initial eruption. The hot fraction
 * of subsequent deposits is averaged jointly with their thickness, not separately. */
type Raise = (index: number, relief: number, heat: number) => void
export type Supply = (place: (index: number, thickness: number, hotFraction: number) => void) => void

const hotAt = (u: number) => Math.exp(-((u / .3) ** 2))
const depositAt = (u: number) => Math.max(0, 1 - u / .9) ** 2
const coneAt = (u: number) => Math.pow(Math.max(0, 1 - u), 1.6)
  + .15 * Math.exp(-(((u - 1) / .3) ** 2)) - .3 * Math.exp(-((u / .1) ** 2))

/** A narrow vent can straddle four cells, or the date line, with no cell centre
 * inside its feed region. Integrate in longitude and latitude, weighting each subrow
 * by its exact band area. Equal angular spacing still resolves the polar caps. Cache only the sparse, time-independent deposit footprint.
 * Broad eruptions stay on the centre quadrature so a large cone never pins a
 * second planet-sized array for the duration of its eruption. */
export function ventFootprint(g: ForceGrid, lat: number, lon: number, r: number, raise: Raise): Supply {
  const dx = g.dLon * RAD, dy = g.dLatR
  const order = Math.ceil(12 * Math.max(dx, dy) / r)
  if (order <= 2) {
    forCap(g, lat, lon, r * 1.6, (i, d) => raise(i, coneAt(d / r), hotAt(d / r)))
    return place => forCap(g, lat, lon, r * .9, (i, d) => place(i, depositAt(d / r), hotAt(d / r)))
  }
  const [cx, cy, cz] = unitAt(lat, lon)
  const rows = Math.max(1, Math.ceil(12 * dy / r))
  const xs = new Float64Array(order), zs = new Float64Array(2 * rows), cs = new Float64Array(2 * rows)
  const cells: number[] = [], rise: number[] = [], hot: number[] = []
  const pad = (dx + dy) / 2
  let lastRow = -1, countX = 1, countY = rows, weight = 0
  forCap(g, lat, lon, 1.6 * r + pad, i => {
    const row = Math.floor(i / g.W), col = i % g.W
    if (row !== lastRow) {
      lastRow = row
      const top = g.faceSin[row], bottom = g.faceSin[row + 1]
      const maxCos = top >= 0 && bottom <= 0 ? 1 : Math.max(g.faceCos[row], g.faceCos[row + 1])
      countX = Math.max(1, Math.ceil(12 * dx * maxCos / r))
      countY = maxCos < .25 ? 2 * rows : rows
      weight = 0
      for (let j = 0; j < countY; j++) {
        const p = Math.PI / 2 - (row + (j + .5) / countY) * dy
        zs[j] = Math.sin(p) * cz
        cs[j] = Math.cos(p)
        // The area of a band of half-width w is proportional to
        // sin(p+w) - sin(p-w) = 2 sin(w) cos(p).
        weight += cs[j]
      }
    }
    for (let k = 0; k < countX; k++) {
      const l = (col + (k + .5) / countX) * dx - Math.PI
      xs[k] = cx * Math.cos(l) + cy * Math.sin(l)
    }
    let relief = 0, heat = 0, material = 0, energy = 0
    for (let j = 0; j < countY; j++) {
      for (let k = 0; k < countX; k++) {
        const dot = zs[j] + cs[j] * xs[k]
        const u = Math.acos(Math.max(-1, Math.min(1, dot))) / r
        if (u > 1.6) continue
        const h = hotAt(u), m = depositAt(u) * cs[j]
        relief += coneAt(u) * cs[j]
        heat += h * cs[j]
        material += m
        energy += m * h
      }
    }
    const samples = countX * weight
    if (heat > 0) raise(i, relief / samples, heat / samples)
    if (material > 0) {
      cells.push(i)
      rise.push(material / samples)
      hot.push(energy / material)
    }
  })
  // The arrays are immutable after construction. Preview checkpoints share them.
  return place => {
    for (let j = 0; j < cells.length; j++) place(cells[j], rise[j], hot[j])
  }
}
