import {RAD} from '../core/angles'
import type {LonLat} from '../core/types'

// Geodesics on an ellipsoid of revolution after C. F. F. Karney, "Algorithms for geodesics", J. Geodesy 87 (2013)
// 43-55 (doi:10.1007/s00190-012-0578-z), following the structure of his GeographicLib (MIT licence) with series to
// sixth order in the third flattening: accurate to round-off (about 15 nm on Earth) for |f| up to 1/50. Only
// oblate and spherical bodies (0 <= f < 1) are taken; prolate ones throw rather than give untested answers.

const digits = 53, epsilon = Math.pow(0.5, digits - 1), degree = RAD
const tiny = Math.sqrt(Number.MIN_VALUE), tol0 = epsilon, tol1 = 200 * tol0, tol2 = Math.sqrt(tol0), tolb = tol0 * tol2
const xthresh = 1000 * tol2, maxit1 = 20, maxit2 = maxit1 + digits + 10
const nA1 = 6, nC1 = 6, nC1p = 6, nA2 = 6, nC2 = 6, nA3 = 6, nC3 = 6, nC4 = 6
const sq = (x:number) => x * x
const hypot = Math.hypot
const copysign = (x:number, y:number) => Math.abs(x) * (y < 0 || (y === 0 && 1 / y < 0) ? -1 : 1)
function polyval(n:number, p:ArrayLike<number>, s:number, x:number) {
  let y = n < 0 ? 0 : p[s++]
  while (--n >= 0) y = y * x + p[s++]
  return y
}
function sum(u:number, v:number) {
  const s = u + v
  let up = s - v, vpp = s - up
  up -= u; vpp -= v
  return {s, t: s ? 0 - (up + vpp) : s}
}
function angRound(x:number) {
  const z = 1 / 16
  let y = Math.abs(x)
  y = y < z ? z - (z - y) : y
  return copysign(y, x)
}
function remainder(x:number, y:number) {
  y = Math.abs(y)
  const z = x % y
  return z < -y / 2 ? z + y : z < y / 2 ? z : z - y
}
function angNormalize(x:number) {
  const y = remainder(x, 360)
  return Math.abs(y) === 180 ? copysign(180, x) : y
}
const latFix = (x:number) => Math.abs(x) > 90 ? NaN : x
function angDiff(x:number, y:number) {
  let r = sum(remainder(-x, 360), remainder(y, 360))
  r = sum(remainder(r.s, 360), r.t)
  let d = r.s
  const e = r.t
  if (d === 0 || Math.abs(d) === 180) d = copysign(d, e === 0 ? y - x : -e)
  return {d, e}
}
function sincosd(x:number) {
  let r = x % 360
  const q = Math.round(r / 90)
  r -= 90 * q
  r *= degree
  const s = Math.sin(r), c = Math.cos(r)
  let sinx:number, cosx:number
  switch (q & 3) {
    case 0: sinx = s; cosx = c; break
    case 1: sinx = c; cosx = -s; break
    case 2: sinx = -s; cosx = -c; break
    default: sinx = -c; cosx = s; break
  }
  cosx += 0
  if (sinx === 0) sinx = copysign(sinx, x)
  return {s: sinx, c: cosx}
}
function atan2d(y:number, x:number) {
  let q = 0
  if (Math.abs(y) > Math.abs(x)) {const t = x; x = y; y = t; q = 2}
  if (x < 0 || (x === 0 && 1 / x < 0)) {x = -x; ++q}
  let ang = Math.atan2(y, x) / degree
  switch (q) {
    case 1: ang = (y >= 0 ? 180 : -180) - ang; break
    case 2: ang = 90 - ang; break
    case 3: ang = -90 + ang; break
  }
  return ang
}
function sinCosSeries(sinp:boolean, sinx:number, cosx:number, c:ArrayLike<number>) {
  let k = c.length, n = k - (sinp ? 1 : 0)
  const ar = 2 * (cosx - sinx) * (cosx + sinx)
  let y0 = 0, y1 = 0
  if (n & 1) {--k; y0 = c[k]}
  n = Math.floor(n / 2)
  while (n--) {
    --k; y1 = ar * y0 - y1 + c[k]
    --k; y0 = ar * y1 - y0 + c[k]
  }
  return sinp ? 2 * sinx * cosx * y0 : cosx * (y0 - y1)
}
function astroid(x:number, y:number) {
  const p = sq(x), q = sq(y)
  let r = (p + q - 1) / 6
  if (!(q === 0 && r <= 0)) {
    const S = p * q / 4, r2 = sq(r), r3 = r * r2, disc = S * (S + 2 * r3)
    let u = r
    if (disc >= 0) {
      let T3 = S + r3
      T3 += T3 < 0 ? -Math.sqrt(disc) : Math.sqrt(disc)
      const T = Math.cbrt(T3)
      u += T + (T !== 0 ? r2 / T : 0)
    } else {
      const ang = Math.atan2(Math.sqrt(-disc), -(S + r3))
      u += 2 * r * Math.cos(ang / 3)
    }
    const v = Math.sqrt(sq(u) + q), uv = u < 0 ? q / (v - u) : u + v, w = (uv - q) / (2 * v)
    return uv / (Math.sqrt(uv + sq(w)) + w)
  }
  return 0
}
function A1m1f(eps:number) {
  const coeff = [1, 4, 64, 0, 256], p = Math.floor(nA1 / 2)
  const t = polyval(p, coeff, 0, sq(eps)) / coeff[p + 1]
  return (t + eps) / (1 - eps)
}
function series(coeff:number[], eps:number, c:number[], n:number) {
  const eps2 = sq(eps)
  let d = eps, o = 0
  for (let l = 1; l <= n; ++l) {
    const p = Math.floor((n - l) / 2)
    c[l] = d * polyval(p, coeff, o, eps2) / coeff[o + p + 1]
    o += p + 2
    d *= eps
  }
}
const C1coeff = [-1, 6, -16, 32, -9, 64, -128, 2048, 9, -16, 768, 3, -5, 512, -7, 1280, -7, 2048]
const C1pcoeff = [205, -432, 768, 1536, 4005, -4736, 3840, 12288, -225, 116, 384, -7173, 2695, 7680, 3467, 7680, 38081, 61440]
const C2coeff = [1, 2, 16, 32, 35, 64, 384, 2048, 15, 80, 768, 7, 35, 512, 63, 1280, 77, 2048]
function A2m1f(eps:number) {
  const coeff = [-11, -28, -192, 0, 256], p = Math.floor(nA2 / 2)
  const t = polyval(p, coeff, 0, sq(eps)) / coeff[p + 1]
  return (t - eps) / (1 + eps)
}
const A3coeff = [-3, 128, -2, -3, 64, -1, -3, -1, 16, 3, -1, -2, 8, 1, -1, 2, 1, 1]
const C3coeff = [3, 128, 2, 5, 128, -1, 3, 3, 64, -1, 0, 1, 8, -1, 1, 4, 5, 256, 1, 3, 128, -3, -2, 3, 64, 1, -3, 2, 32,
  7, 512, -10, 9, 384, 5, -9, 5, 192, 7, 512, -14, 7, 512, 21, 2560]
