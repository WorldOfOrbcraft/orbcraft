import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {geoContains, geoEquirectangular} from 'd3-geo'
import {nightHemisphere, scaleBar, solarAltitude, solarDeclination, starDirection, subsolarPoint, triaxialEllipsoid} from '../../src/guides/index.ts'
import {bodyPreset, bodyPresets, bodyShape, PCK00011, volumetricRadius} from '../../src/geodesy/bodies.ts'
import {Ellipsoid} from '../../src/geodesy/ellipsoid.ts'
import {triaxialSurfaceArea} from '../../src/geodesy/triaxialMeasure.ts'
import {sphereArea, windForSphere} from '../../src/geodesy/sphere.ts'
import {seedPartition} from '../../src/content/seeds.ts'
import {checkRegionTopology, createEdgeRefiner, refineRegionLayer, regionAt} from '../../src/content/index.ts'
import {sphereSurface} from '../../src/content/sphereSurface.ts'
import {displace} from '../../src/content/kernel.ts'
import * as portable from '../../src/content/portableMath.ts'

// 0.18.0 lib-bodies (docs/bodies-0180.md): the point beneath the star and published reference values for the guides
// on ellipsoids (#18), spherical seed partitions without the 89° limit, sphereSurface the same on every engine, and
// the shapes of real bodies from pck00011.
const rad = Math.PI / 180
const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
function random(seed: number) {return () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 2 ** 32}}
const WGS84 = {a: 6378137, b: 6378137, c: 6356752.314245179}

describe('#18 the star and the guides on ellipsoids and triaxial bodies', () => {
  const mimas = triaxialEllipsoid(bodyShape('mimas', 'planetocentric')), mimasG = triaxialEllipsoid(bodyShape('mimas', 'planetographic'))
  const earth = triaxialEllipsoid({...WGS84, latitude: 'planetocentric' as const})
  test('subsolarPoint: the star at the zenith there (altitude 90°), and starDirection undoes it, on Mimas, Miranda and WGS84', () => {
    const rnd = random(18)
    for (const body of [mimas, mimasG, earth, triaxialEllipsoid(bodyShape('miranda', 'planetocentric'))]) {
      for (let i = 0; i < 500; i++) {
        const star = [rnd() * 360 - 180, Math.asin(rnd() * 2 - 1) / rad]
        const under = subsolarPoint(star as [number, number], body)
        // The normal there points at the star (the altitude itself, by asin near 1, holds only to ~1e-6°).
        const n = body.normal(under), u = [Math.cos(star[1] * rad) * Math.cos(star[0] * rad), Math.cos(star[1] * rad) * Math.sin(star[0] * rad), Math.sin(star[1] * rad)]
        expect(Math.hypot(n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0])).toBeLessThan(1e-12)
        expect(solarAltitude(star as [number, number], under, body)).toBeGreaterThan(90 - 1e-5)
        const back = starDirection(under, body)
        expect(Math.abs(back[0] - star[0]) % 360).toBeLessThan(1e-9)
        expect(Math.abs(back[1] - star[1])).toBeLessThan(1e-9)
      }
    }
    // Without a body, and in planetographic coordinates, the point beneath the star is the star's own longitude and latitude.
    expect(subsolarPoint([30, 20])).toEqual([30, 20])
    expect(subsolarPoint([30, 20], mimasG)).toEqual([30, 20])
  })
  test('on an oblate body the planetocentric latitude beneath the star is tan ψ = (1 − e²) tan φ (Snyder 1987, eq. 3-28)', () => {
    const e2 = 1 - (WGS84.c / WGS84.a) ** 2
    for (const lat of [-60, -23.44, 0, 10, 23.44, 45, 89]) {
      const want = Math.atan((1 - e2) * Math.tan(lat * rad)) / rad
      expect(Math.abs(subsolarPoint([12, lat], earth)[1] - want)).toBeLessThan(1e-12)
    }
  })
  test('the night polygon holds the antipode of the point beneath the star and not the point itself (Mimas, both kinds)', () => {
    const rnd = random(5)
    for (const body of [mimas, mimasG]) for (let i = 0; i < 200; i++) {
      const star = [rnd() * 340 - 170, rnd() * 140 - 70], night = nightHemisphere(star as [number, number], {body})
      const under = subsolarPoint(star as [number, number], body), away = subsolarPoint([star[0] > 0 ? star[0] - 180 : star[0] + 180, -star[1]], body)
      expect(geoContains(night, under)).toBe(false)
      expect(geoContains(night, away)).toBe(true)
    }
  })
  test('solarDeclination: sin δ = sin ε sin Ls; the Earth\'s and Mars\'s solstices (ε 23.4393°, 25.19°; Archinal et al. 2018 pole models give Mars 25.19°)', () => {
    expect(solarDeclination(23.4393, 90)).toBeCloseTo(23.4393, 12)
    expect(solarDeclination(25.19, 270)).toBeCloseTo(-25.19, 12)
    expect(solarDeclination(23.4393, 0)).toBe(0)
    expect(solarDeclination(23.4393, 30)).toBeCloseTo(Math.asin(Math.sin(23.4393 * rad) / 2) / rad, 14)
  })
  test('scale bars on WGS84 give the published lengths of a degree (110,574 / 111,320 m at 0°, 111,132 / 78,847 m at 45°, 111,412 / 55,800 m at 60°)', () => {
    // NGA / Wikipedia "Latitude", table of the length of a degree on WGS84, in metres (rounded to the metre there).
    const table = [[0, 110574, 111320], [45, 111132, 78847], [60, 111412, 55800]]
    const geographic = triaxialEllipsoid({...WGS84, latitude: 'planetographic' as const}), s = 1000, projection = geoEquirectangular().scale(s).translate([0, 0])
    for (const [lat, north, east] of table) {
      const perDegree = s * rad
      const n = scaleBar(projection, [0, lat], geographic, {direction: 'north' as const})!.metresPerPixel * perDegree
      const e = scaleBar(projection, [0, lat], geographic, {direction: 'east' as const})!.metresPerPixel * perDegree
      expect(Math.abs(n - north)).toBeLessThan(0.6)
      expect(Math.abs(e - east)).toBeLessThan(0.6)
    }
  })
  test('WGS84 surface area 510,065,621.724 km² and meridian quadrant 10,001,965.729 m (Karney 2013, GeographicLib)', () => {
    expect(Math.abs(triaxialSurfaceArea(earth) / 5.10065621724088e14 - 1)).toBeLessThan(1e-11)
    const q = new Ellipsoid(6378137, 1 / 298.257223563).inverse([0, 0], [0, 90]).distance
    expect(Math.abs(q - 10001965.729)).toBeLessThan(1e-3)
  })
})

