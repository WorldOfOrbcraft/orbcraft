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

const LN2HI = 6.93147180369123816490e-01, LN2LO = 1.90821492927058770002e-10, INVLN2 = 1.44269504088896338700e+00
const P1 = 1.66666666666666019037e-01, P2 = -2.77777777770155933842e-03, P3 = 6.61375632143793436117e-05
const P4 = -1.65339022054652515390e-06, P5 = 4.13813679705723846039e-08
const P1023 = 2 ** 1023, M1022P53 = 2 ** -1022 * 2 ** 53
/** musl scalbn: x · 2ⁿ, the factor applied in at most three exact steps so a subnormal result is rounded once. */
function scalbn(x: number, n: number) {
  if (n > 1023) {
    x *= P1023; n -= 1023
    if (n > 1023) {x *= P1023; n -= 1023; if (n > 1023) n = 1023}
  } else if (n < -1022) {
    x *= M1022P53; n += 1022 - 53
    if (n < -1022) {x *= M1022P53; n += 1022 - 53; if (n < -1022) n = -1022}
  }
  // 2ⁿ for −1022 ≤ n ≤ 1023 is a normal double: build it from its exponent bits.
  u[1] = (0x3ff + n) << 20; u[0] = 0
  return x * f[0]
}
/** musl exp (FreeBSD e_exp.c, as the libm crate ports it; 0.42): the climate kernel's `f64::exp`. */
export function exp(x: number) {
  let hx = high(x)
  const sign = hx >>> 31
  hx &= 0x7fffffff
  if (hx >= 0x4086232b) {
    if (x !== x) return x
    if (x > 709.782712893383973096) return x * P1023
    if (x < -708.39641853226410622 && x < -745.13321910194110842) return 0
  }
  let hi: number, lo: number, k: number
  if (hx > 0x3fd62e42) {
    if (hx >= 0x3ff0a2b2) k = Math.trunc(INVLN2 * x + (sign ? -0.5 : 0.5))
    else k = 1 - sign - sign
    hi = x - k * LN2HI
    lo = k * LN2LO
    x = hi - lo
  } else if (hx > 0x3e300000) {
    k = 0; hi = x; lo = 0
  } else return 1 + x
  const xx = x * x, c = x - xx * (P1 + xx * (P2 + xx * (P3 + xx * (P4 + xx * P5))))
  const y = 1 + (x * c / (2 - c) - lo + hi)
  return k === 0 ? y : scalbn(y, k)
}