const C4coeff = [97, 15015, 1088, 156, 45045, -224, -4784, 1573, 45045, -10656, 14144, -4576, -858, 45045,
  64, 624, -4576, 6864, -3003, 15015, 100, 208, 572, 3432, -12012, 30030, 45045, 1, 9009, -2944, 468, 135135,
  5792, 1040, -1287, 135135, 5952, -11648, 9152, -2574, 135135, -64, -624, 4576, -6864, 3003, 135135,
  8, 10725, 1856, -936, 225225, -8448, 4992, -1144, 225225, -1440, 4160, -4576, 1716, 225225,
  -136, 63063, 1024, -208, 105105, 3584, -3328, 1144, 315315, -128, 135135, -2560, 832, 405405, 128, 99099]

const DISTANCE = 1, REDUCED = 2, SCALE = 4

/** An ellipsoid of revolution: equatorial radius a in metres and flattening f (0 for a sphere). */
export interface EllipsoidShape {readonly a:number; readonly f:number}
/** The answer of the inverse problem. Bearings are degrees clockwise from north in (-180, 180]. */
export interface GeodesicInverse {
  /** Length of the geodesic in metres. */
  distance:number
  /** Bearing of the geodesic at the first and at the second point. */
  initialBearing:number
  finalBearing:number
  /** Arc length on the auxiliary sphere, degrees. */
  arc:number
}
export interface GeodesicDirect {position:LonLat; finalBearing:number; arc:number}

/**
 * Geodesics on one ellipsoid. Construct once per body; inverse, direct and area are then pure. Longitudes may cross
 * the antimeridian freely; results are in [-180, 180].
 */
