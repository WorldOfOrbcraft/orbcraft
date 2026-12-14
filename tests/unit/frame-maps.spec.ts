import {describe, expect, test} from 'bun:test'
import {geoAzimuthalEqualArea, geoAzimuthalEqualAreaRaw, geoAzimuthalEquidistant, geoAzimuthalEquidistantRaw, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoEqualEarth, geoEqualEarthRaw, geoEquirectangular, geoEquirectangularRaw, geoGnomonic, geoGnomonicRaw, geoMercatorRaw, geoNaturalEarth1, geoNaturalEarth1Raw, geoOrthographic, geoOrthographicRaw, geoProjection, geoStereographic, geoStereographicRaw, geoTransverseMercator} from 'd3-geo'
import {geoAitoff, geoBromley, geoEckert4, geoEckert4Raw, geoHammer, geoMollweide, geoMollweideRaw, geoNaturalEarth2, geoRobinson, geoRobinsonRaw, geoSinusoidal, geoSinusoidalRaw, geoWinkel3} from 'd3-geo-projection'
import {beyondFrame, capOfPolygons, capOfUnits, capState, sphereView, thinFramed, unitsOf} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {AZIMUTHAL, FRAMES, PSEUDOCYLINDRICAL, drawn, pointsOf, runCorpus, same} from './frame-corpus.ts'

const RAD = Math.PI / 180
const framed = (projection: import('d3-geo').GeoProjection, width = 800, height = 500) => projection.translate([width / 2, height / 2]).clipExtent([[0, 0], [width, height]])
/** A ring round a point, clockwise on a map with north up. */
const ring = (lon: number, lat: number, radius: number, steps = 24) => {
  const points = []
  for (let k = 0; k < steps; k++) {
    const a = -k / steps * 2 * Math.PI
    points.push([lon + radius * Math.cos(a) / Math.cos(lat * RAD), lat + radius * Math.sin(a)])
  }
  points.push(points[0])
  return points
}
const lineOf = (coordinates: number[][]) => ({type: 'LineString' as const, coordinates})
/** A point `distance` degrees from `centre` in the direction `bearing`: degrees, clockwise from north. */
const offset = (centre: number[], bearing: number, distance: number) => {
  const lat1 = centre[1] * RAD, lon1 = centre[0] * RAD, b = bearing * RAD, d = distance * RAD
  const lat2 = Math.asin(Math.max(-1, Math.min(1, Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(b))))
  const lon2 = lon1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2))
  return [lon2 / RAD, lat2 / RAD]
}
/** A band round a point from one bearing on: an outer wall, then an inner wall back. */
const band = (centre: number[], radius: number, width: number, from: number, sweep: number, outer: number, inner: number) => {
  const points = []
  for (let i = 0; i <= outer; i++) points.push(offset(centre, from + sweep * i / outer, radius))
  for (let i = 0; i <= inner; i++) points.push(offset(centre, from + sweep * (1 - i / inner), Math.max(radius * 0.02, radius - width)))
  return [...points, points[0]]
}
/** A cap of the given centre and angular radius, in degrees. */
const capAt = (lon: number, lat: number, radius: number) => {
  const c = Math.cos(lat * RAD), r = radius * RAD
  return Float64Array.of(c * Math.cos(lon * RAD), c * Math.sin(lon * RAD), Math.sin(lat * RAD), r, Math.cos(r), Math.sin(r))
}

