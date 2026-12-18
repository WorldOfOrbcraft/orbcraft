// The Sun and the Moon over the Earth at a UTC instant, from a precomputed pack (docs/earth-lighting.md): apparent
// geocentric directions in the Earth's body-fixed axes (ITRS; east-positive longitude, north-positive latitude, in
// degrees), the Moon's illuminated fraction and both distances. The pack (tools/solar/lighting/build.py) holds
// Chebyshev series in TT of the apparent positions in the Celestial Intermediate Reference System (IAU 2006/2000A,
// from JPL DE440s through CSPICE and ERFA), the IERS daily UT1 and pole, and the leap-second table; the Earth's
// rotation is applied here from the Earth Rotation Angle, so it is not tabulated. Directions are geocentric: no
// parallax, no diurnal aberration and no atmospheric refraction. Nothing here touches the network or the DOM.
import {DEG} from '../core/angles'

/** The instants the published pack covers, unix milliseconds of UTC, both included: 2000-01-01T01:00Z to 2050-12-31T23:00Z. */
export const lightingRange: readonly [number, number] = Object.freeze([946688400000, 2556140400000] as const)

export interface EarthLighting {
  /** Apparent geocentric direction of the Sun, [east longitude, north latitude] in degrees (geocentric latitude). */
  sun:[lon:number, lat:number]
  /** Apparent geocentric direction of the Moon, the same way. */
  moon:[lon:number, lat:number]
  /** Fraction of the Moon's disc lit by the Sun as seen from the Earth's centre, 0..1. */
  illuminated:number
  /** Light-time corrected distances from the Earth's centre, km. */
  sunDistanceKm:number
  moonDistanceKm:number
}

interface BodyHeader {segments:number, degree:number, segmentSeconds:number, offset:number}
/** What the pack says about itself (the JSON header). */
export interface EarthLightingHeader {
  format:'orbcraft-earth-lighting'
  version:1
  range:[number, number]
  ttStart:number
  ttEnd:number
  bodies:{sun:BodyHeader, moon:BodyHeader}
  eop:{startMjd:number, count:number, observedEnd:string, predictedEnd:string, heldUt1MinusUtc:number, ut1MinusTai:number, xp:number, yp:number}
  leapSeconds:[number, number][]
  leapSecondsKnownUntil:string
  sources:Record<string, unknown>
  [key:string]:unknown
}

const MAGIC = 0x504c454f // 'OELP' little-endian
const DAY_MS = 86400000
const J2000_UNIX_MS = 946728000000 // 2000-01-01T12:00:00 (the J2000 epoch's calendar label, in UTC/UT1/TT alike)
const ARCSEC = Math.PI / 648000

/** Reads the JSON header of a pack without decoding its series. */
export function readEarthLightingHeader(data:ArrayBuffer):EarthLightingHeader {
  if (!(data instanceof ArrayBuffer) || data.byteLength < 12) throw new TypeError('Earth lighting data must be an ArrayBuffer')
  const view = new DataView(data)
  if (view.getUint32(0, true) !== MAGIC) throw new TypeError('Not an Orbcraft Earth lighting pack')
  if (view.getUint32(4, true) !== 1) throw new TypeError(`Unsupported Earth lighting pack version ${view.getUint32(4, true)}`)
  const length = view.getUint32(8, true)
  if (12 + length > data.byteLength) throw new TypeError('Truncated Earth lighting pack')
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 12, length))) as EarthLightingHeader
  if (header.format !== 'orbcraft-earth-lighting' || header.version !== 1) throw new TypeError('Unrecognised Earth lighting header')
  return header
}

/**
 * The lighting of the Earth for a pack: a function of the UTC instant in unix milliseconds (as `Date.now()`; a
 * leap second has no unix label of its own). Throws RangeError outside the pack's range (`lightingRange` for the
 * published pack) or for a non-finite instant.
 */
