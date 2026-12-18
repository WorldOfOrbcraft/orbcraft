// planetSvg: structure, true orthographic placement (coast points unprojected back to the sphere), antimeridian and
// far-side handling, LOD and byte budget, and a Chromium rasterisation compared with the production raster. The
// Chromium part runs by default; ORBCRAFT_PLANET_SVG_CHROMIUM=0 skips it. ORBCRAFT_PLANET_SVG_SHOTS=<dir> keeps PNGs.
import {expect, test} from 'bun:test'
import {chromium, type Browser} from 'playwright'
import {prepare, render, type Production} from '../../src/production'
import {planetSvg} from '../../src/production/planetSvg'

const RAD = Math.PI/180
const runChromium = process.env.ORBCRAFT_PLANET_SVG_CHROMIUM === '0' ? test.skip : test

/** Angular distance in degrees. */
function distance(lon1: number, lat1: number, lon2: number, lat2: number) {
  const a = Math.sin((lat2-lat1)*RAD/2)**2 + Math.cos(lat1*RAD)*Math.cos(lat2*RAD)*Math.sin((lon2-lon1)*RAD/2)**2
  return 2*Math.asin(Math.min(1,Math.sqrt(a)))/RAD
}
/** A cap of land (+300 m, sand in the archipelago palette) of `radius` degrees around (lon, lat) in a -2000 m sea, or the reverse. */
function cap(lon: number, lat: number, radius: number, invert = false) {
  return (x: number, y: number) => (distance(x,y,lon,lat) < radius) !== invert ? 300 : -2000
}
/** Screen point back to [lon, lat] for the camera at (lon0, lat0), disc centre (cx, cy) and radius R. */
function unproject(x: number, y: number, lon0: number, lat0: number, cx: number, cy: number, R: number) {
  const X = (x-cx)/R, Y = -(y-cy)/R, Z = Math.sqrt(Math.max(0,1-X*X-Y*Y))
  const a = Math.cos(lon0*RAD), b = Math.sin(lon0*RAD), c = Math.cos(lat0*RAD), d = Math.sin(lat0*RAD)
  // Inverse of X = a x − b z, Y = c y − d zz, Z = d y + c zz with zz = b x + a z.
  const y3 = c*Y + d*Z, zz = -d*Y + c*Z
  const x3 = a*X + b*zz, z3 = -b*X + a*zz
  return [Math.atan2(x3,z3)/RAD, Math.asin(Math.max(-1,Math.min(1,y3)))/RAD]
}
/** Absolute vertices of a path made of M, l (relative), A and Z commands. */
function vertices(d: string) {
  const out: number[][] = []
  let x = 0, y = 0
  for (const m of d.matchAll(/([MlAZ])([^MlAZ]*)/g)) {
    const v = (m[2].match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number)
    if (m[1] === 'M') {x = v[0]; y = v[1]; out.push([x,y])}
    else if (m[1] === 'l') for (let i = 0; i+1 < v.length; i += 2) {x += v[i]; y += v[i+1]; out.push([x,y])}
    else if (m[1] === 'A') {x = v[5]; y = v[6]}
  }
  return out
}
const small = {width: 320, height: 320, segments: 128, fill: .9}
const coastOf = (svg: string) => svg.match(/<g id="coastline"[^>]*><path d="([^"]*)"/)?.[1] ?? ''