describe('maps whose formula is known', () => {
  test('thirteen maps are known by what they do, however the sphere is turned', () => {
    for (const [name, make] of Object.entries({...PSEUDOCYLINDRICAL, ...AZIMUTHAL})) {
      for (const rotate of [[0, 0, 0], [-100, 0, 0], [40, -30, 0], [170, 25, 60]] as ([number, number] | [number, number, number])[]) {
        const frame = sphereView(framed(make().rotate(rotate).scale(900)))?.frame
        expect([name, frame?.cylindrical]).toEqual([name, name in PSEUDOCYLINDRICAL])
      }
    }
    // A projection made from the formula itself is the map too.
    expect(sphereView(framed(geoProjection(geoEqualEarthRaw).scale(900)))!.frame!.raw).toBe(geoEqualEarthRaw)
  })

  test('and no other: turned on the canvas, mirrored, made with other parameters, or another map', () => {
    const others = [
      geoEqualEarth().angle(1e-4), geoNaturalEarth1().reflectX(true), geoMollweide().reflectY(true), geoStereographic().angle(-1e-4),
      geoTransverseMercator(), geoConicEqualArea(), geoConicConformal().parallels([30, 60]), geoConicEquidistant(),
      geoWinkel3().reflectX(true), geoAitoff(), geoHammer(), geoBromley(), geoNaturalEarth2(),
      // An azimuthal map without its clip circle, and a gnomonic one whose circle reaches a quarter turn.
      geoStereographic().clipAngle(null), geoAzimuthalEqualArea().clipAngle(null), geoGnomonic().clipAngle(90), geoGnomonic().clipAngle(120),
      // Another scale of y than of x, and the formula of one map under another.
      geoProjection((x, y) => { const [a, b] = geoEqualEarthRaw(x, y); return [a, b * 1.0000001] }),
      geoProjection((x, y) => geoMollweideRaw(x * 1.0000001, y)),
    ]
    for (const projection of others) expect(sphereView(framed(projection.rotate([-30, 10]).scale(900)))?.frame ?? null).toBeNull()
  })

  test('the formulae do as the frame takes them to: y rises with latitude, x is longitude times f, f falls away from the equator, s falls with x', () => {
    // The formulas of the thirteen frames of 0.15.3, and every map d3 and d3-geo-projection make of these, sampled every
    // 0.0045 arc seconds or so. The monotone Winkel tripel is sampled in frame-monotone.spec.ts.
    const frames = Object.values(FRAMES).filter(frame => frame.shape !== 'monotone')
    expect(frames.length).toBe(13)
    const pseudo = [...frames.filter(frame => frame.shape === 'pseudocylindrical').map(frame => frame.raw), geoSinusoidalRaw, geoMollweideRaw, geoEckert4Raw, geoRobinsonRaw]
    expect(pseudo.length).toBe(12)
    for (const raw of pseudo) {
      let f0 = 0, g0 = -Infinity, bad = 0
      for (let i = -400000; i <= 400000; i++) {
        const phi = i / 400000 * (Math.PI / 2 - 1e-4), f = raw(1, phi)[0], g = raw(0, phi)[1]
        // f rises to the equator and falls after it, and is the same either side of it; y rises throughout.
        if ((i <= 0 ? f < f0 : f > f0) || !(g > g0) || raw(1, -phi)[0] !== f) bad++
        f0 = f; g0 = g
        if (i % 97 === 0) {
          const [x, y] = raw(-2.7, phi)
          if (Math.abs(x + 2.7 * f) > 1e-15 * Math.abs(x) || y !== g) bad++
        }
      }
      expect(bad).toBe(0)
    }
    // The orthographic frame is d3's formula; those of the four azimuthal maps of the catalogue are the library's own,
    // written on geoProjection (src/projections/azimuthal.ts), and give d3's numbers to the bit.
    const framed4 = frames.filter(frame => frame.shape === 'azimuthal').map(frame => frame.raw)
    const d3s = [geoOrthographicRaw, geoStereographicRaw, geoAzimuthalEqualAreaRaw, geoAzimuthalEquidistantRaw, geoGnomonicRaw]
    expect(framed4[0]).toBe(geoOrthographicRaw)
    for (const [i, raw] of framed4.entries()) {
      let differ = 0
      for (let j = 0; j < 20000; j++) {
        const lambda = (j * 0.61803398875 % 1 * 2 - 1) * Math.PI, phi = (j * 0.7548776662 % 1 * 2 - 1) * Math.PI / 2
        const [a, b] = raw(lambda, phi), [c, d] = d3s[i](lambda, phi)
        if (!Object.is(a, c) || !Object.is(b, d)) differ++
      }
      expect([i, differ]).toEqual([i, 0])
    }
    const gnomonics = new Set([geoGnomonicRaw, framed4[4]])
    const azimuthal = [...framed4, ...d3s.slice(1)]
    for (const raw of azimuthal) {
      let s0 = 0, bad = 0
      for (let i = 1; i <= 200000; i++) {
        // From the middle of the map out to 179.9 degrees (the gnomonic map to 89.9).
        const c = i / 200000 * (gnomonics.has(raw) ? 89.9 : 179.9) * RAD, [x, y] = raw(c, 0), s = x / Math.sin(c)
        if (s < s0 * (1 - 1e-12) || y !== 0) bad++
        s0 = s
        // Off the equator: s times the turned y and z.
        const [u, v] = raw(c, 0.3), X = Math.cos(0.3) * Math.cos(c), d = Math.acos(X), k = raw(d, 0)[0] / Math.sin(d)
        if (Math.abs(u - k * Math.cos(0.3) * Math.sin(c)) > 1e-12 * Math.max(1, Math.abs(u)) || Math.abs(v - k * Math.sin(0.3)) > 1e-12 * Math.max(1, Math.abs(v))) bad++
      }
      expect(bad).toBe(0)
    }
  })

  test('the sides of the rectangle in units of the scale', () => {
    const frame = sphereView(framed(geoEqualEarth().rotate([-10, -30]).scale(1000), 390, 700))!.frame
    // Each a thousandth of a pixel wider, and a billionth of the scale: a point counts as beyond a side only when it lies clear of it by that much.
    expect(frame!.right).toBeCloseTo(195.001001 / 1000, 12)
    expect(frame!.left).toBeCloseTo(-195.001001 / 1000, 12)
    expect(frame!.top).toBeCloseTo(350.001001 / 1000, 12)
    expect(frame!.bottom).toBeCloseTo(-350.001001 / 1000, 12)
    // The stereographic map reaches a millionth of a radian beyond its clip circle of 142 degrees.
    expect(Math.acos(sphereView(framed(geoStereographic().scale(1000)))!.frame!.reach) / RAD).toBeCloseTo(142 + 1e-6 / RAD, 6)
  })
})

