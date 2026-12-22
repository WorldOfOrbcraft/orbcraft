/** Strictly convex open XY rings only. Undefined delegates ambiguous input to a general tessellator. */
export function convexTriangles(xy: readonly number[], holes?: readonly number[]): number[] | undefined {
  const n = xy.length / 2
  if (holes?.length || n < 3 || !Number.isInteger(n)) return
  let x = xy[xy.length - 2], y = xy[xy.length - 1]
  let dx = x - xy[xy.length - 4], dy = y - xy[xy.length - 3]
  let winding = 0, rising = 0
  for (let i = 0; i < xy.length; i += 2) {
    const u = xy[i] - x, v = xy[i + 1] - y
    const a = dx * v, b = dy * u, turn = a - b
    if (!(Math.abs(turn) > 16 * Number.EPSILON * (Math.abs(a) + Math.abs(b)))) return
    if (!i) winding = Math.sign(turn)
    else if (turn * winding <= 0) return
    // A self-crossing star can have consistent turns but winds more than once.
    if (dy <= 0 && v > 0 && ++rising > 1) return
    dx = u; dy = v; x = xy[i]; y = xy[i + 1]
  }
  if (rising !== 1) return
  const result = new Array<number>(3 * (n - 2))
  // Match earcut's fan and tie order so the largest-triangle anchor stays stable.
  const pivot = winding > 0 ? n - 2 : 1
  let last = pivot + winding, next = winding > 0 ? 0 : n - 1
  for (let i = 0; i < result.length; i += 3) {
    result[i] = pivot; result[i + 1] = last; result[i + 2] = next
    last = next; next += winding
  }
  return result
}