export class Ellipsoid implements EllipsoidShape {
  readonly a:number; readonly f:number
  readonly b:number
  /** Authalic radius squared: the surface area of the ellipsoid is 4π c2. */
  readonly c2:number
  private f1:number; private e2:number; private ep2:number; private n:number; private etol2:number
  private A3x:number[] = []; private C3x:number[] = []; private C4x:number[] = []
  constructor(a:number, f:number) {
    if (!(a > 0) || !Number.isFinite(a)) throw new RangeError('The equatorial radius must be a positive number of metres')
    if (!(f >= 0 && f < 1)) throw new RangeError('Only oblate ellipsoids and spheres (0 <= f < 1) are supported')
    this.a = a; this.f = f
    this.f1 = 1 - f; this.e2 = f * (2 - f); this.ep2 = this.e2 / sq(this.f1); this.n = f / (2 - f); this.b = a * this.f1
    const e = Math.sqrt(this.e2)
    this.c2 = (sq(a) + sq(this.b) * (this.e2 === 0 ? 1 : Math.atanh(e) / e)) / 2
    this.etol2 = 0.1 * tol2 / Math.sqrt(Math.max(0.001, Math.abs(f)) * Math.min(1, 1 - f / 2) / 2)
    let o = 0
    for (let j = nA3 - 1; j >= 0; --j) {
      const p = Math.min(nA3 - j - 1, j)
      this.A3x.push(polyval(p, A3coeff, o, this.n) / A3coeff[o + p + 1]); o += p + 2
    }
    o = 0
    for (let l = 1; l < nC3; ++l) for (let j = nC3 - 1; j >= l; --j) {
      const p = Math.min(nC3 - j - 1, j)
      this.C3x.push(polyval(p, C3coeff, o, this.n) / C3coeff[o + p + 1]); o += p + 2
    }
    o = 0
    for (let l = 0; l < nC4; ++l) for (let j = nC4 - 1; j >= l; --j) {
      const p = nC4 - j - 1
      this.C4x.push(polyval(p, C4coeff, o, this.n) / C4coeff[o + p + 1]); o += p + 2
    }
  }
  private A3f(eps:number) {return polyval(nA3 - 1, this.A3x, 0, eps)}
  private C3f(eps:number, c:number[]) {
    let mult = 1, o = 0
    for (let l = 1; l < nC3; ++l) {
      const m = nC3 - l - 1
      mult *= eps
      c[l] = mult * polyval(m, this.C3x, o, eps); o += m + 1
    }
  }
  private C4f(eps:number, c:number[]) {
    let mult = 1, o = 0
    for (let l = 0; l < nC4; ++l) {
      const m = nC4 - l - 1
      c[l] = mult * polyval(m, this.C4x, o, eps); o += m + 1
      mult *= eps
    }
  }
  private lengths(eps:number, sig12:number, ssig1:number, csig1:number, dn1:number, ssig2:number, csig2:number, dn2:number,
    cbet1:number, cbet2:number, outmask:number, C1a:number[], C2a:number[]) {
    let s12b = NaN, m12b = NaN, m0 = NaN, M12 = NaN, M21 = NaN, m0x = 0, J12 = 0, A1 = 0, A2 = 0
    if (outmask & (DISTANCE | REDUCED | SCALE)) {
      A1 = A1m1f(eps); series(C1coeff, eps, C1a, nC1)
      if (outmask & (REDUCED | SCALE)) {A2 = A2m1f(eps); series(C2coeff, eps, C2a, nC2); m0x = A1 - A2; A2 = 1 + A2}
      A1 = 1 + A1
    }
    if (outmask & DISTANCE) {
      const B1 = sinCosSeries(true, ssig2, csig2, C1a) - sinCosSeries(true, ssig1, csig1, C1a)
      s12b = A1 * (sig12 + B1)
      if (outmask & (REDUCED | SCALE)) {
        const B2 = sinCosSeries(true, ssig2, csig2, C2a) - sinCosSeries(true, ssig1, csig1, C2a)
        J12 = m0x * sig12 + (A1 * B1 - A2 * B2)
      }
    } else if (outmask & (REDUCED | SCALE)) {
      for (let l = 1; l <= nC2; ++l) C2a[l] = A1 * C1a[l] - A2 * C2a[l]
      J12 = m0x * sig12 + (sinCosSeries(true, ssig2, csig2, C2a) - sinCosSeries(true, ssig1, csig1, C2a))
    }
    if (outmask & REDUCED) {
      m0 = m0x
      m12b = dn2 * (csig1 * ssig2) - dn1 * (ssig1 * csig2) - csig1 * csig2 * J12
    }
    if (outmask & SCALE) {
      const csig12 = csig1 * csig2 + ssig1 * ssig2, t = this.ep2 * (cbet1 - cbet2) * (cbet1 + cbet2) / (dn1 + dn2)
      M12 = csig12 + (t * ssig2 - csig2 * J12) * ssig1 / dn1
      M21 = csig12 - (t * ssig1 - csig1 * J12) * ssig2 / dn2
    }
    return {s12b, m12b, m0, M12, M21}
  }
  private inverseStart(sbet1:number, cbet1:number, dn1:number, sbet2:number, cbet2:number, dn2:number, lam12:number,
    slam12:number, clam12:number, C1a:number[], C2a:number[]) {
    let sig12 = -1, salp2 = NaN, calp2 = NaN, dnm = NaN, salp1:number, calp1:number
    const sbet12 = sbet2 * cbet1 - cbet2 * sbet1, cbet12 = cbet2 * cbet1 + sbet2 * sbet1
    const sbet12a = sbet2 * cbet1 + cbet2 * sbet1
    const shortline = cbet12 >= 0 && sbet12 < 0.5 && cbet2 * lam12 < 0.5
    let somg12:number, comg12:number
    if (shortline) {
      let sbetm2 = sq(sbet1 + sbet2)
      sbetm2 /= sbetm2 + sq(cbet1 + cbet2)
      dnm = Math.sqrt(1 + this.ep2 * sbetm2)
      const omg12 = lam12 / (this.f1 * dnm)
      somg12 = Math.sin(omg12); comg12 = Math.cos(omg12)
    } else {somg12 = slam12; comg12 = clam12}
    salp1 = cbet2 * somg12
    calp1 = comg12 >= 0 ? sbet12 + cbet2 * sbet1 * sq(somg12) / (1 + comg12) : sbet12a - cbet2 * sbet1 * sq(somg12) / (1 - comg12)
    const ssig12 = hypot(salp1, calp1), csig12 = sbet1 * sbet2 + cbet1 * cbet2 * comg12
    if (shortline && ssig12 < this.etol2) {
      salp2 = cbet1 * somg12
      calp2 = sbet12 - cbet1 * sbet2 * (comg12 >= 0 ? sq(somg12) / (1 + comg12) : 1 - comg12)
      const t = hypot(salp2, calp2); salp2 /= t; calp2 /= t
      sig12 = Math.atan2(ssig12, csig12)
    } else if (Math.abs(this.n) > 0.1 || csig12 >= 0 || ssig12 >= 6 * Math.abs(this.n) * Math.PI * sq(cbet1)) {
      // The estimate above stands.
    } else {
      const lam12x = Math.atan2(-slam12, -clam12)
      const k2 = sq(sbet1) * this.ep2, eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2)
      const lamscale = this.f * cbet1 * this.A3f(eps) * Math.PI, betscale = lamscale * cbet1
      const x = lam12x / lamscale, y = sbet12a / betscale
      if (y > -tol1 && x > -1 - xthresh) {
        salp1 = Math.min(1, -x); calp1 = -Math.sqrt(1 - sq(salp1))
      } else {
        const k = astroid(x, y), omg12a = lamscale * (-x * k / (1 + k))
        somg12 = Math.sin(omg12a); comg12 = -Math.cos(omg12a)
        salp1 = cbet2 * somg12
        calp1 = sbet12a - cbet2 * sbet1 * sq(somg12) / (1 - comg12)
      }
    }
    if (!(salp1 <= 0)) {const t = hypot(salp1, calp1); salp1 /= t; calp1 /= t} else {salp1 = 1; calp1 = 0}
    return {sig12, salp1, calp1, salp2, calp2, dnm}
  }
  private lambda12(sbet1:number, cbet1:number, dn1:number, sbet2:number, cbet2:number, dn2:number, salp1:number, calp1:number,
    slam120:number, clam120:number, diffp:boolean, C1a:number[], C2a:number[], C3a:number[]) {
    if (sbet1 === 0 && calp1 === 0) calp1 = -tiny
    const salp0 = salp1 * cbet1, calp0 = hypot(calp1, salp1 * sbet1)
    let ssig1 = sbet1, csig1 = calp1 * cbet1
    const somg1 = salp0 * sbet1, comg1 = calp1 * cbet1
    let t = hypot(ssig1, csig1); ssig1 /= t; csig1 /= t
    const salp2 = cbet2 !== cbet1 ? salp0 / cbet2 : salp1
    const calp2 = cbet2 !== cbet1 || Math.abs(sbet2) !== -sbet1
      ? Math.sqrt(sq(calp1 * cbet1) + (cbet1 < -sbet1 ? (cbet2 - cbet1) * (cbet1 + cbet2) : (sbet1 - sbet2) * (sbet1 + sbet2))) / cbet2
      : Math.abs(calp1)
    let ssig2 = sbet2, csig2 = calp2 * cbet2
    const somg2 = salp0 * sbet2, comg2 = calp2 * cbet2
    t = hypot(ssig2, csig2); ssig2 /= t; csig2 /= t
    const sig12 = Math.atan2(Math.max(0, csig1 * ssig2 - ssig1 * csig2), csig1 * csig2 + ssig1 * ssig2)
    const somg12 = Math.max(0, comg1 * somg2 - somg1 * comg2), comg12 = comg1 * comg2 + somg1 * somg2
    const eta = Math.atan2(somg12 * clam120 - comg12 * slam120, comg12 * clam120 + somg12 * slam120)
    const k2 = sq(calp0) * this.ep2, eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2)
    this.C3f(eps, C3a)
    const B312 = sinCosSeries(true, ssig2, csig2, C3a) - sinCosSeries(true, ssig1, csig1, C3a)
    const domg12 = -this.f * this.A3f(eps) * salp0 * (sig12 + B312)
    const lam12 = eta + domg12
    let dlam12 = NaN
    if (diffp) {
      if (calp2 === 0) dlam12 = -2 * this.f1 * dn1 / sbet1
      else dlam12 = this.lengths(eps, sig12, ssig1, csig1, dn1, ssig2, csig2, dn2, cbet1, cbet2, REDUCED, C1a, C2a).m12b * this.f1 / (calp2 * cbet2)
    }
    return {lam12, salp2, calp2, sig12, ssig1, csig1, ssig2, csig2, eps, domg12, dlam12}
  }
  private genInverse(lat1:number, lon1:number, lat2:number, lon2:number, area:boolean) {
    const r = angDiff(lon1, lon2)
    let lon12 = r.d, lon12s = r.e
    let lonsign = copysign(1, lon12)
    lon12 = lonsign * angRound(lon12)
    lon12s = angRound((180 - lon12) - lonsign * lon12s)
    const lam12 = lon12 * degree
    let slam12:number, clam12:number
    if (lon12 > 90) {const sc = sincosd(lon12s); slam12 = sc.s; clam12 = -sc.c}
    else {const sc = sincosd(lon12); slam12 = sc.s; clam12 = sc.c}
    lat1 = angRound(latFix(lat1)); lat2 = angRound(latFix(lat2))
    const swapp = Math.abs(lat1) < Math.abs(lat2) || Number.isNaN(lat2) ? -1 : 1
    if (swapp < 0) {lonsign *= -1; const t = lat1; lat1 = lat2; lat2 = t}
    const latsign = lat1 < 0 || (lat1 === 0 && 1 / lat1 < 0) ? 1 : -1
    lat1 *= latsign; lat2 *= latsign
    let sc = sincosd(lat1), sbet1 = this.f1 * sc.s, cbet1 = sc.c, t = hypot(sbet1, cbet1)
    sbet1 /= t; cbet1 /= t; cbet1 = Math.max(tiny, cbet1)
    sc = sincosd(lat2)
    let sbet2 = this.f1 * sc.s, cbet2 = sc.c
    t = hypot(sbet2, cbet2); sbet2 /= t; cbet2 /= t; cbet2 = Math.max(tiny, cbet2)
    if (cbet1 < -sbet1) {if (cbet2 === cbet1) sbet2 = copysign(sbet1, sbet2)}
    else if (Math.abs(sbet2) === -sbet1) cbet2 = cbet1
    const dn1 = Math.sqrt(1 + this.ep2 * sq(sbet1)), dn2 = Math.sqrt(1 + this.ep2 * sq(sbet2))
    const C1a = new Array(nC1 + 1).fill(0), C2a = new Array(nC2 + 1).fill(0), C3a = new Array(nC3).fill(0)
    let meridian = lat1 === -90 || slam12 === 0
    let a12 = NaN, sig12 = NaN, s12x = NaN, calp1 = NaN, salp1 = NaN, calp2 = NaN, salp2 = NaN
    let omg12 = 0, somg12 = 2, comg12 = 0, domg12 = 0
    if (meridian) {
      calp1 = clam12; salp1 = slam12; calp2 = 1; salp2 = 0
      const ssig1 = sbet1, csig1 = calp1 * cbet1, ssig2 = sbet2, csig2 = calp2 * cbet2
      sig12 = Math.atan2(Math.max(0, csig1 * ssig2 - ssig1 * csig2), csig1 * csig2 + ssig1 * ssig2)
      const v = this.lengths(this.n, sig12, ssig1, csig1, dn1, ssig2, csig2, dn2, cbet1, cbet2, DISTANCE | REDUCED, C1a, C2a)
      s12x = v.s12b
      let m12x = v.m12b
      if (sig12 < 1 || m12x >= 0) {
        if (sig12 < 3 * tiny || (sig12 < tol0 && (s12x < 0 || m12x < 0))) sig12 = m12x = s12x = 0
        s12x *= this.b
        a12 = sig12 / degree
      } else meridian = false
    }
    if (!meridian && sbet1 === 0 && (this.f <= 0 || lon12s >= this.f * 180)) {
      calp1 = calp2 = 0; salp1 = salp2 = 1
      s12x = this.a * lam12
      sig12 = omg12 = lam12 / this.f1
      a12 = lon12 / this.f1
    } else if (!meridian) {
      const start = this.inverseStart(sbet1, cbet1, dn1, sbet2, cbet2, dn2, lam12, slam12, clam12, C1a, C2a)
      sig12 = start.sig12; salp1 = start.salp1; calp1 = start.calp1
      if (sig12 >= 0) {
        salp2 = start.salp2; calp2 = start.calp2
        s12x = sig12 * this.b * start.dnm
        a12 = sig12 / degree
        omg12 = lam12 / (this.f1 * start.dnm)
      } else {
        let numit = 0, salp1a = tiny, calp1a = 1, salp1b = tiny, calp1b = -1, tripn = false, tripb = false
        let v:ReturnType<Ellipsoid['lambda12']>
        for (;; ++numit) {
          v = this.lambda12(sbet1, cbet1, dn1, sbet2, cbet2, dn2, salp1, calp1, slam12, clam12, numit < maxit1, C1a, C2a, C3a)
          const lam = v.lam12
          if (tripb || !(Math.abs(lam) >= (tripn ? 8 : 1) * tol0) || numit === maxit2) break
          if (lam > 0 && (numit > maxit1 || calp1 / salp1 > calp1b / salp1b)) {salp1b = salp1; calp1b = calp1}
          else if (lam < 0 && (numit > maxit1 || calp1 / salp1 < calp1a / salp1a)) {salp1a = salp1; calp1a = calp1}
          if (numit < maxit1 && v.dlam12 > 0) {
            const dalp1 = -lam / v.dlam12
            if (Math.abs(dalp1) < Math.PI) {
              const sdalp1 = Math.sin(dalp1), cdalp1 = Math.cos(dalp1), nsalp1 = salp1 * cdalp1 + calp1 * sdalp1
              if (nsalp1 > 0) {
                calp1 = calp1 * cdalp1 - salp1 * sdalp1; salp1 = nsalp1
                t = hypot(salp1, calp1); salp1 /= t; calp1 /= t
                tripn = Math.abs(lam) <= 16 * tol0
                continue
              }
            }
          }
          salp1 = (salp1a + salp1b) / 2; calp1 = (calp1a + calp1b) / 2
          t = hypot(salp1, calp1); salp1 /= t; calp1 /= t
          tripn = false
          tripb = Math.abs(salp1a - salp1) + (calp1a - calp1) < tolb || Math.abs(salp1 - salp1b) + (calp1 - calp1b) < tolb
        }
        salp2 = v.salp2; calp2 = v.calp2; sig12 = v.sig12; domg12 = v.domg12
        s12x = this.lengths(v.eps, sig12, v.ssig1, v.csig1, dn1, v.ssig2, v.csig2, dn2, cbet1, cbet2, DISTANCE, C1a, C2a).s12b * this.b
        a12 = sig12 / degree
        if (area) {
          const sd = Math.sin(domg12), cd = Math.cos(domg12)
          somg12 = slam12 * cd - clam12 * sd; comg12 = clam12 * cd + slam12 * sd
        }
      }
    }
    const s12 = 0 + s12x
    let S12 = NaN
    if (area) {
      const salp0 = salp1 * cbet1, calp0 = hypot(calp1, salp1 * sbet1)
      if (calp0 !== 0 && salp0 !== 0) {
        let ssig1 = sbet1, csig1 = calp1 * cbet1, ssig2 = sbet2, csig2 = calp2 * cbet2
        const k2 = sq(calp0) * this.ep2, eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2)
        const A4 = sq(this.a) * calp0 * salp0 * this.e2
        t = hypot(ssig1, csig1); ssig1 /= t; csig1 /= t
        t = hypot(ssig2, csig2); ssig2 /= t; csig2 /= t
        const C4a = new Array(nC4).fill(0)
        this.C4f(eps, C4a)
        S12 = A4 * (sinCosSeries(false, ssig2, csig2, C4a) - sinCosSeries(false, ssig1, csig1, C4a))
      } else S12 = 0
      if (!meridian && somg12 === 2) {somg12 = Math.sin(omg12); comg12 = Math.cos(omg12)}
      let alp12:number
      if (!meridian && comg12 > -0.7071 && sbet2 - sbet1 < 1.75) {
        const domg = 1 + comg12, dbet1 = 1 + cbet1, dbet2 = 1 + cbet2
        alp12 = 2 * Math.atan2(somg12 * (sbet1 * dbet2 + sbet2 * dbet1), domg * (sbet1 * sbet2 + dbet1 * dbet2))
      } else {
        let salp12 = salp2 * calp1 - calp2 * salp1, calp12 = calp2 * calp1 + salp2 * salp1
        if (salp12 === 0 && calp12 < 0) {salp12 = tiny * calp1; calp12 = -1}
        alp12 = Math.atan2(salp12, calp12)
      }
      S12 += this.c2 * alp12
      S12 *= swapp * lonsign * latsign
      S12 += 0
    }
    if (swapp < 0) {
      let x = salp1; salp1 = salp2; salp2 = x
      x = calp1; calp1 = calp2; calp2 = x
    }
    salp1 *= swapp * lonsign; calp1 *= swapp * latsign
    salp2 *= swapp * lonsign; calp2 *= swapp * latsign
    return {s12, a12, S12, azi1: atan2d(salp1, calp1), azi2: atan2d(salp2, calp2)}
  }
  /** The shortest geodesic between two positions: its length and its bearings at both ends. */
  inverse(from:LonLat, to:LonLat):GeodesicInverse {
    const r = this.genInverse(from[1], from[0], to[1], to[0], false)
    return {distance: r.s12, initialBearing: r.azi1, finalBearing: r.azi2, arc: r.a12}
  }
  /** The signed area in square metres between the geodesic from a to b, the equator and the meridians through a and b (Karney's S12). */
  edgeArea(from:LonLat, to:LonLat) {
    return this.genInverse(from[1], from[0], to[1], to[0], true).S12
  }
  /** Where the geodesic leaving start with the given bearing arrives after the given distance in metres. */
  direct(start:LonLat, bearing:number, distance:number):GeodesicDirect {
    const lat1 = latFix(start[1]), lon1 = start[0]
    const azi1 = angNormalize(bearing)
    let sc = sincosd(angRound(azi1))
    const salp1 = sc.s, calp1 = sc.c
    sc = sincosd(angRound(lat1))
    let sbet1 = this.f1 * sc.s, cbet1 = sc.c, t = hypot(sbet1, cbet1)
    sbet1 /= t; cbet1 /= t; cbet1 = Math.max(tiny, cbet1)
    const salp0 = salp1 * cbet1, calp0 = hypot(calp1, salp1 * sbet1)
    let ssig1 = sbet1, csig1 = sbet1 !== 0 || calp1 !== 0 ? cbet1 * calp1 : 1
    const somg1 = salp0 * sbet1, comg1 = csig1
    t = hypot(ssig1, csig1); ssig1 /= t; csig1 /= t
    const k2 = sq(calp0) * this.ep2, eps = k2 / (2 * (1 + Math.sqrt(1 + k2)) + k2)
    const A1m1 = A1m1f(eps), C1a = new Array(nC1 + 1).fill(0), C1pa = new Array(nC1p + 1).fill(0), C3a = new Array(nC3).fill(0)
    series(C1coeff, eps, C1a, nC1)
    const B11 = sinCosSeries(true, ssig1, csig1, C1a)
    let s = Math.sin(B11), c = Math.cos(B11)
    const stau1 = ssig1 * c + csig1 * s, ctau1 = csig1 * c - ssig1 * s
    series(C1pcoeff, eps, C1pa, nC1p)
    const A3c = -this.f * salp0 * this.A3f(eps)
    this.C3f(eps, C3a)
    const B31 = sinCosSeries(true, ssig1, csig1, C3a)
    const tau12 = distance / (this.b * (1 + A1m1))
    s = Math.sin(tau12); c = Math.cos(tau12)
    const B12 = -sinCosSeries(true, stau1 * c + ctau1 * s, ctau1 * c - stau1 * s, C1pa)
    let sig12 = tau12 - (B12 - B11), ssig12 = Math.sin(sig12), csig12 = Math.cos(sig12)
    if (Math.abs(this.f) > 0.01) {
      const ssig2 = ssig1 * csig12 + csig1 * ssig12, csig2 = csig1 * csig12 - ssig1 * ssig12
      const B = sinCosSeries(true, ssig2, csig2, C1a)
      const serr = (1 + A1m1) * (sig12 + (B - B11)) - distance / this.b
      sig12 = sig12 - serr / Math.sqrt(1 + k2 * sq(ssig2))
      ssig12 = Math.sin(sig12); csig12 = Math.cos(sig12)
    }
    let ssig2 = ssig1 * csig12 + csig1 * ssig12, csig2 = csig1 * csig12 - ssig1 * ssig12
    const sbet2 = calp0 * ssig2
    let cbet2 = hypot(salp0, calp0 * csig2)
    if (cbet2 === 0) cbet2 = csig2 = tiny
    const salp2 = salp0, calp2 = calp0 * csig2
    const somg2 = salp0 * ssig2, comg2 = csig2
    const omg12 = Math.atan2(somg2 * comg1 - comg2 * somg1, comg2 * comg1 + somg2 * somg1)
    const lam12 = omg12 + A3c * (sig12 + (sinCosSeries(true, ssig2, csig2, C3a) - B31))
    const lon2 = angNormalize(angNormalize(lon1) + angNormalize(lam12 / degree))
    return {position: [lon2, atan2d(sbet2, this.f1 * cbet2)], finalBearing: atan2d(salp2, calp2), arc: sig12 / degree}
  }
  /**
   * The area in square metres of a polygon whose edges are geodesics, with d3's orientation: a ring that runs
   * clockwise (seen from outside, north up) encloses the area on its right, so a small clockwise ring gives its
   * small area and the same ring anticlockwise gives the rest of the ellipsoid. Rings may cross the antimeridian
   * and enclose a pole; the closing edge is added when the last position differs from the first. The result lies
   * in [0, total area).
   */
  ringArea(ring:readonly LonLat[]) {
    let n = ring.length
    if (n > 1 && ring[0][0] === ring[n - 1][0] && ring[0][1] === ring[n - 1][1]) n--
    if (n < 3) return 0
    const total = 4 * Math.PI * this.c2
    let area = 0, err = 0, crossings = 0
    for (let i = 0; i < n; i++) {
      const p = ring[i], q = ring[(i + 1) % n]
      const r = sum(area, this.edgeArea(p, q) + err)
      area = r.s; err = r.t
      crossings += transit(p[0], q[0])
    }
    area = remainder(area + err, total)
    if (crossings & 1) area += (area < 0 ? 1 : -1) * total / 2
    // The sum runs with the clockwise sense, as d3's does (GeographicLib flips it for its anticlockwise default).
    if (area >= total) area -= total
    else if (area < 0) area += total
    return area
  }
}
function transit(lon1:number, lon2:number) {
  const lon12 = angDiff(lon1, lon2).d
  lon1 = angNormalize(lon1); lon2 = angNormalize(lon2)
  return lon12 > 0 && ((lon1 < 0 && lon2 >= 0) || (lon1 > 0 && lon2 === 0)) ? 1 : lon12 < 0 && lon1 >= 0 && lon2 < 0 ? -1 : 0
}