describe('what a frame tells of a cap', () => {
  const cap = (lon: number, lat: number, radius: number) => capOfPolygons([[ring(lon, lat, radius)]])
  test('beyond a side of an Equal Earth map: the bounds hold over the whole cap', () => {
    // Centred on 0, 0 at 1000 pixels a unit: the right side is 400 pixels out, at x 0.4, and the top at y 2.5.
    const frame = sphereView(framed(geoEqualEarth().scale(1000), 800, 5000))!.frame, f = (lat: number) => geoEqualEarthRaw(1, lat * RAD)[0]
    // A cap on the equator whose western edge lies just beyond the side.
    const edge = 0.4 / f(0) / RAD
    expect(beyondFrame(frame!, cap(edge + 1.1, 0, 1)!)).toBe(true)
    expect(beyondFrame(frame!, cap(edge + 0.99, 0, 1)!)).toBe(false)
    // At 60 degrees north f is smaller, so the side lies farther east in longitude; the cap's southern edge, where f is largest, decides.
    const north = 0.4 / f(59) / RAD
    expect(beyondFrame(frame!, cap(north + 1 / Math.cos(60 * RAD) + 1, 60, 1)!)).toBe(true)
    expect(beyondFrame(frame!, cap(north + 1 / Math.cos(60 * RAD) - 0.6, 60, 1)!)).toBe(false)
    // West of the middle and across it: the sign of the longitude chooses the bound.
    expect(beyondFrame(frame!, cap(-edge - 1.1, 0, 1)!)).toBe(true)
    expect(beyondFrame(frame!, cap(-edge - 0.99, 0, 1)!)).toBe(false)
    expect(beyondFrame(frame!, cap(0, 0, 30)!)).toBe(false)
    // Above and below: y of the southernmost and the northernmost latitude.
    const top = Math.asin(Math.sqrt(3) / 2 * Math.sin(0)) // y rises from 0 at the equator
    expect(top).toBe(0)
    const yOf = (lat: number) => geoEqualEarthRaw(0, lat * RAD)[1]
    let north0 = 0
    const tight = sphereView(framed(geoEqualEarth().scale(1000)))!.frame
    while (yOf(north0) < 0.25) north0 += 0.001
    expect(beyondFrame(tight!, cap(0, north0 + 1.1, 1)!)).toBe(true)
    expect(beyondFrame(tight!, cap(0, north0 + 0.99, 1)!)).toBe(false)
    expect(beyondFrame(tight!, cap(0, -north0 - 1.1, 1)!)).toBe(true)
    expect(beyondFrame(tight!, cap(0, -north0 - 0.99, 1)!)).toBe(false)
  })

  test('a cap that reaches the cut of the map or comes near a pole is never beyond', () => {
    const frame = sphereView(framed(geoEqualEarth().scale(1000)))!.frame
    expect(beyondFrame(frame!, cap(178, 0, 1)!)).toBe(true)
    expect(beyondFrame(frame!, cap(179.5, 0, 1)!)).toBe(false)
    // Far beyond the top, but around the pole.
    expect(beyondFrame(frame!, capOfUnits(Float64Array.of(0, 0, 1, 1e-5, 0, 1 - 5e-11), 2)!)).toBe(false)
  })

  test('an azimuthal map: s is taken largest at the far edge of the cap and no farther than the clip circle', () => {
    // A stereographic map of 1000 pixels a unit: x = tan(c / 2) along the equator; the right side at x 0.4.
    const frame = sphereView(framed(geoStereographic().scale(1000), 800, 5000))!.frame
    const edge = 2 * Math.atan(0.4) / RAD
    expect(beyondFrame(frame!, cap(edge + 1.1, 0, 1)!)).toBe(true)
    expect(beyondFrame(frame!, cap(edge + 0.99, 0, 1)!)).toBe(false)
    expect(beyondFrame(frame!, cap(-edge - 1.1, 0, 1)!)).toBe(true)
    const low = sphereView(framed(geoStereographic().scale(1000)))!.frame, up = 2 * Math.atan(0.25) / RAD
    expect(beyondFrame(low!, cap(0, up + 1.1, 1)!)).toBe(true)
    expect(beyondFrame(low!, cap(0, up + 0.99, 1)!)).toBe(false)
    // A gnomonic map under its circle of 60 degrees: a cap that reaches beyond it is bounded by s at the circle.
    // At 1000 pixels a unit the right side lies at x 0.4, which the gnomonic map puts at 21.8 degrees.
    const gnomonic = sphereView(framed(geoGnomonic().scale(1000)))!.frame
    expect(Math.acos(gnomonic!.reach) / RAD).toBeCloseTo(60 + 1e-6 / RAD, 6)
    expect(beyondFrame(gnomonic!, cap(-70, 0, 30)!)).toBe(true)
    expect(beyondFrame(gnomonic!, cap(45, 0, 30)!)).toBe(false)
    expect(beyondFrame(gnomonic!, cap(80, 0, 30)!)).toBe(true)
  })
})