describe('body presets from pck00011', () => {
  test('every preset: positive radii a ≥ b ≥ c in metres, source pck00011, found by id and by NAIF ID, frozen', () => {
    const all = bodyPresets()
    expect(all.length).toBe(38)
    for (const body of all) {
      expect(body.source).toBe('pck00011')
      const [a, b, c] = body.radii
      expect(a >= b && b >= c && c > 0).toBe(true)
      expect(bodyPreset(body.id)).toBe(body)
      expect(bodyPreset(body.naif)).toBe(body)
      expect(Object.isFrozen(body) && Object.isFrozen(body.radii)).toBe(true)
      if (body.parent) expect(bodyPreset(body.parent)).toBeDefined()
    }
    expect(bodyPreset('mimas')!.radii).toEqual([207800, 196700, 190600])
    expect(bodyPreset(705)!.radii).toEqual([240400, 234200, 232900])
    expect(PCK00011.sha256).toMatch(/^[0-9a-f]{64}$/)
  })
  test('mean radii (abc)^⅓ against the IAU 2015 report\'s mean radii: Mimas 198.2, Miranda 235.8, Enceladus 252.1, Proteus 208 km', () => {
    for (const [id, mean, tol] of [['mimas', 198.2, 0.1], ['miranda', 235.8, 0.1], ['enceladus', 252.1, 0.1], ['proteus', 208, 1]] as const) {
      expect(Math.abs(volumetricRadius(bodyPreset(id)!) / 1000 - mean)).toBeLessThan(tol)
    }
  })
  const kernel = 'D:/repo/solar/src/data/pck00011.tpc'
  test.skipIf(!existsSync(kernel))('each row equals the BODYnnn_RADII of the kernel\'s data blocks (when a copy of pck00011.tpc is at hand)', () => {
    const bytes = readFileSync(kernel)
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(PCK00011.sha256)
    const data = bytes.toString('latin1').split('\\begindata').slice(1).map(part => part.split('\\begintext')[0]).join(' ')
    const radii = new Map([...data.matchAll(/BODY(\d+)_RADII\s*=\s*\(\s*([\d.ED+-]+)\s+([\d.ED+-]+)\s+([\d.ED+-]+)\s*\)/g)].map(m => [+m[1], [m[2], m[3], m[4]].map(v => Number(v.replace(/\.$/, '') + 'e3'))]))
    expect(radii.size).toBe(95)
    for (const body of bodyPresets()) expect([...body.radii]).toEqual(radii.get(body.naif)!)
  })
  test('bodyShape: presets and authored bodies alike for triaxialEllipsoid; unknown ids and bad radii are named', () => {
    const shape = bodyShape('miranda', 'planetocentric')
    expect(shape).toEqual({a: 240400, b: 234200, c: 232900, latitude: 'planetocentric' as const})
    expect(triaxialEllipsoid(shape).a).toBe(240400)
    expect(bodyShape({id: 'arrakis', radii: [6e6, 6e6, 5.9e6], source: 'authored'}, 'planetographic').c).toBe(5.9e6)
    expect(() => bodyShape('vulcan', 'planetocentric')).toThrow('no preset vulcan')
    expect(() => bodyShape({id: 'x', radii: [1, 0, 1], source: 'authored'}, 'planetocentric')).toThrow('no positive radii')
  })
})

