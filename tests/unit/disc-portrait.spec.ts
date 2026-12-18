import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {planetPortrait, planetPortraitRadius, planetPortraitReach, portraitCoronaReach, portraitDefaultRingOuter} from '../../src/gpu/discs/portrait'
import {rasterPlanetDisc} from '../../src/gpu/discs/canvas'
import {saturnRingProfile} from '../../src/solar/rings'
import type {PlanetDisc} from '../../src/gpu/planetDiscs'

const TILE = 136
const saturn = saturnRingProfile()

test('reach follows what each kind of body paints', () => {
  expect(planetPortraitReach({atmosphere: 0})).toBe(1)
  expect(planetPortraitReach({})).toBeCloseTo(1 + 6 * (.011 + .03 * .48), 12)
  expect(planetPortraitReach({atmosphere: 1})).toBeCloseTo(1.246, 3)
  // Out-of-range and non-finite atmospheres behave as the disc does.
  expect(planetPortraitReach({atmosphere: 7})).toBe(planetPortraitReach({atmosphere: 1}))
  expect(planetPortraitReach({atmosphere: -1})).toBe(1)
  expect(planetPortraitReach({atmosphere: NaN})).toBe(planetPortraitReach({}))
  expect(planetPortraitReach({emissive: true, atmosphere: 1})).toBe(portraitCoronaReach)
  expect(planetPortraitReach({rings: true})).toBe(portraitDefaultRingOuter)
  expect(planetPortraitReach({rings: true, ringProfile: saturn})).toBeCloseTo(136_780 / 60_268, 12)
  // A profile is only the ring when the disc draws rings.
  expect(planetPortraitReach({ringProfile: saturn, atmosphere: 0})).toBe(1)
  expect(planetPortraitReach({emissive: true, rings: true, ringProfile: saturn})).toBeCloseTo(2.2695, 3)
})

test('the radius keeps the whole picture inside the cell, and is the largest that does', () => {
  const tile = TILE
  for (const subject of [
    {}, {atmosphere: 0}, {atmosphere: 1}, {emissive: true}, {rings: true}, {rings: true, ringProfile: saturn},
    {emissive: true, rings: true, ringProfile: saturn},
  ]) {
    const frame = planetPortrait(subject, tile)
    expect(frame.radius).toBe(planetPortraitRadius(subject, tile))
    expect(frame.radius * frame.reach).toBeLessThanOrEqual(tile / 2 - 2 + 1e-9)
    expect(frame.extent).toBeLessThanOrEqual(1 - 4 / tile + 1e-9)
    expect(frame.fill).toBeCloseTo(2 * frame.radius / tile, 12)
    // Either the cell is full or the body has reached the cap.
    const limited = frame.radius === .45 * tile
    expect(limited || Math.abs(frame.radius * frame.reach - (tile / 2 - 2)) < 1e-9).toBe(true)
  }
  // Bodies are large enough to read: a planet fills most of the cell, a star and a ringed planet about half.
  expect(planetPortrait({}, tile).fill).toBeGreaterThan(.84)
  expect(planetPortrait({atmosphere: 0}, tile).fill).toBe(.9)
  expect(planetPortrait({emissive: true}, tile).fill).toBeGreaterThan(.48)
  expect(planetPortrait({rings: true, ringProfile: saturn}, tile).fill).toBeGreaterThan(.42)
  // The framing scales with the cell and honours a custom margin and cap.
  expect(planetPortraitRadius({emissive: true}, 2 * tile)).toBeCloseTo(2 * planetPortraitRadius({emissive: true}, tile) + 2 / 2, 9)
  expect(planetPortraitRadius({emissive: true}, tile, {margin: 4})).toBe((tile / 2 - 4) / 2)
  expect(planetPortraitRadius({atmosphere: 0}, tile, {limit: .3})).toBeCloseTo(.3 * tile, 12)
})

