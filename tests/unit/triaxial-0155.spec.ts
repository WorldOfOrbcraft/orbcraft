import {describe, expect, test} from 'bun:test'
import {geoEquirectangular, geoMercator, geoOrthographic} from 'd3-geo'
import {geoRobinson} from 'd3-geo-projection'
import {distortion, groundFrame, localFrame, triaxialDistortion, triaxialEllipsoid} from '../../src/guides/index.ts'
import {Ellipsoid, sphereDestination, sphereDistance, triaxialGeodesicDirect, triaxialGeodesicInverse} from '../../src/geodesy/index.ts'

// Radii are inputs of these tests: Mimas 207.8 × 196.7 × 190.6 km (Thomas, Icarus 208, 2010), WGS84 a and f, and a
// strongly triaxial 3:2:1 body to make every effect large.
const MIMAS = {a: 207800, b: 196700, c: 190600}, STRONG = {a: 3e5, b: 2e5, c: 1e5}
const WGS84 = {a: 6378137, f: 1 / 298.257223563}
const rad = Math.PI / 180
const unit = ([lon, lat]: [number, number]) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)]
const dot = (u: number[], v: number[]) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]
const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
const sub = (u: number[], v: number[]) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]]
const len = (u: number[]) => Math.hypot(...u)
const norm = (u: number[]) => u.map((x: number) => x / len(u))
function random(seed: number) {return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}}
const BOTH = ['planetocentric', 'planetographic'] as const

// The surface point of a position, computed here independently of the library (as guides-triaxial.spec.ts does).
function surface({a, b, c}: {a: number; b: number; c: number}, kind: string, [lon, lat]: [number, number]) {
  const u = unit([lon, lat])
  if (kind === 'planetocentric') return u.map(x => x / Math.sqrt(u[0] ** 2 / a ** 2 + u[1] ** 2 / b ** 2 + u[2] ** 2 / c ** 2))
  const p = [a * a * u[0], b * b * u[1], c * c * u[2]]
  const k = Math.sqrt(p[0] ** 2 / a ** 2 + p[1] ** 2 / b ** 2 + p[2] ** 2 / c ** 2)
  return p.map(x => x / k)
}
const gradient = ({a, b, c}: {a: number; b: number; c: number}, p: number[]) => norm([p[0] / a ** 2, p[1] / b ** 2, p[2] / c ** 2])
/** Fourth-order central differences of a function of degrees, per radian. */
function diff(f: (t: number) => number[], h: number) {
  const p1 = f(h), m1 = f(-h), p2 = f(2 * h), m2 = f(-2 * h)
  return p1.map((_, k: number) => (8 * (p1[k] - m1[k]) - (p2[k] - m2[k])) / (12 * h) / rad)
}
const groundOf = (shape: { a: number; b: number; c: number; }, kind: string, [lon, lat]: [number, number], h = 1e-3) => ({
  east: diff(t => surface(shape, kind, [lon + t, lat]), h),
  north: diff(t => surface(shape, kind, [lon, lat + t]), h),
})

// The 0.15.4 distortion, copied: the spherical path must give the same numbers to the bit.
function distortion0154(projection: import('d3-geo').GeoProjection, at: number[]) {
  const frame = localFrame(projection, at as [number, number])
  if (!frame) return null
  const s = projection.scale(), [ex, ey] = frame.east, [nx, ny] = frame.north
  const h = Math.hypot(nx, ny) / s, k = Math.hypot(ex, ey) / s
  const E = (ex + ny) / 2, F = (ex - ny) / 2, G = (ey + nx) / 2, H = (ey - nx) / 2
  const Q = Math.hypot(E, H), R = Math.hypot(F, G)
  const major = Q + R, minor = Math.abs(Q - R)
  const rotation = (Math.atan2(G, F) + Math.atan2(H, E)) / 2 / rad
  const a = major / s, b = minor / s
  return {h, k, a, b, areaScale: a * b, angularDistortion: 2 * Math.asin((a - b) / (a + b)) / rad, ellipse: {major, minor, rotation}}
}
const PROJECTIONS = () => [geoEquirectangular().scale(150), geoMercator().scale(120).rotate([20, 0]), geoOrthographic().scale(300).rotate([-30, -20]), geoRobinson().scale(160)]