// Three continents with all their seeds round them: cells of the outermost seeds reach far round the globe.
const circle = (cx: number, cy: number, r: number, n = 48, ry = r) => {const ring = Array.from({length: n}, (_, k) => [cx + r * Math.cos(k / n * 2 * Math.PI), cy + ry * Math.sin(k / n * 2 * Math.PI)]); ring.push([...ring[0]]); return ring}
const inRing = (p: number[], ring: number[][]) => {let hit = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i][1] > p[1]) !== (ring[j][1] > p[1]) && p[0] < (ring[j][0] - ring[i][0]) * (p[1] - ring[i][1]) / (ring[j][1] - ring[i][1]) + ring[i][0]) hit = !hit; return hit}
const generator = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647
const layerFields = {id: 'test', title: {en: 'Test'}, frame: 'test' as const, claims: []}
const vec = ([lon, lat]: [number, number]) => [Math.cos(lat * rad) * Math.cos(lon * rad), Math.cos(lat * rad) * Math.sin(lon * rad), Math.sin(lat * rad)]
const continents = [circle(-40, 20, 25, 72, 18), circle(30, -10, 20, 72, 30), circle(0, 50, 15, 60)]
function threeContinents(count: number, seed = 7) {
  const rnd = generator(seed), seeds = []
  while (seeds.length < count) {
    const z = rnd() * 2 - 1, p = [rnd() * 360 - 180, Math.asin(z) / rad], k = continents.findIndex(c => inRing(p, c))
    if (k >= 0) seeds.push({id: `s${seeds.length}`, point: p, mask: `c${k}`})
    else if (rnd() < 0.15) seeds.push({id: `w${seeds.length}`, point: p, mask: 'sea'})
  }
  return seeds
}
const masks = [...continents.map((c, k) => ({id: `c${k}`, kind: 'land' as const, geometry: {type: 'Polygon' as const, coordinates: [c]}})), {id: 'sea', kind: 'water' as const}]