test('self-contained layered SVG: groups, metadata, no bitmap or external reference, inputs untouched', () => {
  const scene = prepare({...small, longitude: 30, latitude: 20})
  const before = {e: scene.elevations!.slice(), c: scene.mesh.colors.slice(), p: scene.mesh.positions.slice()}
  const {bytes, details} = planetSvg(scene, {graticule: true})
  expect(bytes.startsWith('<?xml')).toBe(true)
  for (const id of ['background','stars','terrain','shading','contours','coastline','graticule','antimeridian','limb','planet'])
    expect(bytes).toContain(`id="${id}"`)
  expect(bytes).not.toMatch(/<image|<foreignObject|data:|href="(?!#)|url\((?!#)/)
  expect(bytes).not.toMatch(/<script/)
  const meta = JSON.parse(bytes.match(/<metadata id="orbcraft">([^<]*)<\/metadata>/)![1].replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&'))
  expect(meta.projection).toBe('orthographic')
  expect(meta.classes.length).toBe(details.classes)
  expect(details.bytes).toBe(new TextEncoder().encode(bytes).length)
  // Far fewer subpaths than mesh triangles: areas are traced, not drawn per face.
  expect(details.subpaths as number).toBeLessThan(scene.mesh.indices.length/3/10)
  expect(scene.elevations).toEqual(before.e)
  expect(scene.mesh.colors).toEqual(before.c)
  expect(scene.mesh.positions).toEqual(before.p)
})

test('coastline points unproject onto the true small circle, also across the antimeridian', () => {
  for (const [lon0, lat0, capLon, capLat] of [[40, 10, 30, 25], [180, -20, 172, -10], [-170, 50, 175, 40], [0, 90, 60, 70]]) {
    const scene = prepare({...small, segments: 256, longitude: lon0, latitude: lat0}, undefined, {sample: cap(capLon,capLat,20)})
    const {bytes, details} = planetSvg(scene, {tolerancePx: 0, precision: 2, background: 'transparent'})
    const R = details.sphereRadiusPx as number
    const pts = vertices(coastOf(bytes))
    expect(pts.length).toBeGreaterThan(40)
    // A grid cell is 1.4°; marching squares on a step field puts the line inside the boundary cells.
    let worst = 0
    for (const [x, y] of pts) {
      const [lon, lat] = unproject(x,y,lon0,lat0,160,160,R)
      worst = Math.max(worst, Math.abs(distance(lon,lat,capLon,capLat) - 20))
    }
    expect(worst).toBeLessThan(1.5)
  }
})

test('far side is hidden: the horizon cuts lines and a cap around the antipode leaves no trace', () => {
  // The cap sits exactly opposite the camera: its ring folds onto the limb and the antipode test cancels it.
  const hidden = planetSvg(prepare({...small, longitude: 0, latitude: 0}, undefined, {sample: cap(180,0,30)}), {background: 'transparent'})
  expect(coastOf(hidden.bytes)).toBe('')
  const land = hidden.bytes.match(/<path id="class-\d+" fill="(#[0-9a-f]{6})" data-min="(-?[\d.]+)"[^>]*d="([^"]*)"/g) ?? []
  for (const p of land) if (Number(p.match(/data-min="(-?[\d.]+)"/)![1]) >= 0) {
    // Only limb arcs (zero area) or two full circles that cancel.
    expect(vertices(p.match(/d="([^"]*)"/)![1]).length).toBe(0)
  }
  // A half-visible cap: every coastline point stays inside the disc.
  const half = planetSvg(prepare({...small, longitude: 0, latitude: 0}, undefined, {sample: cap(90,0,30)}), {background: 'transparent'})
  const R = half.details.sphereRadiusPx as number
  for (const [x, y] of vertices(coastOf(half.bytes))) expect(Math.hypot(x-160,y-160)).toBeLessThanOrEqual(R+.06)
})

test('camera: path frame 0 and the raster shot radius', () => {
  const path = [{at: 0, longitude: -75, latitude: 12, fill: .6}, {at: 1, longitude: 40, latitude: 0, fill: .9}]
  const scene = prepare({...small, path})
  const {details} = planetSvg(scene)
  expect(details.center).toEqual({longitude: -75, latitude: 12})
  expect(details.radiusPx).toBeCloseTo(320*.6/2, 9)
  expect(details.sphereRadiusPx).toBeCloseTo(320*.6/2*scene.settings.radiusM/scene.extentM, 9)
})

test('missing samples and custom colours keep their own layer and class colours', () => {
  const scene = prepare({...small, longitude: 20}, undefined, {
    sample: (lon, lat) => lon > 0 && lon < 40 && Math.abs(lat) < 20 ? null : lat*100,
    color: h => h > 0 ? 0xaa3311 : 0x1144cc,
  })
  const {bytes, details} = planetSvg(scene, {background: 'transparent'})
  expect(details.missingNodes as number).toBeGreaterThan(0)
  expect(bytes).toContain('id="missing"')
  expect(bytes).toContain('#aa3311')
  expect(bytes).toContain('#1144cc')
})

test('automatic LOD, byte budget ladder and time on a 768-segment scene', () => {
  const scene = prepare({segments: 768, width: 1920, height: 1080})
  const t = performance.now()
  const full = planetSvg(scene, {graticule: true})
  const ms = performance.now()-t
  expect(full.details.lod).toMatchObject({step: 1})
  expect(full.details.bytes as number).toBeLessThan(4e6)
  expect(ms).toBeLessThan(8000)
  // A thumbnail of the same mesh coarsens the grid on its own.
  const thumb = planetSvg(scene, {width: 128, height: 128})
  expect((thumb.details.lod as {step: number}).step).toBeGreaterThan(1)
  expect(thumb.details.bytes as number).toBeLessThan(full.details.bytes as number)
  // A tight cap walks the ladder and reports each step.
  const tight = planetSvg(scene, {maxBytes: 120000})
  expect((tight.details.degraded as string[]).length).toBeGreaterThan(0)
  expect(tight.details.bytes as number).toBeLessThanOrEqual(120000)
  expect(() => planetSvg(scene, {step: 7})).toThrow(/grid step/)
})

/** Rasterise SVG text in Chromium through an <img> and a canvas; returns RGBA. */
async function rasterise(browser: Browser, svg: string, width: number, height: number) {
  const page = await browser.newPage({viewport: {width, height}})
  try {
    const data = await page.evaluate(async ({svg, width, height}) => {
      const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
      if (parsed.querySelector('parsererror')) throw Error('SVG parse error')
      const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}))
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const g = canvas.getContext('2d')!
      g.drawImage(img,0,0)
      URL.revokeObjectURL(url)
      return {pixels: Array.from(g.getImageData(0,0,width,height).data), png: canvas.toDataURL('image/png')}
    }, {svg, width, height})
    return data
  } finally {await page.close()}
}

