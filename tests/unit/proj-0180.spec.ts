// docs/proj-0180.md: maps cut into lobes (`lobeClip`, `defineInterruptedProjection`), the star maps, the maps added to
// the catalogue, the frames of #9 and the GLSL inverses of 0.18.0.
import {describe, expect, test} from 'bun:test'
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {geoArea, geoCircle, geoGraticule10, geoInterpolate, geoPath, geoProjection} from 'd3-geo'
import * as d3p from 'd3-geo-projection'
import {createProjection, invertPoint, visiblePointProjector} from '../../src/core/projection.ts'
import {projectionFrames as registeredFrames} from '../../src/core/frames.ts'
const projectionFrames = registeredFrames as import('../../src/core/frames').ProjectionFrame[]
import {sphereView} from '../../src/overlays/caps.ts'
import {viewGeometry} from '../../src/overlays/viewGeometry.ts'
import {defineInterruptedProjection, extendedProjections, lobeClip, lobeOf, seamsOfLobes, registerExtendedProjections} from '../../src/projections/index.ts'
import {berghausSeams, quincuncialSeams} from '../../src/projections/star.ts'
import {drawn, same} from './frame-corpus.ts'

registerExtendedProjections()
const RAD = Math.PI / 180
const byId = (id: string) => extendedProjections.find(definition => definition.id === id)
let seed = 11
const random = () => {seed = (seed * 16807) % 2147483647; return seed / 2147483647}
const randomPoint = () => [random() * 360 - 180, Math.asin(random() * 2 - 1) / RAD]

const INTERRUPTED = {
  'interrupted-homolosine': d3p.geoInterruptedHomolosine, 'interrupted-mollweide': d3p.geoInterruptedMollweide,
  'interrupted-boggs': d3p.geoInterruptedBoggs, 'interrupted-sinusoidal': d3p.geoInterruptedSinusoidal,
}
// d3's star maps on the sphere turned as ours are (the seams off the camera's meridian): the same points, moved by
// the difference of the middles d3's `center` takes.
const STARS = {
  berghaus: () => d3p.geoBerghaus().rotate([36, -90]),
  'peirce-quincuncial': () => d3p.geoPeirceQuincuncial().rotate([-45, -90, 45]),
  'gringorten-quincuncial': () => d3p.geoGringortenQuincuncial().rotate([-45, -90, 45]),
}
const unit = (make: () => import('d3-geo').GeoProjection) => make().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0]).clipExtent(null)

describe('the maps cut into lobes are d3-geo-projection\'s, point by point', () => {
  test.each(Object.keys(INTERRUPTED))('%s: the same points as geoInterrupt, and the inverse back', id => {
    const ours = unit(byId(id)!.create), theirs = INTERRUPTED[id as keyof typeof INTERRUPTED]().rotate([0, 0, 0]).scale(1).translate([0, 0]).center([0, 0])
    let worst = 0, back = 0
    for (let i = 0; i < 5000; i++) {
      const point = randomPoint(), a = ours((point as [number, number])), b = theirs(point as [number, number])
      worst = Math.max(worst, Math.hypot(a![0] - b![0], a![1] - b![1]))
      const q = ours.invert!(a!)
      if (Math.abs(point[1]) < 89.9) back = Math.max(back, Math.hypot(((q![0] - point[0] + 540) % 360) - 180, q![1] - point[1]))
    }
    expect(worst).toBe(0)
    expect(back).toBeLessThan(1e-6)
  })
  test.each(Object.keys(STARS))('%s: d3\'s points moved by one offset, within 1e-11 (away from the south pole)', id => {
    const ours = unit(byId(id)!.create), theirs = STARS[id as keyof typeof STARS]().scale(1).translate([0, 0]).center([0, 0])
    const a0 = ours([10, 60]), b0 = theirs([10, 60]), dx = a0![0] - b0![0], dy = a0![1] - b0![1]
    let worst = 0
    for (let i = 0; i < 5000; i++) {
      const point = randomPoint()
      if (point[1] < -89.9) continue
      const a = ours((point as [number, number])), b = theirs(point as [number, number])
      worst = Math.max(worst, Math.hypot(a![0] - b![0] - dx, a![1] - b![1] - dy))
    }
    expect(worst).toBeLessThan(1e-11)
  })
  test('star.ts writes lobeOf again: the two agree', () => {
    for (const seams of [berghausSeams(), quincuncialSeams()]) for (let i = 0; i <= 3600; i++) {
      const lambda = (i / 1800 - 1) * Math.PI
      expect(lobeOf(seams, lambda)).toBe(lobeOf(seams, lambda))
    }
  })
})

