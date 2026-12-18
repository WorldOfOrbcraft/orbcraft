import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {join} from 'node:path'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

runWebGL('natural discs: default path intact, day and night, no speckle, emitters, ring shadows, strokes', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const module = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]})
  try {
    const page = await browser.newPage({viewport: {width: 640, height: 480}})
    await page.setContent('<body style="margin:0;background:#080c19"><canvas width="640" height="480"></canvas></body>')
    const results = await page.evaluate(async code => {
      const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      const canvas = document.querySelector('canvas')!
      const app = createPlanetDiscs(canvas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      const gl = canvas.getContext('webgl2')!
      const W = canvas.width, H = canvas.height

      async function draw(bodies: readonly Disc[], time = 1) {
        app!.render(bodies, time)
        for (let i = 0; i < 600 && app!.pending(); i++) {
          await new Promise(resolve => setTimeout(resolve, 25))
          app!.render(bodies, time)
        }
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const at = (image: Uint8Array, x: number, y: number) => {
        const i = ((H - 1 - Math.round(y)) * W + Math.round(x)) * 4
        return [image[i], image[i + 1], image[i + 2], image[i + 3]]
      }
      const luma = (p: number[]) => .2126 * p[0] + .7152 * p[1] + .0722 * p[2]
      const changed = (a: Uint8Array, b: Uint8Array) => {
        let count = 0
        for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i+1] !== b[i+1] || a[i+2] !== b[i+2] || a[i+3] !== b[i+3]) count++
        return count
      }
      // Pixels brighter than every one of their eight neighbors: isolated dots, not lines or rims.
      function speckles(image: Uint8Array, cx: number, cy: number, r: number) {
        let count = 0
        for (let y = cy - r * .8; y < cy + r * .8; y++) for (let x = cx - r * .8; x < cx + r * .8; x++) {
          if (Math.hypot(x - cx, y - cy) > r * .8) continue
          const center = luma(at(image, x, y))
          let brightest = 0
          for (const [dx, dy] of [[-1,-1],[0,-1],[1,-1],[-1,0],[1,0],[-1,1],[0,1],[1,1]]) brightest = Math.max(brightest, luma(at(image, x + dx, y + dy)))
          if (center - brightest > 12) count++
        }
        return count
      }

      const ocean = {x: 160, y: 240, radius: 120, seed: 41, angle: .3, biome: 'ocean', color: '#2776b5', accent: '#9cd7e2',
        shadow: '#183e75', atmosphere: .48, light: [1, 0, 0]} as Disc
      const crystal = {...ocean, x: 470, y: 240, seed: 7, biome: 'crystal', color: '#c060c8', accent: '#f7aeed',
        shadow: '#4a2860', atmosphere: .3, light: [-.62, .55, .78]} as Disc
      const legacy = [ocean, crystal]

      const legacyFirst = await draw(legacy)
      const naturalScene = await draw(legacy.map(disc => ({...disc, natural: true})))
      const legacyAgain = await draw(legacy)
      const mixed = await draw([ocean, {...crystal, natural: true}])
      const oceanOnly = await draw([ocean])
      let oceanRegionDelta = 0
      for (let y = 100; y < 380; y++) for (let x = 20; x < 300; x++) {
        if (at(mixed, x, y).join() !== at(oceanOnly, x, y).join()) oceanRegionDelta++
      }

      const crystalSpeckle = {legacy: speckles(legacyFirst, 470, 240, 120), natural: speckles(naturalScene, 470, 240, 120)}
      const day = at(naturalScene, 160 + 72, 240), night = at(naturalScene, 160 - 72, 240)
      const replay = changed(naturalScene, await draw(legacy.map(disc => ({...disc, natural: true}))))
      const reseeded = changed(naturalScene, await draw(legacy.map(disc => ({...disc, natural: true, seed: disc.seed + 1}))))
      const staticTime = changed(await draw([{...ocean, natural: true}], 0), await draw([{...ocean, natural: true}], 260))

      const rock = {...ocean, x: 320, y: 240, radius: 150, seed: 9, biome: 'metal', color: '#aaa9a2', accent: '#e7e3d8',
        shadow: '#605e5a', atmosphere: 0, light: [-.62, .55, .78]} as Disc
      const rockSpeckle = {legacy: speckles(await draw([rock]), 320, 240, 150), natural: speckles(await draw([{...rock, natural: true}]), 320, 240, 150)}

      const sun = {x: 320, y: 240, radius: 80, seed: 1, angle: 0, biome: 'magma', color: '#f8bb43', accent: '#fff2ad',
        shadow: '#d86422', atmosphere: 0, emissive: true} as Disc
      const sunA = await draw([{...sun, light: [1, 0, 0]}])
      const sunB = await draw([{...sun, light: [-.3, -.8, -.5]}])
      const star = {lightIndependent: changed(sunA, sunB), center: at(sunA, 320, 240), corona: at(sunA, 320 + 120, 240),
        outside: at(sunA, 320 + 170, 240)}

      // Ring axis of the disc shaders (view space, y up): find a planet point in the rings' shadow that the rings do not cover.
      const axis = [.25224, -.78641, .56384]
      const light = [-.8, .5, .2]
      const norm = Math.hypot(...light)
      const L = light.map(v => v / norm)
      const ringed = {...ocean, x: 320, y: 240, radius: 110, seed: 12, angle: .2, biome: 'gas', color: '#d2b983',
        accent: '#f5e5b7', shadow: '#8b704e', atmosphere: .4, rings: true, natural: true, light} as Disc
      const dot = (a: number[], b: number[]) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
      let shaded: [number, number] | undefined
      let unlitRing: [number, number] | undefined
      for (let py = -.9; py <= .9 && !shaded; py += .02) for (let px = -.9; px <= .9; px += .02) {
        const depth = Math.sqrt(Math.max(0, 1 - px*px - py*py))
        if (depth < .3) continue
        const z = -(axis[0]*px + axis[1]*py) / axis[2]
        const ringR = Math.hypot(px, py, z)
        if (z >= 0 && ringR > 1.12 && ringR < 1.98) continue
        const s = [px, py, depth]
        const t = -dot(axis, s) / dot(axis, L)
        if (t <= 0) continue
        const r = Math.hypot(s[0] + t*L[0], s[1] + t*L[1], s[2] + t*L[2])
        if (r > 1.3 && r < 1.45) { shaded = [320 + px * 110, 240 - py * 110]; break }
      }
      // A ring point behind the planet from the light; the light turned 180 degrees about the ring axis keeps its incidence.
      const e1Length = Math.hypot(axis[1], axis[0])
      const e1 = [axis[1] / e1Length, -axis[0] / e1Length, 0]
      const e2 = [axis[1]*e1[2] - axis[2]*e1[1], axis[2]*e1[0] - axis[0]*e1[2], axis[0]*e1[1] - axis[1]*e1[0]]
      for (let rr = 1.25; rr < 1.85 && !unlitRing; rr += .05) for (let a = 0; a < Math.PI * 2 && !unlitRing; a += .01) {
        const q = e1.map((_, i) => rr * (Math.cos(a) * e1[i] + Math.sin(a) * e2[i]))
        if (Math.hypot(q[0], q[1]) < 1.08) continue
        const toward = dot(q, L)
        if (toward < -.2 && Math.hypot(q[0] - toward*L[0], q[1] - toward*L[1], q[2] - toward*L[2]) < .85) unlitRing = [320 + q[0] * 110, 240 - q[1] * 110]
      }
      const k = 2 * dot(axis, L)
      const turned = L.map((v, i) => k * axis[i] - v)
      const withRings = await draw([ringed])
      const withoutRings = await draw([{...ringed, rings: false}])
      const turnedRings = await draw([{...ringed, light: turned as [number, number, number]}])
      const rings = {
        shaded: shaded && [luma(at(withRings, ...shaded)), luma(at(withoutRings, ...shaded))],
        planetShadow: unlitRing && [luma(at(withRings, ...unlitRing)), luma(at(turnedRings, ...unlitRing))],
      }

      const ground = {...ocean, x: 320, y: 240, radius: 120, seed: 13, angle: 0, biome: 'desert', color: '#b7593c',
        accent: '#e9a478', shadow: '#6f3028', atmosphere: 0, natural: true, light: [-.62, .55, .78]} as Disc
      const paint = at(await draw([{...ground, strokes: [{lon: 0, lat: 0, radius: .15, color: '#ff0000', strength: 1, mode: 'paint'}]}]), 320, 240)
      const dark = {...ground, light: [0, 0, -1]} as Disc
      const lavaNight = at(await draw([{...dark, strokes: [{lon: 0, lat: 0, radius: .2, color: '#ff8020', strength: 1, mode: 'lava'}]}]), 320, 240)
      const bareNight = at(await draw([dark]), 320, 240)

      // A lost context drops compiled and compiling variants; the restored one rebuilds them to the same pixels.
      const lose = gl.getExtension('WEBGL_lose_context')
      if (!lose) throw Error('Test requires WEBGL_lose_context')
      const lost = new Promise(resolve => canvas.addEventListener('webglcontextlost', resolve, {once: true}))
      lose.loseContext()
      await lost
      const restored = new Promise(resolve => canvas.addEventListener('webglcontextrestored', resolve, {once: true}))
      await new Promise(resolve => setTimeout(resolve, 50))
      lose.restoreContext()
      await restored
      const recovery = changed(naturalScene, await draw(legacy.map(disc => ({...disc, natural: true}))))

      const image = (() => {
        const out = document.createElement('canvas')
        out.width = W; out.height = H
        const context = out.getContext('2d')!
        context.fillStyle = '#080c19'; context.fillRect(0, 0, W, H)
        return out
      })()
      app.render(legacy.map(disc => ({...disc, natural: true})), 1)
      image.getContext('2d')!.drawImage(canvas, 0, 0)
      const error = gl.getError()
      app.dispose()
      return {
        png: image.toDataURL('image/png'), error, legacyStable: changed(legacyFirst, legacyAgain),
        naturalDiffers: changed(legacyFirst, naturalScene), oceanRegionDelta, crystalSpeckle, rockSpeckle,
        day: luma(day), night: luma(night), nightAlpha: night[3], replay, reseeded, staticTime, star, rings,
        paint, lavaNight, bareNight, recovery,
      }
    }, module)
    const {png, ...measurements} = results
    console.log(JSON.stringify(measurements))
    if (process.env.ORBCRAFT_DISC_SCREENSHOT_DIR) {
      await Bun.write(join(process.env.ORBCRAFT_DISC_SCREENSHOT_DIR, 'natural.png'), Buffer.from(png.split(',')[1], 'base64'))
    }
    expect(results.error).toBe(0)
    // The default program renders the same bytes before and after natural discs, and beside one in a frame.
    expect(results.legacyStable).toBe(0)
    expect(results.oceanRegionDelta).toBe(0)
    expect(results.naturalDiffers).toBeGreaterThan(20000)
    // Day and night: a lit side, and a night side dark yet above the #080c19 sky.
    expect(results.nightAlpha).toBe(255)
    expect(results.day).toBeGreaterThan(results.night * 4)
    expect(results.night).toBeGreaterThan(13)
    expect(results.night).toBeLessThan(45)
    // Isolated bright pixels (the speckle of the default glint) are mostly gone.
    expect(results.crystalSpeckle.natural).toBeLessThan(Math.max(8, results.crystalSpeckle.legacy * .25))
    expect(results.rockSpeckle.natural).toBeLessThan(Math.max(8, results.rockSpeckle.legacy * .25))
    expect(results.replay).toBe(0)
    expect(results.reseeded).toBeGreaterThan(5000)
    expect(results.staticTime).toBe(0)
    expect(results.recovery).toBe(0)
    // Emitters ignore the light, are bright at the center and fade out by about two radii.
    expect(results.star.lightIndependent).toBe(0)
    expect(Math.min(...results.star.center.slice(0, 3))).toBeGreaterThan(200)
    expect(results.star.corona[3]).toBeGreaterThan(8)
    expect(results.star.outside[3]).toBe(0)
    // Rings shadow the planet, and the planet shadows the rings.
    expect(results.rings.shaded).toBeDefined()
    expect(results.rings.shaded![0]).toBeLessThan(results.rings.shaded![1] * .8)
    expect(results.rings.planetShadow).toBeDefined()
    expect(results.rings.planetShadow![0]).toBeLessThan(results.rings.planetShadow![1] * .6)
    // Strokes keep working: paint shows, a lava brush glows on the night side.
    expect(results.paint[0]).toBeGreaterThan(results.paint[1] * 2.5)
    expect(results.lavaNight[0]).toBeGreaterThan(120)
    expect(results.bareNight[0]).toBeLessThan(45)
  } finally {
    await browser.close()
  }
}, 120000)
