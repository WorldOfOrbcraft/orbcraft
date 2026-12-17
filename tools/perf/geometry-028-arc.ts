// Exact angular distance of a point from a great-circle arc (the shorter one, as d3 draws an edge), in degrees.
// Independent of src/geometry/simplify: the perf script and the tests of docs/geometry-028.md judge the library with it.
const RAD = Math.PI / 180
type V = [number, number, number]
const unit = (p: readonly number[]): V => {
  const lon = p[0] * RAD, lat = p[1] * RAD, c = Math.cos(lat)
  return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)]
}
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const angle = (a: V, b: V) => Math.atan2(Math.hypot(...cross(a, b)), dot(a, b)) / RAD

export function arcDistance(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const P = unit(p), A = unit(a), B = unit(b), n = cross(A, B), length = Math.hypot(...n)
  const ends = Math.min(angle(P, A), angle(P, B))
  if (length < 1e-12) return ends
  const N: V = [n[0] / length, n[1] / length, n[2] / length]
  // The foot of P on the great circle, and whether it lies on the shorter arc A..B.
  const s = dot(P, N), F: V = [P[0] - s * N[0], P[1] - s * N[1], P[2] - s * N[2]], f = Math.hypot(...F)
  if (f < 1e-12) return ends
  const Fu: V = [F[0] / f, F[1] / f, F[2] / f]
  const on = Math.abs(angle(A, Fu) + angle(Fu, B) - angle(A, B)) < 1e-9
  return on ? Math.abs(Math.asin(Math.max(-1, Math.min(1, s)))) / RAD : ends
}

/**
 * The largest distance, in degrees of arc, of a dropped point of `source` from the edge of the simplified line that
 * replaces it, the line being `source` filtered by `mask` and drawn as d3 draws it (great-circle arcs).
 */
export function worstDeviation(source: readonly (readonly number[])[], mask: ArrayLike<number>): number {
  let worst = 0, a = 0
  for (let k = 1; k < source.length; k++) {
    if (!mask[k] && k < source.length - 1) continue
    for (let i = a + 1; i < k; i++) worst = Math.max(worst, arcDistance(source[i], source[a], source[k]))
    a = k
  }
  return worst
}