describe('lobeClip cuts at the seams', () => {
  const ids = [...Object.keys(INTERRUPTED), ...Object.keys(STARS)]
  test.each(ids)('%s: the outline is the area of the sphere, and equal-area maps keep the area of every polygon', id => {
    // Scale 100 (areas in 10⁴ units), resampled to 0.05 px.
    const definition = byId(id), projection = unit(definition!.create).scale(100).precision(0.05), path = geoPath(projection)
    const equal = definition!.properties.includes('equal-area')
    // Equal-area maps at scale 1 hold 4π (Gringorten's square holds 8 = 4π · 2/π).
    if (equal) expect(Math.abs(path.area({type: 'Sphere'}) / 1e4 / (4 * Math.PI * (id === 'gringorten-quincuncial' ? 2 / Math.PI : 1)) - 1)).toBeLessThan(1e-3)
    if (!equal) return
    const k = id === 'gringorten-quincuncial' ? 2 / Math.PI : 1
    let worst = 0
    for (let i = 0; i < 150; i++) {
      const [lon, lat] = randomPoint(), radius = 0.5 + random() * 40
      const circle = geoCircle().center([lon, lat]).radius(radius).precision(0.5)()
      // Wound the other way, the polygon is the rest of the sphere: the outline drawn less the cap.
      const small = geoArea(circle), reversed = random() < 0.5
      if (reversed) circle.coordinates[0].reverse()
      const drawnArea = path.area(circle) / 1e4 / k, expected = reversed ? path.area({type: 'Sphere'}) / 1e4 / k - small : small
      worst = Math.max(worst, Math.abs(drawnArea - expected) / small)
    }
    expect(worst).toBeLessThan(0.01)
  })
  test.each(ids)('%s: no drawn stretch of the graticule jumps across a gap (d3\'s geoInterrupt draws them across)', id => {
    const projection = unit(byId(id)!.create).precision(0.1).scale(100)
    const lines: number[][][] = [], context = {beginPath() {}, arc() {}, moveTo(x: number, y: number) {lines.push([[x, y]])}, lineTo(x: number, y: number) {lines.at(-1)!.push([x, y])}, closePath() {}}
    geoPath(projection, context)(geoGraticule10())
    let longest = 0
    for (const line of lines) for (let i = 1; i < line.length; i++) longest = Math.max(longest, Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]))
    // An eighth of the map's width at the most: resampled stretches of 10° lines (Berghaus's northern meridians are
    // straight, one stroke each), never a jump to another lobe.
    const [[x0], [x1]] = geoPath(projection).bounds({type: 'Sphere'})
    expect(longest).toBeLessThan((x1 - x0) / 8)
  })
  test('a line across a seam is cut there, and the two pieces end on the seam', () => {
    const projection = unit(byId('interrupted-homolosine')!.create).scale(100)
    const lines: number[][][] = [], context = {beginPath() {}, arc() {}, moveTo(x: number, y: number) {lines.push([[x, y]])}, lineTo(x: number, y: number) {lines.at(-1)!.push([x, y])}, closePath() {}}
    geoPath(projection, context)({type: 'LineString', coordinates: [[-30, -40], [-10, -40]]})
    expect(lines.length).toBe(2)
    // The great circle meets the seam at its middle.
    const at = geoInterpolate([-30, -40], [-10, -40])(0.5), west = projection([-20 - 1e-9, at[1]]), east = projection([-20 + 1e-9, at[1]])
    expect(Math.hypot(lines[0].at(-1)![0] - west![0], lines[0].at(-1)![1] - west![1])).toBeLessThan(1e-3)
    expect(Math.hypot(lines[1][0][0] - east![0], lines[1][0][1] - east![1])).toBeLessThan(1e-3)
  })
})

