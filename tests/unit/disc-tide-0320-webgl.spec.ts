import {chromium} from 'playwright'
import {expect, test} from 'bun:test'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

// 0.32: `PlanetDisc.tide` in view coordinates and on lens discs, on the GPU (SwiftShader).
runWebGL('WebGL2 tidal discs: a view direction draws its body figure, and a lens disc draws the ellipsoid that picking uses', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const module = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  try {
    const page = await browser.newPage({viewport: {width: 400, height: 320}})
    await page.setContent('<body style="margin:0"><canvas width="400" height="320"></canvas></body>')
    const result = await page.evaluate(async code => {
      const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
      const discs = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      type V3 = [number, number, number]
      const canvas = document.querySelector('canvas')!
      const app = discs.createPlanetDiscs(canvas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      const gl = canvas.getContext('webgl2')!
      const W = canvas.width, H = canvas.height
      async function draw(bodies: readonly Disc[]) {
        app!.render(bodies, 1)
        for (let i = 0; i < 800 && app!.pending(); i++) {await new Promise(r => setTimeout(r, 25)); app!.render(bodies, 1)}
        app!.render(bodies, 1)
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const alpha = (image: Uint8Array, x: number, y: number) => image[((H - 1 - y) * W + x) * 4 + 3]
      const equal = (a: Uint8Array, b: Uint8Array) => a.every((v, i) => v === b[i])
      function extent(image: Uint8Array) {
        let left = W, right = -1, top = H, bottom = -1
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (alpha(image, x, y) >= 128) {
          left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y)
        }
        return {width: right - left + 1, height: bottom - top + 1}
      }
      const surface = document.createElement('canvas'); surface.width = 128; surface.height = 64
      const g = surface.getContext('2d')!
      for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {g.fillStyle = `rgb(${(x * 9) % 255},${(y * 17) % 255},120)`; g.fillRect(x, y, 1, 1)}
      const base: Disc = {x: 200, y: 160, radius: 110, seed: 7, angle: .6, pitch: .25, biome: 'desert', color: '#806040', accent: '#c0a070', shadow: '#201810', atmosphere: 0}
      const straight = {center: [0, 0, -3.5] as V3, x: 200, y: 160, focal: 360, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as [V3, V3, V3]}
      const turned = {center: [.2, -.1, -3.6] as V3, x: 200, y: 160, focal: 360, axes: [[.98, .1, -.17], [-.08, .99, .1], [.18, -.09, .98]] as [V3, V3, V3]}
      const direction: V3 = [.5, -.4, .3]
      const sameAsBody: boolean[] = []
      for (const lens of [undefined, turned]) for (const surfaceImage of [undefined, surface]) {
        const disc = {...base, lens, surfaceImage}
        const view = await draw([{...disc, tide: {direction, elongation: .3}}])
        const body = await draw([{...disc, tide: {axis: discs.viewToBodyOnPlanetDisc(disc, direction), elongation: .3}}])
        sameAsBody.push(equal(view, body))
      }
      const sphere = extent(await draw([{...base, lens: straight}]))
      const across = {...base, lens: straight, tide: {direction: [1, 0, 0] as V3, elongation: .3}}
      const figure = extent(await draw([across]))
      // Every covered pixel picks a location and every empty one none, but for the antialiased rim.
      const picked = {covered: 0, missed: 0, empty: 0, stray: 0}
      for (const disc of [across, {...base, lens: turned, surfaceImage: surface, tide: {direction: [.4, .7, .2] as V3, elongation: .3}}]) {
        const image = await draw([disc])
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const a = alpha(image, x, y), hit = discs.locateOnPlanetDisc(disc, x + .5, y + .5)
          if (a >= 250) {picked.covered++; if (!hit) picked.missed++}
          else if (a === 0) {picked.empty++; if (hit) picked.stray++}
        }
      }
      return {sameAsBody, sphere, figure, picked}
    }, module)
    expect(result.sameAsBody).toEqual([true, true, true, true])
    // Centred on the optical axis at distance d = 3.5 radii, focal f = 360 px. A sphere spans 2f/√(d² − 1); the
    // figure (ε = 0.3: semiaxes 1 across, c = 0.75 up and in depth) 2f/√(d² − c²) across and 2fc/√(d² − c²) up.
    const f = 360, d = 3.5, c = .75
    expect(Math.abs(result.sphere.width - 2 * f / Math.sqrt(d * d - 1))).toBeLessThanOrEqual(2)
    expect(Math.abs(result.figure.width - 2 * f / Math.sqrt(d * d - c * c))).toBeLessThanOrEqual(2)
    expect(Math.abs(result.figure.height - 2 * f * c / Math.sqrt(d * d - c * c))).toBeLessThanOrEqual(2)
    expect(result.picked.covered).toBeGreaterThan(20000)
    expect(result.picked.missed).toBe(0)
    expect(result.picked.stray).toBe(0)
  } finally {
    await browser.close()
  }
}, 300000)