test('invalid cells, options and ring profiles are rejected', () => {
  for (const tile of [0, -1, NaN, Infinity]) expect(() => planetPortraitRadius({}, tile)).toThrow(RangeError)
  expect(() => planetPortraitRadius({}, 100, {margin: 50})).toThrow(RangeError)
  expect(() => planetPortraitRadius({}, 100, {margin: -1})).toThrow(RangeError)
  expect(() => planetPortraitRadius({}, 100, {limit: 0})).toThrow(RangeError)
  expect(() => planetPortraitRadius({}, 100, {limit: .6})).toThrow(RangeError)
  const bad = {inner: 1, outer: 2, maxDepth: 1, rgba: new Uint8Array(8)}
  expect(() => planetPortraitReach({rings: true, ringProfile: bad})).toThrow(RangeError)
  // The input is never changed.
  const copy = saturn.rgba.slice()
  planetPortraitRadius({rings: true, ringProfile: saturn}, TILE)
  expect(saturn.rgba).toEqual(copy)
})

test('a framed atmosphere leaves the margin of its cell transparent in the software raster', () => {
  for (const atmosphere of [0, .12, .48, 1]) {
    const disc: PlanetDisc = {x: TILE / 2, y: TILE / 2, radius: 0, seed: 5, angle: .15, biome: 'ocean', color: '#287fcb',
      accent: '#89e6f4', shadow: '#17477e', atmosphere, natural: true}
    disc.radius = planetPortraitRadius(disc, TILE)
    const raster = {left: 0, top: 0, width: TILE, height: TILE, step: 1}
    const out = new Uint8ClampedArray(TILE * TILE * 4)
    rasterPlanetDisc(disc, raster, out)
    let edge = 0, covered = 0
    for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
      const alpha = out[(j * TILE + i) * 4 + 3]
      if (alpha > 250) covered++
      if (Math.min(i, j, TILE - 1 - i, TILE - 1 - j) < 1) edge = Math.max(edge, alpha)
    }
    expect(edge).toBe(0)
    expect(covered / (TILE * TILE)).toBeGreaterThan(Math.PI * (disc.radius - 1) ** 2 / TILE ** 2)
  }
})

// Real WebGL2 and Canvas 2D drawing: `ORBCRAFT_DISC_WEBGL=1 bun test tests/unit/disc-portrait.spec.ts`
const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