describe('distortion and localFrame on a triaxial ellipsoid', () => {
  test('distortion without a body is the 0.15.4 function to the bit: 4 projections × 1,000 positions', () => {
    const rand = random(3)
    for (const projection of PROJECTIONS()) for (let i = 0; i < 1000; i++) {
      const at = [rand() * 360 - 180, rand() * 170 - 85]
      expect(distortion(projection, at as [number, number])).toEqual(distortion0154(projection, at))
    }
  })

  test('a sphere given as a body, with its radius as the nominal one, gives the spherical distortion (to 1e-12)', () => {
    const rand = random(5), R = 1737400
    for (const latitude of BOTH) {
      const body = triaxialEllipsoid({a: R, b: R, c: R, latitude})
      for (const projection of PROJECTIONS()) for (let i = 0; i < 200; i++) {
        const at = [rand() * 360 - 180, rand() * 170 - 85], d = distortion(projection, at as [number, number]), t = triaxialDistortion(projection, at as [number, number], body, R)
        expect(t === null).toBe(d === null)
        if (!d) continue
        for (const key of ['h', 'k', 'a', 'b', 'areaScale'] as const) expect(Math.abs(t![key] / d[key] - 1)).toBeLessThan(1e-12)
        expect(Math.abs(t!.angularDistortion - d.angularDistortion)).toBeLessThan(1e-9)
      }
    }
  })

  test('an oblate spheroid in geodetic latitude on Plate Carrée: h = R/M and k = R/(N cos φ) (Snyder 1987, eqs. 4-18 and 4-20)', () => {
    const {a, f} = WGS84, c = a * (1 - f), e2 = f * (2 - f), R = 6371008.8
    const body = triaxialEllipsoid({a, b: a, c, latitude: 'planetographic'}), projection = geoEquirectangular().scale(200)
    let worst = 0
    for (let lat = -84; lat <= 84; lat += 3) for (const lon of [-170, -20, 0, 45, 179]) {
      const s = Math.sin(lat * rad), M = a * (1 - e2) / (1 - e2 * s * s) ** 1.5, N = a / Math.sqrt(1 - e2 * s * s)
      const h = R / M, k = R / (N * Math.cos(lat * rad)), t = triaxialDistortion(projection, [lon, lat], body, R)
      for (const [got, want] of [[t!.h, h], [t!.k, k], [t!.a, Math.max(h, k)], [t!.b, Math.min(h, k)], [t!.areaScale, h * k]]) worst = Math.max(worst, Math.abs(got / want - 1))
      expect(Math.abs(t!.angularDistortion - 2 * Math.asin(Math.abs(h - k) / (h + k)) / rad)).toBeLessThan(1e-6)
    }
    // Measured 2.2e-10: the projection's finite differences, which equirectangular makes exact but for rounding.
    expect(worst).toBeLessThan(1e-8)
  })

  test('a triaxial body: a and b are the generalised eigenvalues of the map against the ground metric, computed independently', () => {
    // The ground metric g from differences of an independent surface function, the map's Jacobian J analytically
    // (equirectangular, Mercator) or by differences at another step (orthographic, Robinson); the squared scales are
    // the eigenvalues of g⁻¹ JᵀJ. h and k: |J_φ| / |∂P/∂φ| and |J_λ| / |∂P/∂λ|.
    const rand = random(7), R = 2e5, bounds: Record<string, number> = {}
    for (const shape of [MIMAS, STRONG]) for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (const projection of PROJECTIONS()) {
        const s = projection.scale()
        for (let i = 0; i < 150; i++) {
          const at = [rand() * 360 - 180, rand() * 160 - 80], t = triaxialDistortion(projection, at as [number, number], body, R)
          if (!t) continue
          const {east: Te, north: Tn} = groundOf(shape, latitude, at as [number, number])
          const P = (lon: number, lat: number) => projection([lon, lat])!
          const Jl = diff((x: number) => P(at[0] + x, at[1]), 1e-4), Jf = diff((x: number) => P(at[0], at[1] + x), 1e-4)
          if (![...Jl, ...Jf].every(Number.isFinite) || len(Jl) + len(Jf) > 1e3 * s) continue
          // g = [[Te·Te, Te·Tn], [Te·Tn, Tn·Tn]] and m = JᵀJ: the trace and determinant of g⁻¹ m give its eigenvalues.
          const g11 = dot(Te, Te), g12 = dot(Te, Tn), g22 = dot(Tn, Tn), m11 = Jl[0] ** 2 + Jl[1] ** 2, m12 = Jl[0] * Jf[0] + Jl[1] * Jf[1], m22 = Jf[0] ** 2 + Jf[1] ** 2
          const detg = g11 * g22 - g12 * g12, tr = (g22 * m11 - 2 * g12 * m12 + g11 * m22) / detg, det = (m11 * m22 - m12 * m12) / detg
          const d = Math.sqrt(Math.max(0, tr * tr / 4 - det)), big = tr / 2 + d, small = det / big
          const unitScale = R / s, a = Math.sqrt(big) * unitScale, b = Math.sqrt(small) * unitScale
          const h = len(Jf) / len(Tn) * unitScale, k = len(Jl) / len(Te) * unitScale
          bounds[s] = Math.max(bounds[s] ?? 0, Math.abs(t.a / a - 1), Math.abs(t.b / b - 1), Math.abs(t.h / h - 1), Math.abs(t.k / k - 1))
        }
      }
    }
    console.log('triaxialDistortion against the generalised eigenvalues, worst relative error by projection scale:', JSON.stringify(bounds))
    // Measured: about 1e-10 (equirectangular, Mercator) to 1e-8 (orthographic, Robinson), the differences of the projection.
    for (const bound of Object.values(bounds)) expect(bound).toBeLessThan(1e-6)
  })

  test('groundFrame maps a ground displacement in metres to its pixels: 2,000 small steps checked by the surface and the projection', () => {
    const rand = random(9)
    let worst = 0
    for (const shape of [MIMAS, STRONG]) for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (const projection of PROJECTIONS()) for (let i = 0; i < 125; i++) {
        const at = [rand() * 360 - 180, rand() * 160 - 80], frame = groundFrame(projection, at as [number, number], body)
        if (!frame) continue
        // An orthonormal ground basis made here: n̂ along the meridian, up the gradient, ê = n̂ × up.
        const {north: Tn} = groundOf(shape, latitude, at as [number, number]), up = gradient(shape, surface(shape, latitude, at as [number, number]))
        const nHat = norm(Tn), eHat = cross(nHat, up)
        const th = rand() * 2 * Math.PI, step = 1e-6, dl = step * Math.cos(th), df = step * Math.sin(th)
        const g = sub(surface(shape, latitude, [at[0] + dl, at[1] + df]), surface(shape, latitude, [at[0] - dl, at[1] - df]))
        const p0 = projection([at[0] - dl, at[1] - df]), p1 = projection([at[0] + dl, at[1] + df])
        if (!p0 || !p1) continue
        const ge = dot(g, eHat), gn = dot(g, nHat)
        const want = [p1[0] - p0[0], p1[1] - p0[1]], got = [frame.east[0] * ge + frame.north[0] * gn, frame.east[1] * ge + frame.north[1] * gn]
        if (Math.hypot(...want) > 1e-2 * projection.scale()) continue
        worst = Math.max(worst, Math.hypot(got[0] - want[0], got[1] - want[1]) / Math.hypot(...want))
      }
    }
    // Second-order terms of steps of 1e-6° and rounding: measured about 1e-7.
    expect(worst).toBeLessThan(1e-5)
  })

  test('localFrame, scaleBar and distortion keep their signatures; a radius is required', () => {
    const body = triaxialEllipsoid({...MIMAS, latitude: 'planetocentric'})
    expect(() => triaxialDistortion(geoEquirectangular(), [0, 0], body, 0)).toThrow(RangeError)
    expect(triaxialDistortion(geoOrthographic().rotate([0, 0]), [170, 0], body, 1)).toBeNull()
    expect(groundFrame(geoEquirectangular(), [0, 90], body)).toBeNull()
  })
})