describe('spherical seed partitions without the 89° limit', () => {
  test.each([260, 400])('3 continents, %i seeds, each continent\'s seeds in it alone: audit clean, 4π to 1e-9, every point in its nearest seed\'s region', count => {
    const seeds = threeContinents(count)
    const t0 = performance.now()
    const {layer, empty} = seedPartition({surface: 'sphere' as const, seeds, masks, layer: layerFields, maxSegment: 1})
    const ms = performance.now() - t0
    expect(checkRegionTopology(layer)).toEqual([])
    expect(empty).toEqual([])
    const total = layer.regions.reduce((s, r) => s + sphereArea(windForSphere(r.geometry), 1), 0)
    expect(Math.abs(total - 4 * Math.PI)).toBeLessThan(1e-9)
    const rnd = generator(count), maskOf = (p: number[]) => {const k = continents.findIndex(c => inRing(p, c)); return k < 0 ? 'sea' : `c${k}`}
    let checked = 0
    for (let i = 0; i < 3000; i++) {
      const p = [rnd() * 360 - 180, Math.asin(rnd() * 2 - 1) / rad], m = maskOf(p)
      const own = seeds.filter(s => s.mask === m), v = vec(p as [number, number])
      const angles = own.map(s => Math.acos(Math.min(1, v.reduce((t, x, d) => t + x * vec(s.point as [number, number])[d], 0))))
      const order = angles.map((_, k) => k).sort((a, b) => angles[a] - angles[b])
      if (order.length > 1 && angles[order[1]] - angles[order[0]] < 2e-3) continue
      if (continents.some(c => c.some((q, k) => k && Math.hypot(q[0] - p[0], q[1] - p[1]) < 1.5))) continue
      expect(regionAt(layer, p)?.id).toBe(own[order[0]].id)
      checked++
    }
    expect(checked).toBeGreaterThan(2000)
    console.log(`sphere partition, 3 continents, ${count} seeds: ${layer.regions.length} regions in ${ms.toFixed(0)} ms (0.17.0: RangeError, a cell reaches 89°)`)
  })
  test('masks with one seed (the whole mask) and two seeds (hemispheres), and seeds on one great circle (lunes)', () => {
    const one = seedPartition({surface: 'sphere' as const, seeds: [{id: 'a', point: [10, 10] as [number, number], mask: 'land'}, {id: 'b', point: [100, 10] as [number, number], mask: 'sea'}], layer: layerFields,
      masks: [{id: 'land', geometry: {type: 'Polygon' as const, coordinates: [continents[0]]}}, {id: 'sea'}]})
    expect(checkRegionTopology(one.layer)).toEqual([])
    expect(one.layer.regions.reduce((s, r) => s + sphereArea(windForSphere(r.geometry), 1), 0)).toBeCloseTo(4 * Math.PI, 9)
    const two = seedPartition({surface: 'sphere' as const, seeds: [{id: 'n', point: [0, 50] as [number, number]}, {id: 's', point: [0, -50] as [number, number]}], masks: [{id: 'all'}], layer: layerFields})
    for (const r of two.layer.regions) expect(sphereArea(windForSphere(r.geometry), 1)).toBeCloseTo(2 * Math.PI, 9)
    const lunes = seedPartition({surface: 'sphere' as const, seeds: [0, 60, 120, 180, 240, 300].map((lon, k) => ({id: `q${k}`, point: [lon > 180 ? lon - 360 : lon, 0]})), masks: [{id: 'all'}], layer: layerFields})
    expect(checkRegionTopology(lunes.layer)).toEqual([])
    for (const r of lunes.layer.regions) expect(sphereArea(windForSphere(r.geometry), 1)).toBeCloseTo(4 * Math.PI / 6, 9)
  })
})

