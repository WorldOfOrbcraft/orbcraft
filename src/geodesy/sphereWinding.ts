type Position = GeoJSON.Position

// Orientation of rings of the longitude/latitude plane on the sphere: the one implementation (0.23.0) behind
// `ringWinding` and `rewindForD3` (`/geometry`), `windForSphere` (`/geodesy`), `woundForSphere` (`/overlays`),
// `fixWinding` (`/editor`) and `sphericalMapCollection` (the main entry). No d3, no imports.

const HALF_RAD = Math.PI / 360
interface Measure {
  /** Twice the planar area after unwrapping adjacent longitudes across the dateline. */
  area: number
  /** Longitude travelled: 0 for a ring that does not wind round the pole axis, ±360 for one that does once. */
  travel: number
  /** With the ring run east, the area south of it on the sphere, as 2 × 360 for the whole sphere (signed by the direction). */
  south: number
  /** Mean latitude over the longitudes travelled. */
  lat: number
}
/**
 * Rings closed or open (the closing edge of an open ring is counted; a closed ring's is empty). A step across ±180° is
 * taken the short way, but a step from -180° to 180° (or back) along a pole is taken as written: that is how
 * `splitAtAntimeridian` closes a cut cap, a figure of the plane (0.23.0, as `/overlays` read it before).
 */
function measure(ring: readonly Position[]): Measure {
  let x = ring[0][0], area = 0, south = 0, lat = 0, span = 0
  for (let i = 1, n = ring.length; i <= n; i++) {
    const p = ring[i - 1], q = ring[i === n ? 0 : i]
    let d = q[0] - p[0]
    if (d > 180 || d < -180) {
      if (!((d === 360 || d === -360) && (p[1] === 90 || p[1] === -90) && q[1] === p[1])) d += d > 0 ? -360 : 360
    }
    const y0 = p[1], y1 = q[1], a = d < 0 ? -d : d
    area += x * y1 - (x + d) * y0
    south += d * (1 + Math.sin((y0 + y1) * HALF_RAD))
    lat += a * (y0 + y1) / 2; span += a
    x += d
  }
  return {area, travel: x - ring[0][0], south, lat: span ? lat / span : ring[0][1]}
}
/**
 * The signed area of a ring on the sphere with great-circle edges, in steradians (0.27.0): positive when it runs
 * counter-clockwise seen from outside round the smaller side, folded into (-2π, 2π]. The exact one-pass sum of
 * Bevis and Cambareri, without d3: a ring is read the same way the globe draws it, not as the plane draws it.
 */
function sphericalArea(ring: readonly Position[]): number {
  let sum = 0
  const n = ring.length
  if (!n) return 0
  let p = ring[n - 1], t0 = Math.tan(p[1] * HALF_RAD)
  for (let i = 0; i < n; i++) {
    const q = ring[i]
    let d = q[0] - p[0]
    if (d > 180 || d < -180) d += d > 0 ? -360 : 360
    const t1 = Math.tan(q[1] * HALF_RAD)
    sum += 2 * Math.atan2(Math.tan(d * HALF_RAD) * (t0 + t1), 1 + t0 * t1)
    p = q
    t0 = t1
  }
  const area = -sum, turn = 4 * Math.PI
  return area - turn * Math.round(area / turn)
}
/** Planar (twice the area, square degrees) below which the great-circle edges can still turn a ring inside out. */
export const SLIVER = 400
/** 1 when the ring runs east once round the pole axis, -1 west, 0 otherwise; NaN for any other number of turns. */
function turnsOf(m: Measure): number {
  const turns = Math.round(m.travel / 360)
  return Math.abs(m.travel - 360 * turns) > 1e-8 || turns > 1 || turns < -1 ? NaN : turns
}
/**
 * The sign `ringWinding` gives (1 counter-clockwise, -1 clockwise in the plane; a ring once round the pole axis is
 * the boundary of the cap round the nearer pole), or 0 where it throws.
 */
export function windingOf(ring: readonly Position[], m = measure(ring)): number {
  const turns = turnsOf(m)
  // The nearer pole: the smaller cap. Running east, a ring turns counter-clockwise round a northern cap.
  if (turns !== turns) return 0
  if (turns) return turns * m.south <= 360 ? -turns : turns
  if (Math.abs(m.area) < 1e-12) return 0
  // 0.27.0: a thin ring far from the equator is not what its planar figure shows: its great-circle edges bulge past
  // the sliver, and the side the plane calls inside is the complement on the globe (a three-point ring at -80°
  // filled the whole sphere). Where the plane has little to say, the globe decides.
  return (Math.abs(m.area) < SLIVER && sphericalTurn(ring)) || (m.area > 0 ? 1 : -1)
}
/**
 * For a ring the plane hardly sees (twice the planar area below `SLIVER` square degrees): 1 when the globe draws it
 * counter-clockwise round its small side, -1 clockwise, 0 when it has no area there. `/overlays` winds its regions by
 * the plane and asks this where the plane has little to say.
 */
export function sphericalTurn(ring: readonly Position[]): number {
  const s = sphericalArea(ring)
  return s > 0 ? 1 : s < 0 ? -1 : 0
}

/**
 * How a ring once round the pole axis is read: `nearer` the cap round the nearer pole (the smaller cap, measured on
 * the sphere), `north` or `south` the cap round that pole whichever is nearer and whichever way the ring runs. Two such
 * rings in one polygon bound the band between them in every mode.
 */
export type PolarCap = 'nearer' | 'north' | 'south'
/**
 * Rings of one polygon wound for d3-geo on the sphere (exteriors clockwise, holes counterclockwise, as seen from
 * outside), the planar figure deciding what is inside; rings that cannot be told (no area) are left. `copy` copies
 * every ring, otherwise a ring wound right already is the same array, and so is the polygon when no ring changes.
 * Two rings that wind round the pole axis in one polygon bound the band between them (the upper runs east, the
 * lower west).
 */
export function windPolygonForD3(polygon: readonly Position[][], copy = false, polar: PolarCap = 'nearer'): Position[][] {
  const measures = polygon.map(ring => ring.length > 2 ? measure(ring) : null)
  const around: number[] = []
  measures.forEach((m, k) => {if (m && turnsOf(m)) around.push(k)})
  const band = polygon.length > 1 && around.length === 2
  const upper = band && measures[around[0]]!.lat < measures[around[1]]!.lat ? around[1] : around[0]
  let out: Position[][] | null = copy ? [] : null
  for (let k = 0; k < polygon.length; k++) {
    const ring = polygon[k], m = measures[k]
    let wrong = false
    if (m) {
      if (band && around.includes(k)) wrong = turnsOf(m) !== (k === upper ? 1 : -1)
      else {
        const turns = polar === 'nearer' ? 0 : turnsOf(m)
        // A cap round a named pole: running east a ring has the south on its right (east round the southern cap).
        const sign = turns === 1 || turns === -1 ? (polar === 'south' ? -turns : turns) : windingOf(ring, m)
        wrong = sign !== 0 && sign !== (k ? 1 : -1)
      }
    }
    if (wrong) (out ??= polygon.slice())[k] = copy ? ring.map(p => [...p]).reverse() : ring.slice().reverse()
    else if (copy) out![k] = ring.map(p => [...p])
  }
  return out ?? polygon as Position[][]
}