/** The complete elliptic integral of the second kind E(m), m = k², by the arithmetic-geometric mean. */
function ellipticE(m: number) {
  let a = 1, g = Math.sqrt(1 - m), sum = m / 2, power = 0.5
  for (let n = 0; n < 12; n++) { // quadratic convergence: past full precision long before 12
    const c = (a - g) / 2
    const next = (a + g) / 2
    g = Math.sqrt(a * g); a = next; power *= 2
    sum += power * c * c
  }
  return Math.PI / (2 * a) * (1 - sum)
}
/** A quarter of the perimeter of the ellipse with semi-axes p ≥ q. */
const quarter = (p: number, q: number) => p * ellipticE(1 - (q / p) ** 2)
const chord = (shape: { a: number; b: number; c: number; }, kind: string, p: [number, number], q: [number, number]) => len(sub(surface(shape, kind, p), surface(shape, kind, q)))

describe('geodesics on a triaxial ellipsoid', () => {
  test('a sphere: the great circle of sphereDestination and sphereDistance', () => {
    const rand = random(11), R = 6371000, worst = {direct: 0, inverse: 0}
    for (const latitude of BOTH) {
      const body = triaxialEllipsoid({a: R, b: R, c: R, latitude}), shape = {a: R, b: R, c: R}
      for (let i = 0; i < 100; i++) {
        const p = [rand() * 360 - 180, rand() * 170 - 85], q = [rand() * 360 - 180, rand() * 170 - 85], az = rand() * 360 - 180, s = rand() * 1.9e7
        worst.direct = Math.max(worst.direct, chord(shape, latitude, triaxialGeodesicDirect(body, p as [number, number], az, s).position, sphereDestination(p as [number, number], az, s, R)))
        const inverse = triaxialGeodesicInverse(body, p as [number, number], (q as [number, number]))
        worst.inverse = Math.max(worst.inverse, Math.abs(inverse!.distance - sphereDistance(p as [number, number], (q as [number, number]), R)))
      }
    }
    console.log('sphere, metres:', JSON.stringify(worst))
    expect(worst.direct).toBeLessThan(1e-6)
    expect(worst.inverse).toBeLessThan(1e-5)
  })

  test('an oblate spheroid (WGS84): Karney\'s direct and inverse problems (the library\'s Ellipsoid), 120 random cases each', () => {
    const {a, f} = WGS84, E = new Ellipsoid(a, f), shape = {a, b: a, c: a * (1 - f)}
    const body = triaxialEllipsoid({...shape, latitude: 'planetographic'}), rand = random(13), worst = {position: 0, azimuth: 0, distance: 0, initial: 0}
    for (let i = 0; i < 120; i++) {
      const p = [rand() * 360 - 180, rand() * 170 - 85], az = rand() * 360 - 180, s = rand() * 1.95e7
      const k = E.direct(p as [number, number], az, s), t = triaxialGeodesicDirect(body, p as [number, number], az, s)
      worst.position = Math.max(worst.position, chord(shape, 'planetographic', k.position, t.position))
      worst.azimuth = Math.max(worst.azimuth, Math.abs(((t.finalAzimuth - k.finalBearing + 540) % 360) - 180))
      const q = [rand() * 360 - 180, rand() * 170 - 85], ki = E.inverse(p as [number, number], (q as [number, number])), ti = triaxialGeodesicInverse(body, p as [number, number], (q as [number, number]))
      expect(ti).not.toBeNull()
      worst.distance = Math.max(worst.distance, Math.abs(ti!.distance - ki.distance))
      worst.initial = Math.max(worst.initial, Math.abs(((ti!.initialAzimuth - ki.initialBearing + 540) % 360) - 180))
    }
    console.log('WGS84 against Karney:', JSON.stringify(worst))
    // Measured: positions 0.2 µm, azimuths 1e-11°, lengths 1 µm: the inverse found the shortest geodesic every time.
    expect(worst.position).toBeLessThan(1e-5)
    expect(worst.azimuth).toBeLessThan(1e-8)
    expect(worst.distance).toBeLessThan(1e-5)
    expect(worst.initial).toBeLessThan(1e-6)
  })

  test('the principal sections are geodesics: their quarter lengths a·E(1 − b²/a²) by the arithmetic-geometric mean', () => {
    let worst = 0
    for (const shape of [MIMAS, STRONG]) for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude}), {a, b, c} = shape
      // The equator (the a-b ellipse) from 0° E to 90° E, and on to 180° E.
      for (const [start, azimuth, distance, end, finalAzimuth] of [
        [[0, 0], 90, quarter(a, b), [90, 0], 90],
        [[0, 0], 90, 2 * quarter(a, b), [180, 0], 90],
        [[0, 0], -90, 4 * quarter(a, b), [0, 0], -90],
        // Over the pole in the a-c and b-c sections: from the equator to the opposite side.
        [[0, 0], 0, 2 * quarter(a, c), [180, 0], 180],
        [[90, 0], 0, 2 * quarter(b, c), [-90, 0], 180],
      ] as [[number, number], number, number, [number, number], number][]) {
        const t = triaxialGeodesicDirect(body, start, azimuth, distance)
        worst = Math.max(worst, chord(shape, latitude, t.position, end) / distance)
        expect(Math.abs(((t.finalAzimuth - finalAzimuth + 540) % 360) - 180)).toBeLessThan(1e-7)
      }
    }
    // Relative to the length: measured about 1e-14.
    expect(worst).toBeLessThan(1e-10)
  })

  test('Joachimsthal\'s invariant p·d (the distance of the tangent plane from the centre times the semi-diameter along the path) holds', () => {
    const rand = random(17)
    let worst = 0
    for (const shape of [MIMAS, STRONG]) for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude}), D = [1 / shape.a ** 2, 1 / shape.b ** 2, 1 / shape.c ** 2]
      const invariant = (at: [number, number], azimuth: number) => {
        // The tangent at a position and azimuth, from an independent frame: n̂ along the meridian, ê = n̂ × up.
        const x = surface(shape, latitude, at), up = gradient(shape, x), nHat = norm(groundOf(shape, latitude, at).north), eHat = cross(nHat, up)
        const t = [0, 1, 2].map(k => nHat[k] * Math.cos(azimuth * rad) + eHat[k] * Math.sin(azimuth * rad))
        const gx = x.map((v, k) => v * D[k]), p = 1 / len(gx), d = 1 / Math.sqrt(t.reduce((sum, v, k) => sum + v * v * D[k], 0))
        return p * d
      }
      for (let i = 0; i < 40; i++) {
        const start = [rand() * 360 - 180, rand() * 140 - 70], az = rand() * 360 - 180, s = rand() * 3 * shape.a
        const end = triaxialGeodesicDirect(body, start as [number, number], az, s)
        if (Math.abs(end.position[1]) > 85) continue
        worst = Math.max(worst, Math.abs(invariant(end.position, end.finalAzimuth) / invariant((start as [number, number]), az) - 1))
      }
    }
    // Measured about 1e-9; the frame here is made by differences of step 1e-3°.
    expect(worst).toBeLessThan(1e-7)
  })

  test('the inverse problem on a triaxial body: the geodesic found joins the points, both ways, with the same length', () => {
    const rand = random(19)
    let worstEnd = 0, worstSym = 0, nulls = 0, cases = 0
    for (const shape of [MIMAS, STRONG]) for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (let i = 0; i < 30; i++) {
        const p = [rand() * 360 - 180, rand() * 160 - 80], q = [rand() * 360 - 180, rand() * 160 - 80]
        const forth = triaxialGeodesicInverse(body, p as [number, number], (q as [number, number])), back = triaxialGeodesicInverse(body, q as [number, number], (p as [number, number]))
        cases++
        if (!forth || !back) {nulls++; continue}
        const end = triaxialGeodesicDirect(body, p as [number, number], forth.initialAzimuth, forth.distance)
        worstEnd = Math.max(worstEnd, chord(shape, latitude, end.position, (q as [number, number])))
        worstSym = Math.max(worstSym, Math.abs(forth.distance - back.distance) / forth.distance)
        expect(Math.abs(((back.initialAzimuth - forth.finalAzimuth + 360) % 360) - 180)).toBeLessThan(1e-5)
      }
    }
    console.log(`triaxial inverse: ${cases} pairs, ${nulls} without an answer; end within ${worstEnd} m, lengths both ways within ${worstSym} (relative)`)
    expect(nulls).toBeLessThan(cases / 10)
    expect(worstEnd).toBeLessThan(1e-5)
    // Both ways may find different geodesics only where more than one joins the points; none did here.
    expect(worstSym).toBeLessThan(1e-9)
  })

  test('no geodesic from a fan of 360 reaches b shorter than the one found (the 3:2:1 body, 8 pairs; an independent integrator)', () => {
    // Every shortest path is a geodesic from a, so a shorter one would leave a at some azimuth. Geodesics at every
    // degree, integrated here (velocity Verlet, projected), are watched for their closest approach to b: one
    // passing within ε of b more than 2ε sooner than the found length would show a shorter geodesic nearby.
    const shape = STRONG, D = [1 / shape.a ** 2, 1 / shape.b ** 2, 1 / shape.c ** 2], rand = random(23)
    let checked = 0
    for (const latitude of BOTH) {
      const body = triaxialEllipsoid({...shape, latitude})
      for (let i = 0; i < 4; i++) {
        const p = [rand() * 360 - 180, rand() * 140 - 70], q = [rand() * 360 - 180, rand() * 140 - 70], found = triaxialGeodesicInverse(body, p as [number, number], (q as [number, number]))
        if (!found) continue
        const x0 = surface(shape, latitude, p as [number, number]), pb = surface(shape, latitude, q as [number, number]), up = gradient(shape, x0)
        const nHat = norm(groundOf(shape, latitude, p as [number, number]).north), eHat = cross(nHat, up)
        const L = found.distance, h = L / 600, eps = 1.5 * L * rad
        for (let k = 0; k < 360; k++) {
          const az = k * rad
          let x = x0.slice(), v = [0, 1, 2].map(j => nHat[j] * Math.cos(az) + eHat[j] * Math.sin(az))
          const acc = (x: number[], v: number[]) => {const g = x.map((c: number, j: number) => c * D[j]), l = -(v[0] ** 2 * D[0] + v[1] ** 2 * D[1] + v[2] ** 2 * D[2]) / dot(g, g); return g.map((c: number) => c * l)}
          for (let n = 1; n * h < L - 2 * eps; n++) {
            const a0 = acc(x, v), vh = v.map((c, j) => c + a0[j] * h / 2)
            x = x.map((c, j) => c + vh[j] * h)
            x = x.map(c => c / Math.sqrt(x[0] ** 2 * D[0] + x[1] ** 2 * D[1] + x[2] ** 2 * D[2]))
            const a1 = acc(x, vh); v = vh.map((c, j) => c + a1[j] * h / 2)
            const nn = gradient(shape, x), dv = dot(v, nn); v = norm(v.map((c, j) => c - dv * nn[j]))
            expect(len(sub(x, pb)) > eps).toBe(true)
          }
        }
        checked++
      }
    }
    expect(checked).toBeGreaterThan(6)
  }, 120000)

  test('coincident points, poles, antipodes on a sphere and missing bodies', () => {
    const body = triaxialEllipsoid({...MIMAS, latitude: 'planetocentric'})
    expect(triaxialGeodesicInverse(body, [10, 20], [10, 20])).toEqual({distance: 0, initialAzimuth: 0, finalAzimuth: 0, shortest: true})
    expect(() => triaxialGeodesicDirect(body, [0, 90], 0, 1)).toThrow(RangeError)
    expect(() => triaxialGeodesicInverse(body, [0, 0], [0, -90])).toThrow(RangeError)
    expect(() => triaxialGeodesicDirect(undefined!, [0, 0], 0, 1)).toThrow(TypeError)
    // At the antipode of a sphere every direction is a shortest geodesic: an answer, if any, is half the circumference.
    const sphere = triaxialEllipsoid({a: 1e6, b: 1e6, c: 1e6, latitude: 'planetocentric'}), half = triaxialGeodesicInverse(sphere, [0, 0], [180, 0])
    if (half) expect(Math.abs(half.distance - Math.PI * 1e6)).toBeLessThan(1e-5)
    expect(Math.abs(triaxialGeodesicInverse(body, [0, 0], [10, 0])!.initialAzimuth)).toBeLessThanOrEqual(180)
  })
})