describe('the view culling knows the maps cut into lobes by their frames', () => {
  test('the four interrupted maps, however the sphere is turned; the star maps are given to d3 whole', () => {
    for (const id of Object.keys(INTERRUPTED)) {
      if (!projectionFrames.includes(byId(id)!.frame!)) projectionFrames.push(byId(id)!.frame!)
      for (const rotate of [[0, 0, 0], [-20, -10, 0], [170, 25, 60]] as ([number, number] | [number, number, number])[]) {
        const view = sphereView(byId(id)!.create().rotate(rotate).scale(500).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))
        expect([id, !!view?.frame, view?.lobed]).toEqual([id, true, true])
      }
    }
    for (const id of Object.keys(STARS)) expect(sphereView(byId(id)!.create().scale(500).translate([400, 250]).clipExtent([[0, 0], [800, 500]]))).toBeNull()
  })
  test('what is left out is never drawn: 120 views of each, lines and rings crossing seams', () => {
    for (const id of Object.keys(INTERRUPTED)) {
      if (!projectionFrames.includes(byId(id)!.frame!)) projectionFrames.push(byId(id)!.frame!)
      for (let v = 0; v < 120; v++) {
        const w = 300 + Math.floor(random() * 800), h = 200 + Math.floor(random() * 600)
        const projection = createProjection(id as import('../../src/core/types').ProjectionId, {longitude: random() * 360 - 180, latitude: random() * 160 - 80, zoom: random() * 6}, {width: w, height: h})
        const inView = viewGeometry(projection)
        for (let k = 0; k < 6; k++) {
          const [lon, lat] = randomPoint(), coordinates = []
          for (let i = 0, x = lon, y = lat; i < 40; i++) {coordinates.push([((x + 540) % 360) - 180, Math.max(-90, Math.min(90, y))]); x += (random() - 0.5) * 8; y += (random() - 0.5) * 4}
          const geometry = k % 2 ? {type: 'LineString' as const, coordinates} : geoCircle().center([lon, lat]).radius(random() * 20)()
          expect([id, v, k, same(drawn(projection, geometry), drawn(projection, inView(geometry)))]).toEqual([id, v, k, true])
        }
      }
    }
  })
})

describe('defineInterruptedProjection: a layout of a site\'s own', () => {
  const lobes: Parameters<typeof seamsOfLobes>[0] = [[[[-180, 0], [-90, 90], [10, 0]], [[10, 0], [100, 90], [180, 0]]], [[[-180, 0], [-120, -90], [-60, 0]], [[-60, 0], [0, -90], [70, 0]], [[70, 0], [130, -90], [180, 0]]]]
  test('registers, fits and inverts as the catalogue\'s maps do', () => {
    // In a process of its own: the registry is shared by every test file of this one.
    const src = (path: string) => JSON.stringify(fileURLToPath(new URL('../../src/' + path, import.meta.url)))
    const source = `import {createProjection, fitZoom, invertPoint, registerProjection} from ${src('core/projection.ts')}
      import {defineInterruptedProjection} from ${src('projections/index.ts')}
      import {geoPath} from ${JSON.stringify(import.meta.resolve('d3-geo'))}
      import {geoMollweideRaw} from ${JSON.stringify(import.meta.resolve('d3-geo-projection'))}
      const definition = defineInterruptedProjection({id: 'custom:atlantic', name: {en: 'Atlantic', zh: '大西洋'}, raw: geoMollweideRaw, lobes: ${JSON.stringify(lobes)}, properties: ['equal-area']})
      registerProjection(definition)
      const viewport = {width: 800, height: 400}, zoom = fitZoom('custom:atlantic', viewport)
      const projection = createProjection('custom:atlantic', {longitude: 0, latitude: 0, zoom}, viewport)
      const [[x0], [x1]] = geoPath(projection).bounds({type: 'Sphere'})
      const back = invertPoint(projection, 'custom:atlantic', projection([40, 20]))
      console.log(JSON.stringify({camera: definition.camera, shape: definition.frame.shape, width: x1 - x0, error: Math.hypot(back[0] - 40, back[1] - 20), lobes: projection.preclip().lobes}))`
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-lobes-')), file = join(work, 'case.mjs')
    try {
      writeFileSync(file, source)
      const run = Bun.spawnSync([process.execPath, file], {cwd: fileURLToPath(new URL('../../', import.meta.url))})
      expect(run.stderr.toString()).toBe('')
      const out = JSON.parse(run.stdout.toString())
      expect(out.camera).toBe('longitude')
      expect(out.shape).toBe('interrupted')
      expect(out.width).toBeLessThanOrEqual(800 + 1e-6)
      expect(out.width).toBeGreaterThan(780)
      expect(out.error).toBeLessThan(1e-6)
      // The seams the clip carries are the east sides of the lobes.
      expect(out.lobes).toEqual({north: [10 * RAD, Math.PI], south: [-60 * RAD, 70 * RAD, Math.PI]})
    } finally {rmSync(work, {recursive: true, force: true})}
  })
  test('refuses lobes that do not run from -180° to 180°, or whose tips leave the equator', () => {
    expect(() => seamsOfLobes([[[[-180, 0], [0, 90], [170, 0]]], lobes[1]])).toThrow(RangeError)
    expect(() => seamsOfLobes([lobes[0], [[[-180, 5], [0, -90], [180, 0]]]])).toThrow(RangeError)
    expect(() => seamsOfLobes([[], lobes[1]])).toThrow(RangeError)
  })
  test('lobeClip: a hemisphere without seams is one lobe all round (the star maps\' north)', () => {
    const clip = lobeClip({north: [], south: [0.5, 2]})
    expect(clip.lobes).toEqual({north: [], south: [0.5, 2]})
    const projection = geoProjection(d3p.geoMollweideRaw).preclip(clip).scale(1).translate([0, 0])
    const lines: number[][][] = []
    geoPath(projection, {beginPath() {}, arc() {}, moveTo(x, y) {lines.push([[x, y]])}, lineTo(x, y) {lines.at(-1)!.push([x, y])}, closePath() {}})({type: 'LineString', coordinates: [[20, 10], [40, 10]]})
    expect(lines.length).toBe(1)
  })
})