describe('what a frame tells of a cap, to the last digits and over the whole cap', () => {
  test('on an equirectangular map the bound is the cap itself: a ten-millionth inside the side is not beyond it', () => {
    // 400 pixels a radian and the right side 400 pixels out: x 1 (and a little room) at longitude 1 radian.
    const frame = sphereView(framed(geoEquirectangular().scale(400)))!.frame
    for (const r of [0.5, 3, 20]) {
      const lon = (frame!.right - 3e-7) / RAD + r
      expect(beyondFrame(frame!, capAt(lon, 0, r))).toBe(false)
      expect(beyondFrame(frame!, capAt(lon + 1e-6 / RAD, 0, r))).toBe(true)
      expect(beyondFrame(frame!, capAt(-lon, 0, r))).toBe(false)
      expect(beyondFrame(frame!, capAt(-lon - 1e-6 / RAD, 0, r))).toBe(true)
    }
  })

  test('far from the equator f is taken at the latitude of the cap nearest the equator', () => {
    // A sinusoidal map showing x from 0.95 to 1.75 and y from 0.7 to 1.2. The cap round 100 east, 70 north, of 15
    // degrees reaches 55 north at 100 east, where x is 1.745 cos 55 = 1.0: inside the rectangle.
    const projection = geoSinusoidal().scale(1000).translate([-950, 1200]).clipExtent([[0, 0], [800, 500]]), frame = sphereView(projection)!.frame
    expect(projection([100, 55])![0]).toBeGreaterThan(0)
    expect(beyondFrame(frame!, capAt(100, 70, 15))).toBe(false)
    expect(beyondFrame(frame!, capAt(40, 70, 15))).toBe(true)
  })

  test('an azimuthal map off its middle: s is taken as large as the clip circle allows', () => {
    // The canvas shows x from 1.6 to 2.4: tan(c / 2) is 1.6 at 116 degrees from the middle.
    const frame = sphereView(geoStereographic().scale(1000).translate([-1600, 250]).clipExtent([[0, 0], [800, 500]]))!.frame
    expect(frame!.left).toBeCloseTo(1.6, 5)
    expect(beyondFrame(frame!, capAt(95, 0, 15))).toBe(true)
    expect(beyondFrame(frame!, capAt(105, 0, 15))).toBe(false)
  })

  test('on seeded views of every map, no point of a cap beyond a side is drawn into the rectangle', () => {
    let s = 77
    const random = () => {s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296}
    let beyond = 0, wrong = 0
    const makers = Object.entries({...PSEUDOCYLINDRICAL, ...AZIMUTHAL})
    for (let v = 0; v < 260; v++) {
      const [name, make] = makers[v % makers.length], azimuthal = name in AZIMUTHAL
      const lon = random() * 360 - 180, lat = random() * 140 - 70, w = 300 + random() * 600, h = 300 + random() * 600
      const projection = make().rotate([-lon, azimuthal || random() < 0.3 ? -lat : 0, random() < 0.2 ? random() * 90 : 0]).scale(100 * 2 ** (random() * 6))
        .translate([w / 2 + (random() - 0.5) * w * 2, h / 2 + (random() - 0.5) * h * 2]).clipExtent([[0, 0], [w, h]])
      if (azimuthal && random() < 0.5) projection.clipAngle(name === 'geoGnomonic' ? 30 + random() * 55 : 40 + random() * 130)
      const view = sphereView(projection), frame = view?.frame
      expect(frame).toBeTruthy()
      const angle = projection.clipAngle() || 180, rotation = projection.rotate(), turnedCentre = [-rotation[0], -rotation[1]]
      for (let c = 0; c < 40; c++) {
        const centre = [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD], radius = 10 ** (random() * 2.4 - 1.4)
        const cap = capAt(centre[0], centre[1], radius)
        if (!beyondFrame(frame!, cap)) continue
        beyond++
        // Points all over the cap and on its edge; of an azimuthal map only those its clip circle passes.
        for (let k = 0; k < 300; k++) {
          const point = offset(centre, random() * 360, radius * (k < 100 ? 1 : Math.sqrt(random())))
          if (Math.abs(point[1]) > 89.99) continue
          if (azimuthal) {
            const a = point[1] * RAD, b = turnedCentre[1] * RAD
            if (Math.acos(Math.max(-1, Math.min(1, Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((point[0] - turnedCentre[0]) * RAD)))) / RAD > angle) continue
          }
          const at = projection(point as [number, number])
          if (at && at[0] > 0 && at[0] < w && at[1] > 0 && at[1] < h) wrong++
        }
      }
    }
    expect(wrong).toBe(0)
    expect(beyond).toBeGreaterThan(3000)
  })
})