describe('portable trigonometry and sphereSurface across engines', () => {
  test('sin, cos, tan, atan2 and acos within a few units in the last place of Math (200,000 arguments)', () => {
    const rnd = random(3)
    let worst = {sin: 0, cos: 0, tan: 0, atan2: 0, acos: 0}
    const ulp = (x: number) => Math.max(Math.abs(x), 1e-300) * 2 ** -52
    for (let i = 0; i < 200000; i++) {
      const x = (rnd() - 0.5) * 8 * Math.PI, y = (rnd() - 0.5) * 10 ** (rnd() * 6 - 3), z = (rnd() - 0.5) * 10 ** (rnd() * 6 - 3), c = rnd() * 2 - 1
      worst.sin = Math.max(worst.sin, Math.abs(portable.sin(x) - Math.sin(x)) / Math.max(ulp(Math.sin(x)), 2 ** -52 * 1e-3))
      worst.cos = Math.max(worst.cos, Math.abs(portable.cos(x) - Math.cos(x)) / Math.max(ulp(Math.cos(x)), 2 ** -52 * 1e-3))
      if (Math.abs(Math.cos(x)) > 1e-3) worst.tan = Math.max(worst.tan, Math.abs(portable.tan(x) - Math.tan(x)) / ulp(Math.tan(x)))
      worst.atan2 = Math.max(worst.atan2, Math.abs(portable.atan2(y, z) - Math.atan2(y, z)) / ulp(Math.atan2(y, z)))
      worst.acos = Math.max(worst.acos, Math.abs(portable.acos(c) - Math.acos(c)) / ulp(Math.acos(c)))
    }
    for (const value of Object.values(worst)) expect(value).toBeLessThan(8)
    for (const [y, x] of [[0, 1], [-0, 1], [0, -1], [-0, -1], [1, 0], [-1, 0], [0, 0], [-0, -0], [1, 1], [-1, -1]]) expect(Object.is(portable.atan2(y, x), Math.atan2(y, x)) || Math.abs(portable.atan2(y, x) - Math.atan2(y, x)) < 1e-15).toBe(true)
    console.log(`portable math, worst error in units of the last place: ${Object.entries(worst).map(([k, v]) => `${k} ${v.toFixed(2)}`).join(', ')}`)
  })

  // A fixed spherical layer written with exact arithmetic (so that its own numbers are the same on every engine).
  const LAYER_SCRIPT = `
const exact = (i, j) => [-150 + 30 * i + ((i * 7 + j * 13) % 11) / 4, -60 + 24 * j + ((i * 5 + j * 3) % 7) / 4]
const regions = []
for (let i = 0; i < 10; i++) for (let j = 0; j < 5; j++) {
  const ring = [exact(i, j), exact(i + 1, j), exact(i + 1, j + 1), exact(i, j + 1)]
  ring.push(ring[0])
  regions.push({id: 'r' + i + '_' + j, name: {en: 'r'}, geometry: {type: 'Polygon', coordinates: [ring]}})
}
const layer = {id: 't', title: {en: 't'}, frame: 't', claims: [], regions}
const refined = refineRegionLayer(layer, {maxSegment: 0.5, seed: 'bodies', roughness: 0.4, surface: sphereSurface})
const replay = createEdgeRefiner(refined.recipe, {surface: sphereSurface}).layer(layer)
export const out = JSON.stringify([refined.layer.regions, replay.regions])
`
  test('a refined spherical layer and its recipe replay are byte for byte the same in Bun and in Node', async () => {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-bodies-0180-'))
    try {
      const probe = join(work, 'probe.mjs')
      writeFileSync(probe, `import {refineRegionLayer, createEdgeRefiner} from '${join(root, 'src/content/index.ts').replaceAll('\\', '/')}'
import {sphereSurface} from '${join(root, 'src/content/sphereSurface.ts').replaceAll('\\', '/')}'
import {createHash} from 'node:crypto'
${LAYER_SCRIPT.replace('export const out =', 'const out =')}
console.log(createHash('sha256').update(out).digest('hex') + ' ' + out.length)
`)
      const result = await Bun.build({entrypoints: [probe], target: 'node', format: 'esm' as const, outdir: join(work, 'out')})
      if (!result.success) throw Error(result.logs.join('\n'))
      const file = result.outputs[0].path
      const bun = Bun.spawnSync([process.execPath, file]).stdout.toString().trim()
      const nodePath = Bun.which('node')
      expect(bun).toMatch(/^[0-9a-f]{64} \d+$/)
      if (!nodePath) {console.log('node not found: only Bun ran'); return}
      const node = Bun.spawnSync([nodePath, file]).stdout.toString().trim()
      expect(node).toBe(bun)
      console.log(`sphereSurface replay: Bun and Node give ${bun}`)
    } finally {rmSync(work, {recursive: true, force: true})}
  }, 60000)
  test('against 0.17.0\'s Math-based surface: the same edges, points within 1e-12° (the change is in the last bits)', () => {
    const old = {name: 'sphere', length: sphereSurface.length, displace: (a: number[], b: number[], maxSegment: number, roughness: number, hash: number, limit: number, cap: number) => {
      const la = a[0] * rad, pa = a[1] * rad, lb = b[0] * rad, pb = b[1] * rad
      const ax = Math.cos(pa) * Math.cos(la), ay = Math.cos(pa) * Math.sin(la), az = Math.sin(pa), bx = Math.cos(pb) * Math.cos(lb), by = Math.cos(pb) * Math.sin(lb), bz = Math.sin(pb)
      let cx = ax + bx, cy = ay + by, cz = az + bz, ux = bx - ax, uy = by - ay, uz = bz - az
      const cn = Math.sqrt(cx * cx + cy * cy + cz * cz), un = Math.sqrt(ux * ux + uy * uy + uz * uz)
      if (!(un > 1e-12) || !(cn > 1e-9)) return new Float64Array(0)
      cx /= cn; cy /= cn; cz /= cn; ux /= un; uy /= un; uz /= un
      const vx = cy * uz - cz * uy, vy = cz * ux - cx * uz, vz = cx * uy - cy * ux, half = Math.tan(Math.acos(Math.min(1, cn / 2))) / rad
      const xy = displace(-half, 0, half, 0, maxSegment, roughness, hash, limit, cap), out = new Float64Array(xy.length)
      for (let k = 0; k < xy.length; k += 2) {
        const s = xy[k] * rad, t = xy[k + 1] * rad, px = cx + s * ux + t * vx, py = cy + s * uy + t * vy, pz = cz + s * uz + t * vz
        let lon = Math.atan2(py, px) / rad
        const d = lon - a[0]
        if (d > 180) lon -= 360; else if (d < -180) lon += 360
        out[k] = lon; out[k + 1] = Math.atan2(pz, Math.sqrt(px * px + py * py)) / rad
      }
      return out
    }}
    const make = new Function('refineRegionLayer', 'createEdgeRefiner', 'sphereSurface', LAYER_SCRIPT.replace('export const out =', 'return') )
    const now = JSON.parse(make(refineRegionLayer, createEdgeRefiner, sphereSurface)), before = JSON.parse(make(refineRegionLayer, createEdgeRefiner, old))
    let worst = 0, points = 0
    const walk = (a: unknown, b: unknown) => {
      if (typeof a === 'number' && typeof b === 'number') {worst = Math.max(worst, Math.abs(a - b)); points++}
      else if (Array.isArray(a) && Array.isArray(b)) {expect(a.length).toBe(b.length); a.forEach((x, k) => walk(x, b[k]))}
      else if (a && b && typeof a === 'object' && typeof b === 'object') {
        for (const key of Object.keys(a)) walk(Reflect.get(a, key), Reflect.get(b, key))
      } else expect(a).toEqual(b)
    }
    walk(now[0].map((r: {geometry: GeoJSON.Geometry}) => r.geometry), before[0].map((r: {geometry: GeoJSON.Geometry}) => r.geometry))
    expect(worst).toBeLessThan(1e-12)
    console.log(`sphereSurface 0.18.0 against 0.17.0: ${points} numbers, largest difference ${worst.toExponential(2)}°`)
  })
})