// An import that does not name the new functions carries none of them: dist, as a site's bundler meets it.
describe('the triaxial functions stay out of bundles that do not import them', () => {
  const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
  async function bundle(file: string, symbols: string[]) {
    const {mkdtempSync, rmSync, writeFileSync} = await import('node:fs'), {tmpdir} = await import('node:os'), {join} = await import('node:path')
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-triaxial-')), probe = join(work, 'probe.mjs')
    try {
      writeFileSync(probe, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, 'dist', file))}\n`)
      const result = await Bun.build({entrypoints: [probe], minify: true, target: 'browser', format: 'esm', external: ['d3-geo', 'd3-geo-projection']})
      return (await Promise.all(result.outputs.map(output => output.text()))).join('')
    } finally {rmSync(work, {recursive: true, force: true})}
  }
  test.each([
    ['guides.js', ['distortion'], 'nominal scale must be'],
    ['guides.js', ['localFrame', 'scaleBar', 'tissotIndicatrices'], 'nominal scale must be'],
    ['geodesy.js', ['Ellipsoid', 'sphereDistance', 'geodesicPolygonArea'], 'triaxialEllipsoid from /guides'],
    ['geodesy.js', ['Ellipsoid', 'WGS84'], 'triaxialEllipsoid from /guides'],
  ])('%s %p', async (file, symbols, word) => {
    expect(await bundle(file, symbols)).not.toContain(word)
    expect(await bundle(file, [...symbols, file === 'guides.js' ? 'triaxialDistortion' : 'triaxialGeodesicInverse'])).toContain(word)
  })
})