/** The ellipsoid of WGS 84 (a = 6378137 m, f = 1/298.257223563), given for convenience; nothing defaults to it. */
export const WGS84:EllipsoidShape = /* @__PURE__ */ Object.freeze({a: 6378137, f: 1 / 298.257223563})

/**
 * The area in square metres of polygons with geodesic edges on an ellipsoid, with d3's orientation and d3's way of
 * summing rings: exterior rings clockwise, holes anticlockwise, and a polygon's area is the sum of the areas its
 * rings enclose on their right, less the whole surface for each hole, brought into [0, total). Accepts Polygon,
 * MultiPolygon or a Feature of one of them.
 */
export function geodesicPolygonArea(ellipsoid:Ellipsoid, object:GeoJSON.Polygon|GeoJSON.MultiPolygon|GeoJSON.Feature<GeoJSON.Polygon|GeoJSON.MultiPolygon>) {
  const geometry = object.type === 'Feature' ? object.geometry : object
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates
  const total = 4 * Math.PI * ellipsoid.c2
  let area = 0
  for (const rings of polygons) {
    if (!rings.length) continue
    let s = ellipsoid.ringArea(rings[0] as LonLat[])
    for (let i = 1; i < rings.length; i++) s += ellipsoid.ringArea(rings[i] as LonLat[]) - total
    area += s < 0 ? s + total : s
  }
  return area
}