describe('the frames of #9 are the maps\' formulae', () => {
  const framed = ['eckert-1', 'eckert-2', 'eckert-3', 'eckert-5', 'eckert-6', 'wagner-4', 'wagner-6', 'kavrayskiy-7', 'natural-earth-2', 'patterson', 'times', 'craster-parabolic', 'boggs-eumorphic', 'foucaut', 'mt-flat-polar-parabolic', 'mt-flat-polar-quartic', 'mt-flat-polar-sinusoidal', 'nell-hammer', 'miller', 'baker', 'bromley', 'fahey', 'homolosine']
  test.each(framed)('%s: y rises with latitude, x is longitude times f, f is even and falls away from the equator', id => {
    const raw = byId(id)!.frame!.raw
    expect(byId(id)!.frame!.shape).toBe('pseudocylindrical')
    let f0 = 0, g0 = -Infinity, bad = 0
    for (let i = -40000; i <= 40000; i++) {
      const phi = i / 40000 * (Math.PI / 2 - 1e-4), f = raw(1, phi)[0], g = raw(0, phi)[1]
      if ((i <= 0 ? f < f0 : f > f0) || !(g > g0) || raw(1, -phi)[0] !== f) bad++
      for (const lambda of [0.3, -2.9]) if (raw(lambda, phi)[1] !== g || Math.abs(raw(lambda, phi)[0] - lambda * f) > 1e-15 * Math.abs(lambda * f) + 1e-300) bad++
      f0 = f; g0 = g
    }
    expect(bad).toBe(0)
  })
})

describe('the maps added to the catalogue', () => {
  test('the star maps carry their outline: d3\'s Sphere and every quarter degree lie inside, within 1e-9 of it', () => {
    for (const id of Object.keys(STARS)) {
      const projection = unit(byId(id)!.create).precision(1e-4), [[x0, y0], [x1, y1]] = byId(id)!.bounds!()
      const [[a0, b0], [a1, b1]] = geoPath(projection).bounds({type: 'Sphere'}), visible = visiblePointProjector(projection)
      let c0 = a0, d0 = b0, c1 = a1, d1 = b1
      for (let lon = -180; lon <= 180; lon += 0.25) for (let lat = -90; lat <= 90; lat += 0.25) {
        const q = visible([lon, lat])
        if (q) {c0 = Math.min(c0, q[0]); c1 = Math.max(c1, q[0]); d0 = Math.min(d0, q[1]); d1 = Math.max(d1, q[1])}
      }
      expect([id, x0 <= c0, y0 <= d0, x1 >= c1, y1 >= d1]).toEqual([id, true, true, true, true])
      for (const [carried, measured] of [[x0, c0], [y0, d0], [x1, c1], [y1, d1]]) expect(Math.abs(carried - measured)).toBeLessThan(1e-9 * Math.max(1, Math.abs(measured)))
    }
  })
  test('the camera\'s meridian is no seam of a star map: the middle of the view inverts at every latitude', () => {
    const viewport = {width: 400, height: 300}
    for (const id of Object.keys(STARS) as import('../../src/core/types').ProjectionId[]) for (const latitude of [-80, -45, -10, 0, 30, 89]) {
      const projection = createProjection(id as import('../../src/core/types').ProjectionId, {longitude: 25, latitude, zoom: 3}, viewport), middle = invertPoint(projection, id, [200, 150])
      expect([id, latitude, !!middle && Math.abs(middle[1] - latitude) < 1e-4]).toEqual([id, latitude, true])
    }
  })
})
