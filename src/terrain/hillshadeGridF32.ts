import {cos} from '../native/libm'

// Rust's f64::max and f64::min: a NaN argument gives the other one.
const maxOf = (a: number, b: number) => a !== a ? b : b !== b ? a : a > b ? a : b
const minOf = (a: number, b: number) => a !== a ? b : b !== b ? a : a < b ? a : b

/**
 * `hillshade_grid` of native/compute/hillshade.rs operation for operation (0.45): the values read as float32 (the
 * kernel's grid buffer), the latitude's cosine from libm (`cos` of ../native/libm, not Math.cos), Rust's NaN-blind
 * max and min, every shade stored as float32. `light` is `packHillshade` (east, north, up, min, max, gradient).
 */
export function hillshadeGridF32(source: ArrayLike<number>, w: number, h: number, bounds: ArrayLike<number>, noData: number, radius: number,
  exaggeration: number, cell: boolean, wrap: boolean, minCos: number, light: {readonly [index: number]: number}): Float32Array {
  const v = new Float32Array(w * h), out = new Float32Array(w * h)
  v.set(source)
  const west = +bounds[0], south = +bounds[1], east = +bounds[2], north = +bounds[3]
  const le = light[0], ln = light[1], lu = light[2], lmin = light[3], lmax = light[4], gradient = light[5] !== 0
  const valid = (x: number) => Number.isFinite(x) && x !== noData
  const shade = (se: number, sn: number) => minOf(maxOf((lu - le * se - ln * sn) / Math.sqrt(1 + se * se + sn * sn), lmin), lmax)
  const metres = radius * Math.PI / 180, columns = cell ? w : w - 1, rows = cell ? h : h - 1
  const dy = (north - south) * metres / rows, westOfFirst = cell ? w - 1 : w - 2, eastOfLast = cell ? 0 : 1
  for (let y = 0; y < h; y++) {
    const lat = cell ? north - (y + 0.5) / h * (north - south) : north - y / rows * (north - south)
    const dx = (east - west) * metres * maxOf(cos(lat * Math.PI / 180), minCos) / columns, row = y * w
    for (let x = 0; x < w; x++) {
      const i = row + x, height = v[i]
      if (!valid(height)) {out[i] = NaN; continue}
      const wx = x > 0 ? x - 1 : wrap ? westOfFirst : -1, ex = x + 1 < w ? x + 1 : wrap ? eastOfLast : -1
      const left = wx < 0 ? NaN : v[row + wx], right = ex < 0 ? NaN : v[row + ex]
      const hasLeft = wx >= 0 && valid(left), hasRight = ex >= 0 && valid(right)
      if (gradient) {
        const up = y > 0 ? v[i - w] : NaN, down = y + 1 < h ? v[i + w] : NaN
        const hasUp = y > 0 && valid(up), hasDown = y + 1 < h && valid(down)
        let se = hasLeft && hasRight ? (right - left) / (2 * dx) : hasLeft ? (height - left) / dx : hasRight ? (right - height) / dx : 0
        let sn = hasDown && hasUp ? (up - down) / (2 * dy) : hasDown ? (height - down) / dy : hasUp ? (up - height) / dy : 0
        if (exaggeration !== 1) {se *= exaggeration; sn *= exaggeration}
        out[i] = shade(se, sn)
      } else out[i] = hasLeft && hasRight ? shade((right - left) / (2 * dx) * exaggeration, 0) : 1
    }
  }
  return out
}