describe('rings thinned against a frame', () => {
  test('a run of ring points beyond one side becomes its two ends, and d3 draws the same', () => {
    // An Equal Earth map without sides: precision(0).
    const projection = framed(geoEqualEarth().rotate([-10, -20]).scale(700).precision(0), 390, 700), view = sphereView(projection)
    expect(view!.sides).toBeNull()
    const big = [ring(40, 0, 25, 2000)], shape = capOfPolygons([big])
    expect(capState(view!, shape!)).toBe(4)
    const left = thinFramed([big], [big.map(r => unitsOf(r, true))], view!.frame!)
    expect(left).not.toEqual([big])
    expect(pointsOf({type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]})).toBeLessThan(1000)
    expect(same(drawn(projection, {type: 'Polygon', coordinates: big}), drawn(projection, {type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]}))).toBe(true)
    // So does viewGeometry, and the input is as it was.
    const viewed = viewGeometry(projection)({type: 'Polygon', coordinates: big})
    expect(pointsOf(viewed)).toBe(pointsOf({type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]}))
    expect(big[0].length).toBe(2001)
  })

  test('under a clip circle too, where d3 keeps or leaves out the points it did (0.15.9, #9), and the views draw the same', () => {
    // A ring of 2000 points inside the circle, and one that crosses it, which is given whole.
    const big = [ring(40, 0, 25, 2000)], shape = capOfPolygons([big]), across = [ring(40, 0, 70, 2000)]
    // With points that d3 takes for the one before them at the ends of runs and in between.
    const tight = [[...big[0].slice(0, 1500).flatMap((p, i) => i % 97 === 0 ? [p, [p[0] + 3e-5, p[1]]] : [p]), ...big[0].slice(1500)]]
    for (const make of [() => geoEqualEarth().clipAngle(120), () => geoStereographic(), () => geoAzimuthalEqualArea().clipAngle(100), () => geoOrthographic()]) {
      const projection = framed(make().rotate([-10, -20]).scale(700).precision(0), 390, 700), view = sphereView(projection)
      expect(view!.sides).toBeNull()
      expect(capState(view!, shape!)).toBe(4)
      const inView = viewGeometry(projection)
      for (const rings of [big, tight]) {
        const left = inView({type: 'Polygon', coordinates: rings})
        // 456 to 1112 of 2001 or 2017 points left; with the points d3 takes for the one before, sixteen more.
        expect(pointsOf(left)).toBeLessThan(0.6 * pointsOf({type: 'Polygon', coordinates: rings}))
        expect(same(drawn(projection, {type: 'Polygon', coordinates: rings}), drawn(projection, left))).toBe(true)
      }
      expect(capState(view!, capOfPolygons([across])!)).toBe(1)
      expect(inView({type: 'Polygon', coordinates: across})!.coordinates).toBe(across)
    }
  })

  test('under a clip circle a run does not end at a point d3 takes for the one before it', () => {
    // Points 0 to 32 beyond the right side, the last two of them a hundred-thousandth of a degree apart, point 33 in
    // the view: a run from 0 would end at 32, which d3 leaves out after 31, and the edge into the view would start
    // from 32 instead of 31.
    const w = 390, h = 700, projection = framed(geoOrthographic().rotate([-10, -20]).scale(700).precision(0), w, h), view = sphereView(projection)
    const at = (x: number, y: number) => projection.invert!([x, y])!
    const ringOf = (last: (p: [number, number]) => [number, number]) => {
      const points = []
      for (let i = 0; i < 32; i++) points.push(at(w + 150 + (i % 2) * 10, 300 + i * 2))
      points.push(last(points[31]))
      for (let i = 0; i < 40; i++) points.push(at(w - 60 - i * 3, 600 - i * 12))
      return [[...points, points[0]]]
    }
    const inView = viewGeometry(projection)
    // Point 32 a hundred-thousandth of a degree from 31: the run is not taken, and the ring goes as it is.
    const tight = ringOf(p => [p[0] + 1e-5, p[1]]), loose = ringOf(() => at(w + 155, 370))
    expect(capOfPolygons([tight])).not.toBeNull()
    expect(capState(view!, capOfPolygons([tight])!)).toBe(4)
    expect(inView({type: 'Polygon', coordinates: tight})!.coordinates).toBe(tight)
    // Point 32 clear of 31: the run from 0 to 32 becomes its two ends.
    const left = inView({type: 'Polygon', coordinates: loose})
    expect(pointsOf(left)).toBe(pointsOf({type: 'Polygon', coordinates: loose}) - 31)
    expect(same(drawn(projection, {type: 'Polygon', coordinates: loose}), drawn(projection, left))).toBe(true)
  })

  test('never round a pole, across the cut or under a frame that is not known', () => {
    const big = [ring(40, 0, 25, 2000)], shape = capOfPolygons([big])
    expect(capState(sphereView(framed(geoEqualEarth().rotate([-10, -20]).angle(1e-4).scale(700).precision(0), 390, 700)) ?? ({marks: new Float64Array(0), seam: null, frame: null} as import('../../src/overlays/caps').SphereView), shape!)).not.toBe(4)
    // Within ten degrees of a pole of the turned sphere.
    const polar = [ring(10, 79, 4, 2000)], near = sphereView(framed(geoEqualEarth().rotate([-10, 0]).center([0, 75]).scale(700).precision(0), 390, 700))
    expect(capState(near!, capOfPolygons([polar])!)).toBe(1)
    expect(capState(near!, capOfPolygons([[ring(10, 70, 4, 2000)]])!)).toBe(4)
  })

  test('a polygon whose rings would lose their balance is given whole', () => {
    // A band most of the way round a point east of the view, open towards it: an outer wall of many points and an
    // inner wall of three edges. Beyond the view the outer wall would become arcs across the band, and what is left
    // would enclose its area the other way round.
    const projection = geoEqualEarth().rotate([-100, 0]).scale(2000).translate([400, 250]).clipExtent([[0, 0], [800, 500]]).precision(0)
    const view = sphereView(projection)
    const turnedOver = [band([115.8, 0], 3, 0.5, 290, 320, 400, 3)], units = [turnedOver.map(r => unitsOf(r, true))]
    expect(capState(view!, capOfPolygons([turnedOver])!)).toBe(4)
    expect(thinFramed([turnedOver], units, view!.frame!)[0]).toBe(turnedOver)
    // With as many points on both walls, both become arcs: the band keeps its balance and most of its points go.
    const kept = [band([115.8, 0], 3, 0.5, 290, 320, 400, 400)]
    const left = thinFramed([kept], [kept.map(r => unitsOf(r, true))], view!.frame!)
    expect(pointsOf({type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]})).toBeLessThan(pointsOf({type: 'Polygon', coordinates: kept}) / 3)
    expect(same(drawn(projection, {type: 'Polygon', coordinates: kept}), drawn(projection, {type: 'MultiPolygon', coordinates: left as GeoJSON.Position[][][]}))).toBe(true)
  })
})

