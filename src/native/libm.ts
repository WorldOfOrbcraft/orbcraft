// atan2 and hypot as the Rust kernels compute them (0.41). Rust's std on wasm32-unknown-unknown takes these from the
// libm crate, a port of musl; this is the same port again, made of exactly rounded operations and Math.sqrt only, so a
// TypeScript port of a kernel that calls them gives the kernel's bits on every engine (Math.atan2 and Math.hypot are
// implementation-approximated and differ between V8 and JavaScriptCore). tests/unit/native-ports-0410.spec.ts compares
// them with the kernels through the grid port.

const f = new Float64Array(1), u = new Uint32Array(f.buffer)
const high = (x: number) => (f[0] = x, u[1])
const low = (x: number) => (f[0] = x, u[0])

const ATAN_HI = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00]
const ATAN_LO = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17]
const T0 = 3.33333333333329318027e-01, T1 = -1.99999999998764832476e-01, T2 = 1.42857142725034663711e-01
const T3 = -1.11111104054623557880e-01, T4 = 9.09088713343650656196e-02, T5 = -7.69187620504482999495e-02
const T6 = 6.66107313738753120669e-02, T7 = -5.83357013379057348645e-02, T8 = 4.97687799461593236017e-02
const T9 = -3.65315727442169155270e-02, T10 = 1.62858201153657823623e-02
const PI = 3.1415926535897931160E+00, PI_LO = 1.2246467991473531772E-16

/** musl atan. */
export function atan(x: number) {
  let ix = high(x)
  const sign = ix >>> 31
  ix &= 0x7fffffff
  let id: number
  if (ix >= 0x44100000) {
    if (x !== x) return x
    return sign ? -ATAN_HI[3] : ATAN_HI[3]
  }
  if (ix < 0x3fdc0000) {
    if (ix < 0x3e400000) return x
    id = -1
  } else {
    x = Math.abs(x)
    if (ix < 0x3ff30000) {
      if (ix < 0x3fe60000) {id = 0; x = (2 * x - 1) / (2 + x)}
      else {id = 1; x = (x - 1) / (x + 1)}
    } else if (ix < 0x40038000) {id = 2; x = (x - 1.5) / (1 + 1.5 * x)}
    else {id = 3; x = -1 / x}
  }
  const z = x * x, w = z * z
  const s1 = z * (T0 + w * (T2 + w * (T4 + w * (T6 + w * (T8 + w * T10)))))
  const s2 = w * (T1 + w * (T3 + w * (T5 + w * (T7 + w * T9))))
  if (id < 0) return x - x * (s1 + s2)
  const r = ATAN_HI[id] - (x * (s1 + s2) - ATAN_LO[id] - x)
  return sign ? -r : r
}

/** musl atan2. */
export function atan2(y: number, x: number) {
  if (x !== x || y !== y) return x + y
  let ix = high(x), iy = high(y)
  const lx = low(x), ly = low(y)
  if ((((ix - 0x3ff00000) | lx) >>> 0) === 0) return atan(y)
  const m = ((iy >>> 31) & 1) | ((ix >>> 30) & 2)
  ix &= 0x7fffffff
  iy &= 0x7fffffff
  if ((iy | ly) === 0) return m < 2 ? y : m === 2 ? PI : -PI
  if ((ix | lx) === 0) return m & 1 ? -PI / 2 : PI / 2
  if (ix === 0x7ff00000) {
    if (iy === 0x7ff00000) return [PI / 4, -PI / 4, 3 * PI / 4, -3 * PI / 4][m]
    return [0, -0, PI, -PI][m]
  }
  if (ix + (64 << 20) < iy || iy === 0x7ff00000) return m & 1 ? -PI / 2 : PI / 2
  const z = (m & 2) && iy + (64 << 20) < ix ? 0 : atan(Math.abs(y / x))
  return m === 0 ? z : m === 1 ? -z : m === 2 ? PI - (z - PI_LO) : (z - PI_LO) - PI
}

const SPLIT = 134217728 + 1, P700 = 2 ** 700, M700 = 2 ** -700
/** musl hypot: the squares split in high and low halves, so the sum under the root is exact to about a unit. */
export function hypot(x: number, y: number) {
  x = Math.abs(x); y = Math.abs(y)
  if (x !== x && y === Infinity || y !== y && x === Infinity) return Infinity
  if (x < y || y !== y) {const t = x; x = y; y = t}
  const ex = high(x) >>> 20, ey = high(y) >>> 20
  if (ey === 0x7ff) return y
  if (ex === 0x7ff || y === 0) return x
  if (ex - ey > 64) return x + y
  let z = 1
  if (ex > 0x3ff + 510) {z = P700; x *= M700; y *= M700}
  else if (ey < 0x3ff - 450) {z = M700; x *= P700; y *= P700}
  let c = x * SPLIT
  const xh = x - c + c, xl = x - xh, hx = x * x, lx = xh * xh - hx + 2 * xh * xl + xl * xl
  c = y * SPLIT
  const yh = y - c + c, yl = y - yh, hy = y * y, ly = yh * yh - hy + 2 * yh * yl + yl * yl
  return z * Math.sqrt(ly + lx + hy + hx)
}