async function save(name: string, png: string) {
  const dir = process.env.ORBCRAFT_PLANET_SVG_SHOTS
  if (dir) await Bun.write(`${dir}/${name}.png`, Buffer.from(png.split(',')[1], 'base64'))
}

runChromium('Chromium raster of the SVG matches the production raster and the analytic caps', async () => {
  const browser = await chromium.launch({headless: true})
  try {
    // 1. The default planet against render(): land/water agreement and mean colour inside the disc.
    const scene: Production = prepare({...small, longitude: 20, latitude: 18})
    const svg = planetSvg(scene)
    const shot = await rasterise(browser, svg.bytes, 320, 320)
    await save('planet-svg-default', shot.png)
    const raster = render(scene)
    const R = svg.details.sphereRadiusPx as number
    let n = 0, agree = 0, diff = 0, lumSvg = [0,0], lumRaster = [0,0]
    const water = (p: ArrayLike<number>, i: number) => p[i+2] > p[i]*1.5
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
      if (Math.hypot(x+.5-160, y+.5-160) > R*.8) continue
      const i = 4*(y*320+x)
      n++
      if (water(shot.pixels,i) === water(raster,i)) agree++
      for (let c = 0; c < 3; c++) diff += Math.abs(shot.pixels[i+c] - raster[i+c])
      const half = x < 160 ? 0 : 1
      lumSvg[half] += shot.pixels[i] + shot.pixels[i+1] + shot.pixels[i+2]
      lumRaster[half] += raster[i] + raster[i+1] + raster[i+2]
    }
    console.log(`planet-svg vs raster: water agreement ${(agree/n).toFixed(3)}, mean |Δ| ${(diff/n/3).toFixed(1)} per channel, ${svg.details.bytes} bytes`)
    expect(agree/n).toBeGreaterThan(.9)
    expect(diff/n/3).toBeLessThan(28)
    // The sun is on the upper left in both: the left half is the brighter one.
    expect(lumSvg[0] > lumSvg[1]).toBe(lumRaster[0] > lumRaster[1])

    // 2. Analytic caps: a cap seen face on is land at its centre and water outside; a cap at the antipode is invisible;
    //    its complement (land everywhere but the antipode) covers the whole disc.
    const flat = {...small, longitude: 180, latitude: 0, exaggeration: 0}
    const centre = 4*(160*320+160)
    const front = await rasterise(browser, planetSvg(prepare(flat, undefined, {sample: cap(180,0,25)}), {shading: false, limb: false, background: 'transparent'}).bytes, 320, 320)
    expect(water(front.pixels, centre)).toBe(false)
    expect(water(front.pixels, 4*(160*320+40))).toBe(true)
    const back = await rasterise(browser, planetSvg(prepare(flat, undefined, {sample: cap(0,0,25)}), {shading: false, limb: false, background: 'transparent'}).bytes, 320, 320)
    const inverse = await rasterise(browser, planetSvg(prepare(flat, undefined, {sample: cap(0,0,25,true)}), {shading: false, limb: false, background: 'transparent'}).bytes, 320, 320)
    await save('planet-svg-antipode-inverse', inverse.png)
    let backLand = 0, inverseWater = 0
    for (let y = 0; y < 320; y++) for (let x = 0; x < 320; x++) {
      if (Math.hypot(x+.5-160, y+.5-160) > 140) continue
      const i = 4*(y*320+x)
      if (!water(back.pixels,i)) backLand++
      if (water(inverse.pixels,i)) inverseWater++
    }
    expect(backLand).toBe(0)
    expect(inverseWater).toBe(0)
  } finally {await browser.close()}
}, 60000)