// cos as the libm crate computes it (0.45, for the hillshade port of src/terrain/hillshadeGrid.ts): k_cos, k_sin and
// rem_pio2 of FreeBSD's msun, rem_pio2_large with the 66-entry table of a 32-bit target (wasm32).
const C1 = 4.16666666666666019037e-02, C2 = -1.38888888888741095749e-03, C3 = 2.48015872894767294178e-05
const C4 = -2.75573143513906633035e-07, C5 = 2.08757232129817482790e-09, C6 = -1.13596475577881948265e-11
function kCos(x: number, y: number) {
  const z = x * x, w = z * z
  const r = z * (C1 + z * (C2 + z * C3)) + w * w * (C4 + z * (C5 + z * C6))
  const hz = 0.5 * z, v = 1 - hz
  return v + (((1 - v) - hz) + (z * r - x * y))
}
const S1 = -1.66666666666666324348e-01, S2 = 8.33333333332248946124e-03, S3 = -1.98412698298579493134e-04
const S4 = 2.75573137070700676789e-06, S5 = -2.50507602534068634195e-08, S6 = 1.58969099521155010221e-10
/** k_sin with iy = 1, the only form cos takes. */
function kSin(x: number, y: number) {
  const z = x * x, w = z * z
  const r = S2 + z * (S3 + z * S4) + z * w * (S5 + z * S6), v = z * x
  return x - ((z * (0.5 * y - v * r) - y) - v * S1)
}
const TO_INT = 1.5 / 2.2204460492503131e-16, INV_PIO2 = 6.36619772367581382433e-01
const PIO2_1 = 1.57079632673412561417e+00, PIO2_1T = 6.07710050650619224932e-11, PIO2_2 = 6.07710050630396597660e-11
const PIO2_2T = 2.02226624879595063154e-21, PIO2_3 = 2.02226624871116645580e-21, PIO2_3T = 8.47842766036889956997e-32
// rem_pio2 returns n and writes y0, y1 here.
let y0 = 0, y1 = 0
function medium(x: number, ix: number) {
  const fn = x * INV_PIO2 + TO_INT - TO_INT, n = fn | 0
  let r = x - fn * PIO2_1, w = fn * PIO2_1T
  y0 = r - w
  const ex = ix >>> 20
  if (ex - ((high(y0) >>> 20) & 0x7ff) > 16) {
    let t = r
    w = fn * PIO2_2; r = t - w; w = fn * PIO2_2T - ((t - r) - w); y0 = r - w
    if (ex - ((high(y0) >>> 20) & 0x7ff) > 49) {t = r; w = fn * PIO2_3; r = t - w; w = fn * PIO2_3T - ((t - r) - w); y0 = r - w}
  }
  y1 = (r - y0) - w
  return n
}
/** The near multiples of π/2 below 9π/4, one subtraction of k·pio2_1 and k·pio2_1t. */
function near(x: number, k: number) {
  const z = x - k * PIO2_1
  y0 = z - k * PIO2_1T; y1 = (z - y0) - k * PIO2_1T
  return k
}
function remPio2(x: number) {
  const hx = high(x), sign = hx >>> 31, ix = hx & 0x7fffffff
  if (ix <= 0x400f6a7a) {
    if ((ix & 0xfffff) === 0x921fb) return medium(x, ix)
    return near(x, ix <= 0x4002d97c ? sign ? -1 : 1 : sign ? -2 : 2)
  }
  if (ix <= 0x401c463b) {
    if (ix <= 0x4015fdbc) return ix === 0x4012d97c ? medium(x, ix) : near(x, sign ? -3 : 3)
    return ix === 0x401921fb ? medium(x, ix) : near(x, sign ? -4 : 4)
  }
  if (ix < 0x413921fb) return medium(x, ix)
  if (ix >= 0x7ff00000) {y0 = y1 = x - x; return 0}
  // z = scalbn(|x|, -ilogb(x) + 23), cut into three 24-bit pieces.
  f[0] = x; u[1] = (u[1] & 0x000fffff) | ((0x3ff + 23) << 20)
  let z = f[0]
  const tx = [0, 0, 0]
  for (let i = 0; i < 2; i++) {tx[i] = Math.trunc(z); z = (z - tx[i]) * 16777216}
  tx[2] = z
  let i = 2
  while (i !== 0 && tx[i] === 0) i--
  const n = remPio2Large(tx, i + 1, (ix >>> 20) - (0x3ff + 23))
  if (sign) {y0 = -y0; y1 = -y1; return -n}
  return n
}
const IPIO2 = [
  0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62, 0x95993C, 0x439041, 0xFE5163, 0xABDEBB, 0xC561B7,
  0x246E3A, 0x424DD2, 0xE00649, 0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129, 0xA73EE8, 0x8235F5, 0x2EBB44, 0x84E99C,
  0x7026B4, 0x5F7E41, 0x3991D6, 0x398353, 0x39F49C, 0x845F8B, 0xBDF928, 0x3B1FF8, 0x97FFDE, 0x05980F, 0xEF2F11,
  0x8B5A0A, 0x6D1F6D, 0x367ECF, 0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5, 0xF17B3D, 0x0739F7,
  0x8A5292, 0xEA6BFB, 0x5FB11F, 0x8D5D08, 0x560330, 0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3, 0x91615E,
  0xE61B08, 0x659985, 0x5F14A0, 0x68408D, 0xFFD880, 0x4D7327, 0x310606, 0x1556CA, 0x73A8C9, 0x60E27B, 0xC08C6B,
]
const PIO2 = [1.57079625129699707031e+00, 7.54978941586159635335e-08, 5.39030252995776476554e-15, 3.28200341580791294123e-22,
  1.27065575308067607349e-29, 1.22933308981111328932e-36, 2.73370053816464559624e-44, 2.16741683877804819444e-51]