export function createEarthLighting(data:ArrayBuffer):(utcMs:number) => EarthLighting {
  const header = readEarthLightingHeader(data)
  const base = 12 + new DataView(data).getUint32(8, true)
  const floats = new Float32Array(data.slice(base))
  const {sun, moon} = header.bodies
  const eop = header.eop
  for (const end of [sun.offset + sun.segments * 3 * (sun.degree + 1), moon.offset + moon.segments * 3 * (moon.degree + 1), eop.yp + eop.count]) {
    if (end > floats.length) throw new TypeError('Truncated Earth lighting series')
  }
  // Widen once: Clenshaw in double precision on single-precision coefficients.
  const sunC = Float64Array.from(floats.subarray(sun.offset, sun.offset + sun.segments * 3 * (sun.degree + 1)))
  const moonC = Float64Array.from(floats.subarray(moon.offset, moon.offset + moon.segments * 3 * (moon.degree + 1)))
  const ut1Tai = Float64Array.from(floats.subarray(eop.ut1MinusTai, eop.ut1MinusTai + eop.count))
  const xp = Float64Array.from(floats.subarray(eop.xp, eop.xp + eop.count))
  const yp = Float64Array.from(floats.subarray(eop.yp, eop.yp + eop.count))
  const leaps = header.leapSeconds
  const [from, to] = header.range
  const eopStartMs = (eop.startMjd - 40587) * DAY_MS
  const sunV = [0, 0, 0], moonV = [0, 0, 0]

  function taiMinusUtc(ms:number) {
    let value = NaN
    for (const [start, seconds] of leaps) if (ms >= start) value = seconds; else break
    return value
  }
  function series(c:Float64Array, b:BodyHeader, tt:number, out:number[]) {
    const span = tt - header.ttStart
    const i = Math.min(b.segments - 1, Math.max(0, Math.floor(span / b.segmentSeconds)))
    const x = Math.max(-1, Math.min(1, 2 * (span - i * b.segmentSeconds) / b.segmentSeconds - 1))
    const n = b.degree + 1
    for (let k = 0; k < 3; k++) {
      const at = (i * 3 + k) * n
      let b1 = 0, b2 = 0
      for (let j = n - 1; j > 0; j--) {
        const t = 2 * x * b1 - b2 + c[at + j]
        b2 = b1
        b1 = t
      }
      out[k] = x * b1 - b2 + c[at]
    }
  }
  // UT1 - UTC (s) and the pole (radians): daily IERS values interpolated linearly as UT1 - TAI; past the IERS
  // predictions, UT1 - UTC is held at the last predicted value and the pole at its mean (zero).
  function earth(ms:number, dat:number):[number, number, number] {
    const f = (ms - eopStartMs) / DAY_MS
    const i = Math.floor(f)
    if (i < 0) throw new RangeError('Instant precedes the Earth orientation table')
    if (i >= eop.count - 1) {
      if (i === eop.count - 1 && f === i) return [ut1Tai[i] + dat, xp[i] * ARCSEC, yp[i] * ARCSEC]
      return [eop.heldUt1MinusUtc, 0, 0]
    }
    const u = f - i
    return [ut1Tai[i] + (ut1Tai[i + 1] - ut1Tai[i]) * u + dat, (xp[i] + (xp[i + 1] - xp[i]) * u) * ARCSEC, (yp[i] + (yp[i + 1] - yp[i]) * u) * ARCSEC]
  }
  // CIRS -> ITRS: W(xp, yp) R3(ERA); the TIO locator s' (under 0.1 mas until 2050) is neglected.
  function terrestrial(v:number[], era:number, x:number, y:number):[number, number] {
    const c = Math.cos(era), s = Math.sin(era)
    const tx = c * v[0] + s * v[1], ty = -s * v[0] + c * v[1], tz = v[2]
    // W = R1(-yp) R2(-xp) applied to TIRS, to first order in the pole (|xp|, |yp| < 1e-5 rad).
    const ix = tx + x * tz, iy = ty - y * tz, iz = tz - x * tx + y * ty
    return [Math.atan2(iy, ix) * DEG, Math.atan2(iz, Math.hypot(ix, iy)) * DEG]
  }

  return (utcMs:number):EarthLighting => {
    if (!Number.isFinite(utcMs)) throw new RangeError('The instant must be a finite number of milliseconds')
    if (utcMs < from || utcMs > to) throw new RangeError(`The instant lies outside the Earth lighting range ${header.rangeIso ?? header.range}`)
    const dat = taiMinusUtc(utcMs)
    const tt = (utcMs - J2000_UNIX_MS) / 1000 + dat + 32.184
    series(sunC, sun, tt, sunV)
    series(moonC, moon, tt, moonV)
    const [dut1, x, y] = earth(utcMs, dat)
    // Earth Rotation Angle (IERS Conventions 2010, eq. 5.15), with the whole days split off to keep precision.
    const du = (utcMs - J2000_UNIX_MS) / DAY_MS + dut1 / 86400
    const whole = Math.floor(du)
    const era = 2 * Math.PI * ((du - whole) + 0.7790572732640 + 0.00273781191135448 * du)
    const sunDistanceKm = Math.hypot(sunV[0], sunV[1], sunV[2])
    const moonDistanceKm = Math.hypot(moonV[0], moonV[1], moonV[2])
    const ax = sunV[0] - moonV[0], ay = sunV[1] - moonV[1], az = sunV[2] - moonV[2]
    const cosPhase = -(ax * moonV[0] + ay * moonV[1] + az * moonV[2]) / (Math.hypot(ax, ay, az) * moonDistanceKm)
    return {
      sun: terrestrial(sunV, era, x, y),
      moon: terrestrial(moonV, era, x, y),
      illuminated: Math.min(1, Math.max(0, (1 + cosPhase) / 2)),
      sunDistanceKm,
      moonDistanceKm,
    }
  }
}