runWebGL('stars, measured rings and atmospheres stay inside their atlas cells on GPU and canvas, with no colour crossing', async () => {
  const bundle = async (path: string) => {
    const built = await Bun.build({entrypoints: [path], format: 'esm'})
    expect(built.success).toBe(true)
    return built.outputs[0].text()
  }
  const [discs, portrait, rings] = await Promise.all([bundle('src/gpu/planetDiscs.ts'), bundle('src/gpu/discs/portrait.ts'), bundle('src/solar/rings.ts')])
  const browser = await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  try {
    const page = await browser.newPage({viewport: {width: 800, height: 600}})
    await page.setContent('<body style="margin:0;background:#000"></body>')
    const report = await page.evaluate(async ([discCode, portraitCode, ringCode, tile]: [string, string, string, number]) => {
      const load = async (code: string) => {
        const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
        try {return await import(url)} finally {URL.revokeObjectURL(url)}
      }
      const {createPlanetDiscs, drawPlanetCanvas} = await load(discCode) as typeof import('../../src/gpu/planetDiscs')
      const {planetPortrait} = await load(portraitCode) as typeof import('../../src/gpu/discs/portrait')
      const {saturnRingProfile} = await load(ringCode) as typeof import('../../src/solar/rings')
      const saturn = saturnRingProfile()
      const base = {seed: 9, angle: .15, natural: true as const}
      const subjects: {name: string, disc: Omit<PlanetDisc, 'x' | 'y' | 'radius'>}[] = [
        {name: 'sun', disc: {...base, biome: 'magma', color: '#f0a43a', accent: '#fff2b8', shadow: '#c45a10', emissive: true, atmosphere: .48}},
        {name: 'sun-orange-corona', disc: {...base, biome: 'magma', color: '#ff7a1a', accent: '#ffcf70', shadow: '#c45a10', emissive: true}},
        {name: 'saturn', disc: {...base, biome: 'gas', color: '#c9a66b', accent: '#f1deb2', shadow: '#4a3a2a', rings: true, ringProfile: saturn, pitch: .34, atmosphere: .3}},
        {name: 'ringed', disc: {...base, biome: 'gas', color: '#a05d36', accent: '#f9d8a1', shadow: '#3f263b', rings: true, atmosphere: .4}},
        {name: 'earth', disc: {...base, biome: 'ocean', color: '#287fcb', accent: '#89e6f4', shadow: '#17477e', atmosphere: .48}},
        {name: 'thick', disc: {...base, biome: 'ocean', color: '#3a6fb0', accent: '#b6f0ff', shadow: '#102a4a', atmosphere: 1}},
        {name: 'bare', disc: {...base, biome: 'desert', color: '#806040', accent: '#c0a070', shadow: '#201810', atmosphere: 0}},
        {name: 'star2', disc: {...base, seed: 3, biome: 'crystal', color: '#9ec8ff', accent: '#ffffff', shadow: '#3355aa', emissive: true}},
      ]
      const cols = 4, rows = 2
      const atlas = document.createElement('canvas')
      atlas.width = tile * cols; atlas.height = tile * rows
      const gl = atlas.getContext('webgl2', {alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true})!
      const app = createPlanetDiscs(atlas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      const place = (i: number) => ({x: tile * (i % cols + .5), y: tile * (Math.floor(i / cols) + .5)})
      const frames = subjects.map(s => planetPortrait(s.disc, tile))
      const placed = subjects.map((s, i) => ({...s.disc, ...place(i), radius: frames[i].radius}))
      const pixels = () => {
        const data = new Uint8Array(atlas.width * atlas.height * 4)
        gl.readPixels(0, 0, atlas.width, atlas.height, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      // Natural programs compile in the background: draw until none is pending.
      for (let i = 0; i < 400; i++) {
        app.render(placed, 0)
        if (!app.pending()) break
        await new Promise(r => setTimeout(r, 50))
      }
      if (app.pending()) throw Error('natural program never linked')
      app.render(placed, 0)
      const all = pixels()
      const cell = (data: Uint8Array, stride: number, i: number) => {
        const out = new Uint8Array(tile * tile * 4)
        const {x, y} = place(i)
        for (let j = 0; j < tile; j++) {
          const sy = atlas.height - 1 - (y - tile / 2 + j)
          out.set(data.subarray((sy * stride + (x - tile / 2)) * 4, (sy * stride + (x + tile / 2)) * 4), j * tile * 4)
        }
        return out
      }
      const measure = (px: Uint8Array) => {
        let minX = tile, maxX = -1, minY = tile, maxY = -1, edge = 0, inner = 0, bodyMin = tile, bodyMax = -1
        for (let j = 0; j < tile; j++) for (let i = 0; i < tile; i++) {
          const a = px[(j * tile + i) * 4 + 3]
          const d = Math.min(i, j, tile - 1 - i, tile - 1 - j)
          if (d < 1) edge = Math.max(edge, a)
          else if (d < 3) inner = Math.max(inner, a)
          if (a > 8) {minX = Math.min(minX, i); maxX = Math.max(maxX, i); minY = Math.min(minY, j); maxY = Math.max(maxY, j)}
        }
        // Solid body: the widest run of nearly opaque pixels on the centre row.
        const row = Math.floor(tile / 2)
        for (let i = 0; i < tile; i++) if (px[(row * tile + i) * 4 + 3] > 250) {bodyMin = Math.min(bodyMin, i); bodyMax = Math.max(bodyMax, i)}
        return {edge, inner, width: (maxX - minX + 1) / tile, height: (maxY - minY + 1) / tile, body: (bodyMax - bodyMin + 1) / tile, minX, maxX}
      }
      const gpu = subjects.map((s, i) => {
        const mine = cell(all, atlas.width, i)
        // A cell drawn alone, with every neighbour absent, must be byte-identical.
        app.render([placed[i]], 0)
        const alone = cell(pixels(), atlas.width, i)
        let different = 0
        for (let k = 0; k < mine.length; k++) different += Number(mine[k] !== alone[k])
        // Everything outside this cell is unchanged by it: no pixel of another cell is touched.
        const whole = pixels()
        let leaked = 0
        for (let j = 0; j < atlas.height; j++) for (let x = 0; x < atlas.width; x++) {
          const c = place(i), inside = Math.abs(x - c.x + .5) <= tile / 2 && Math.abs((atlas.height - 1 - j) - c.y + .5) <= tile / 2
          if (!inside && whole[(j * atlas.width + x) * 4 + 3]) leaked++
        }
        return {name: s.name, ...measure(mine), different, leaked, fill: frames[i].fill}
      })
      // The same cells in software.
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = tile
      const ctx = canvas.getContext('2d', {willReadFrequently: true})!
      const soft = subjects.map((s, i) => {
        ctx.clearRect(0, 0, tile, tile)
        drawPlanetCanvas(ctx, {...s.disc, x: tile / 2, y: tile / 2, radius: frames[i].radius}, {samples: 120000})
        const data = ctx.getImageData(0, 0, tile, tile).data
        return {name: s.name, ...measure(new Uint8Array(data.buffer, data.byteOffset, data.length))}
      })
      // The old framing, for the record: radius .422 tile (.21 ringed, .275 generated rings).
      const before = subjects.map((s, i) => {
        app.render([{...placed[i], radius: tile * (s.disc.ringProfile ? .21 : s.disc.rings ? .275 : .422)}], 0)
        return {name: s.name, ...measure(cell(pixels(), atlas.width, i))}
      })
      // Old framing in one atlas: how many pixels of each cell differ from the same disc drawn alone.
      const old = placed.map((d, i) => ({...d, radius: tile * (subjects[i].disc.ringProfile ? .21 : subjects[i].disc.rings ? .275 : .422)}))
      app.render(old, 0)
      const together = pixels()
      const bled = subjects.map((s, i) => {
        const mine = cell(together, atlas.width, i)
        app.render([old[i]], 0)
        const alone = cell(pixels(), atlas.width, i)
        let n = 0
        for (let k = 3; k < mine.length; k += 4) n += Number(mine[k] !== alone[k])
        return {name: s.name, pixels: n}
      })
      app.dispose()
      return {gpu, soft, before, bled}
    }, [discs, portrait, rings, TILE] as [string, string, string, number])
    if (process.env.ORBCRAFT_PORTRAIT_LOG) console.log(JSON.stringify(report))
    // Pixels the old framing let a neighbour's corona or ring put into a cell (information only; the old radii are not supported).
    if (process.env.ORBCRAFT_PORTRAIT_LOG) console.log(JSON.stringify(report.bled))
    for (const kind of ['gpu', 'soft'] as const) for (const r of report[kind]) {
      // Outermost pixel row transparent, the next two rows faint at most: the corona and ring end inside the cell.
      expect([kind, r.name, r.edge]).toEqual([kind, r.name, 0])
      // Soft edges (corona, atmosphere) fade out before the cell does; only a measured ring ends hard.
      if (r.name !== 'saturn') expect(r.inner).toBeLessThanOrEqual(10)
      expect(r.width).toBeLessThan(1)
    }
    for (const r of report.gpu) {
      expect([r.name, 'identical alone', r.different]).toEqual([r.name, 'identical alone', 0])
      expect([r.name, 'no leak', r.leaked]).toEqual([r.name, 'no leak', 0])
    }
    const byName = (list: {name: string}[]) => Object.fromEntries(list.map(r => [r.name, r])) as Record<string, (typeof report.gpu)[number]>
    const gpu = byName(report.gpu), soft = byName(report.soft), before = byName(report.before)
    // The star's whole corona is visible; the old framing cut it at the cell.
    for (const name of ['sun', 'sun-orange-corona', 'star2']) {
      expect(gpu[name].width).toBeGreaterThan(.9)
      expect(gpu[name].body).toBeGreaterThan(.45)
      expect(soft[name].width).toBeGreaterThan(.9)
      expect(before[name].edge).toBeGreaterThan(0)
    }
    // The measured ring spans the cell and ends inside it; the planet still reads.
    expect(gpu.saturn.width).toBeGreaterThan(.85)
    expect(gpu.saturn.body).toBeGreaterThan(.2)
    for (const name of ['earth', 'bare']) expect(gpu[name].body).toBeGreaterThan(.8)
    expect(gpu.thick.body).toBeGreaterThan(.75)
  } finally {
    await browser.close()
  }
}, 120_000)