describe('bundles (dist): what is new stays where it is imported', () => {
  async function bundle(code: string) {
    const work = mkdtempSync(join(tmpdir(), 'orbcraft-bodies-shake-')), probe = join(work, 'probe.mjs')
    try {
      writeFileSync(probe, code.replaceAll('DIST/', join(root, 'dist').replaceAll('\\', '/') + '/'))
      const result = await Bun.build({entrypoints: [probe], minify: true, target: 'browser', format: 'esm' as const, external: ['d3-geo', 'd3-geo-projection']})
      if (!result.success) throw Error(result.logs.join('\n'))
      return (await Promise.all(result.outputs.map(output => output.text()))).join('')
    } finally {rmSync(work, {recursive: true, force: true})}
  }
  const built = existsSync(join(root, 'dist/geodesy-bodies.js'))
  test.skipIf(!built)('the presets only in /geodesy/bodies; the subsolar helpers only where imported; portable math only with sphereSurface', async () => {
    for (const file of ['geodesy.js', 'guides.js', 'geodesy-triaxial.js']) expect(await bundle(`export * from 'DIST/${file}'\n`)).not.toContain('Ganymede')
    expect(await bundle(`export {bodyShape} from 'DIST/geodesy-bodies.js'\n`)).toContain('Ganymede')
    expect(await bundle(`export {nightHemisphere, scaleBar} from 'DIST/guides.js'\n`)).not.toContain('A latitude must lie')
    expect(await bundle(`export {subsolarPoint} from 'DIST/guides.js'\n`)).toContain('A latitude must lie')
    const seeds = await bundle(`export {seedPartition} from 'DIST/content-seeds.js'\n`)
    expect(seeds).not.toContain('1.5707963267341256')
    expect(await bundle(`export {sphereSurface} from 'DIST/content-sphere-surface.js'\n`)).toContain('1.5707963267341256')
  })
})