const X1P24 = 16777216, X1P_24 = 1 / 16777216
/** rem_pio2_large with prec 1 (jk 4): writes y0, y1 and returns n & 7. */
function remPio2Large(x: number[], nx: number, e0: number) {
  const jk = 4, jp = jk, jx = nx - 1
  const f = new Float64Array(20), fq = new Float64Array(20), q = new Float64Array(20), iq = new Int32Array(20)
  let jv = Math.trunc((e0 - 3) / 24)
  if (jv < 0) jv = 0
  let q0 = e0 - 24 * (jv + 1)
  for (let i = 0, j = jv - jx; i <= jx + jk; i++, j++) f[i] = j < 0 ? 0 : IPIO2[j]
  for (let i = 0; i <= jk; i++) {let fw = 0; for (let j = 0; j <= jx; j++) fw += x[j] * f[jx + i - j]; q[i] = fw}
  let jz = jk, z: number, n: number, ih: number
  for (;;) {
    let i = 0
    z = q[jz]
    for (let j = jz; j >= 1; j--) {const fw = Math.trunc(X1P_24 * z); iq[i] = Math.trunc(z - X1P24 * fw); z = q[j - 1] + fw; i++}
    z = scalbn(z, q0)
    z -= 8 * Math.floor(z * 0.125)
    n = Math.trunc(z)
    z -= n
    ih = 0
    if (q0 > 0) {
      i = iq[jz - 1] >> (24 - q0)
      n += i
      iq[jz - 1] -= i << (24 - q0)
      ih = iq[jz - 1] >> (23 - q0)
    } else if (q0 === 0) ih = iq[jz - 1] >> 23
    else if (z >= 0.5) ih = 2
    if (ih > 0) {
      n += 1
      let carry = 0
      for (let k = 0; k < jz; k++) {
        const j = iq[k]
        if (carry === 0) {if (j !== 0) {carry = 1; iq[k] = 0x1000000 - j}}
        else iq[k] = 0xffffff - j
      }
      if (q0 === 1) iq[jz - 1] &= 0x7fffff
      else if (q0 === 2) iq[jz - 1] &= 0x3fffff
      if (ih === 2) {z = 1 - z; if (carry !== 0) z -= scalbn(1, q0)}
    }
    if (z === 0) {
      let j = 0
      for (let k = jz - 1; k >= jk; k--) j |= iq[k]
      if (j === 0) {
        let k = 1
        while (iq[jk - k] === 0) k++
        for (let m = jz + 1; m <= jz + k; m++) {
          f[jx + m] = IPIO2[jv + m]
          let fw = 0
          for (let j2 = 0; j2 <= jx; j2++) fw += x[j2] * f[jx + m - j2]
          q[m] = fw
        }
        jz += k
        continue
      }
    }
    break
  }
  if (z === 0) {
    jz -= 1; q0 -= 24
    while (iq[jz] === 0) {jz -= 1; q0 -= 24}
  } else {
    z = scalbn(z, -q0)
    if (z >= X1P24) {
      const fw = Math.trunc(X1P_24 * z)
      iq[jz] = Math.trunc(z - X1P24 * fw); jz += 1; q0 += 24; iq[jz] = fw
    } else iq[jz] = Math.trunc(z)
  }
  let fw = scalbn(1, q0)
  for (let i = jz; i >= 0; i--) {q[i] = fw * iq[i]; fw *= X1P_24}
  for (let i = jz; i >= 0; i--) {
    fw = 0
    for (let k = 0; k <= jp && k <= jz - i; k++) fw += PIO2[k] * q[i + k]
    fq[jz - i] = fw
  }
  fw = 0
  for (let i = jz; i >= 0; i--) fw += fq[i]
  y0 = ih === 0 ? fw : -fw
  fw = fq[0] - fw
  for (let i = 1; i <= jz; i++) fw += fq[i]
  y1 = ih === 0 ? fw : -fw
  return n & 7
}
/** libm cos (0.45): the kernels' `f64::cos`, bit for bit on every engine (Math.cos is implementation-approximated). */
export function cos(x: number) {
  const ix = high(x) & 0x7fffffff
  if (ix <= 0x3fe921fb) return ix < 0x3e46a09e ? 1 : kCos(x, 0)
  if (ix >= 0x7ff00000) return x - x
  switch (remPio2(x) & 3) {
    case 0: return kCos(y0, y1)
    case 1: return -kSin(y0, y1)
    case 2: return -kCos(y0, y1)
    default: return kSin(y0, y1)
  }
}