describe('seeded views of the thirteen maps', () => {
  test('d3 draws the same of what is left, command for command', () => {
    const wrong: unknown[] = []
    const stats = runCorpus({views: 650, seed: 20261210, onWrong: ({name}) => wrong.push(name)})
    expect(wrong).toEqual([])
    expect(stats.framed).toBe(650)
    expect([stats.lines, stats.polygons]).toEqual([5200, 2600])
    // About half the lines go altogether, and a third of the polygons; a fifth of the polygons are thinned.
    expect(stats.gone).toBeGreaterThan(2000)
    expect(stats.left).toBeGreaterThan(800)
    expect(stats.thinned).toBeGreaterThan(400)
    expect(stats.given / stats.all).toBeLessThan(0.45)
  })

  test('on an Equal Earth map as Evo draws it, a line round the world', () => {
    const evo = (zoom: number) => geoEqualEarth().rotate([-10, -30, 0]).scale(256 * 2 ** zoom / 5.413259967393).translate([195, 350]).precision(0.7).clipExtent([[0, 0], [390, 700]])
    const round = lineOf(Array.from({length: 12001}, (_, i) => [i / 12000 * 360 - 180, 20 * Math.sin(i / 12000 * 2 * Math.PI * 7)]))
    for (const [zoom, most] of [[2, 9500], [4, 250], [6, 0]]) {
      const projection = evo(zoom), left = viewGeometry(projection)(round)
      expect(same(drawn(projection, round), drawn(projection, left))).toBe(true)
      expect(pointsOf(left)).toBeLessThanOrEqual(most)
    }
  })
})
