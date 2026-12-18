import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {join} from 'node:path'
import {naturalFragment} from '../../src/gpu/discs/natural'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

test('photographic natural material: no emissive crystal seams, airless regolith scattering, planetshine', () => {
  const source = naturalFragment(false)
  const crystal = source.slice(source.indexOf('if (uBiome == 7) {'), source.indexOf('if (uBiome == 2) {'))
  // Crystal reads as lit rock: no emission and no per-facet rainbow tint in its block.
  expect(crystal).not.toMatch(/\bglow\s*=/)
  expect(crystal).not.toContain('sin(dot(p, grain)')
  expect(source).toContain('float lommel = ')
  expect(source).toContain('planetshine')
  // One crater call site serves rock, ice and crystal.
  expect(source.match(/\bcraterField\(/g)!.length - 1).toBe(1)
})

runWebGL('photographic natural material in Chromium: measurable light, muted palettes, sparse incandescence, calm bands', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const module = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']})
  try {
    const page = await browser.newPage({viewport: {width: 256, height: 256}})
    await page.setContent('<body style="margin:0;background:#080c19"><canvas width="256" height="256"></canvas></body>')
    const result = await page.evaluate(async code => {
      const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      const canvas = document.querySelector('canvas')!
      const app = createPlanetDiscs(canvas)!
      const gl = canvas.getContext('webgl2')!
      const W = 256, H = 256, R = 100
      async function draw(disc: Disc) {
        app.render([disc], 1)
        for (let i = 0; i < 2400 && app.pending(); i++) {
          await new Promise(resolve => setTimeout(resolve, 25))
          app.render([disc], 1)
        }
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        return data
      }
      const luma = (d: Uint8Array, i: number) => .2126 * d[i] + .7152 * d[i + 1] + .0722 * d[i + 2]
      function stats(d: Uint8Array) {
        let sx = 0, sy = 0, sw = 0, sat = 0, lit = 0, hot = 0, streak = 0, rows = 0, n = 0
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const dx = x + .5 - W / 2, dy = y + .5 - H / 2
          if (Math.hypot(dx, dy) > R * .92) continue
          const i = (y * W + x) * 4, l = luma(d, i)
          n++
          sx += l * dx; sy += l * dy; sw += l
          if (l > 150) hot++
          if (l > 40) {
            const max = Math.max(d[i], d[i + 1], d[i + 2]), min = Math.min(d[i], d[i + 1], d[i + 2])
            sat += (max - min) / max
            lit++
          }
          if (Math.hypot(dx, dy) < R * .6 && x + 1 < W) {streak += Math.abs(luma(d, i + 4) - l); rows++}
        }
        // readPixels rows run bottom-up, so +y is up, as the light vector's y.
        return {centroid: [sx / sw / R, sy / sw / R], saturation: sat / Math.max(1, lit), hot: hot / n, streak: streak / rows}
      }
      const base = {x: 128, y: 128, radius: R, angle: .4, pitch: .12, natural: true} as const
      const bodies: Record<string, Disc> = {
        ocean: {...base, seed: 11, biome: 'ocean', color: '#287fcb', accent: '#89e6f4', shadow: '#17477e', atmosphere: .6} as Disc,
        crystal: {...base, seed: 7, biome: 'crystal', color: '#a75ed2', accent: '#f8abef', shadow: '#632f83', atmosphere: .1, textureScale: 2.2} as Disc,
        magma: {...base, seed: 5, biome: 'magma', color: '#ef572d', accent: '#ffd05a', shadow: '#922a26', atmosphere: .15, textureScale: 1.4} as Disc,
        ice: {...base, seed: 42, biome: 'ice', color: '#8bc9e8', accent: '#ecfbff', shadow: '#547caa', atmosphere: .2, textureScale: .8} as Disc,
        gas: {...base, seed: 19, biome: 'gas', color: '#df995c', accent: '#ffedbf', shadow: '#8e483d', atmosphere: .9, textureScale: .7} as Disc,
        metal: {...base, seed: 9, biome: 'metal', color: '#82909f', accent: '#d8e0e8', shadow: '#3d4a5d', atmosphere: .05, textureScale: 1.8} as Disc,
      }
      const out: Record<string, unknown> = {}
      for (const [name, disc] of Object.entries(bodies)) {
        const left = stats(await draw({...disc, light: [-.8, .3, .52]}))
        const right = stats(await draw({...disc, light: [.8, -.3, .52]}))
        const front = stats(await draw({...disc, light: [0, 0, 1]}))
        out[name] = {left: left.centroid, right: right.centroid, saturation: front.saturation, hot: front.hot, streak: front.streak}
      }
      // The dark face of the rings in front of the planet, with and without light reaching its lit face.
      const ringed = {...bodies.gas, radius: 70, rings: true, light: [-.62, .42, .66]} as Disc
      const ring = await draw(ringed)
      let ringLuma = 0, count = 0
      const axis = [.25224, -.78641, .56384]
      for (let a = 0; a < Math.PI * 2; a += .02) {
        // A point at ring radius 1.75 on the near (z > 0) half, outside the planet.
        const e1 = [axis[1], -axis[0], 0].map(v => v / Math.hypot(axis[0], axis[1]))
        const e2 = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]]
        const q = e1.map((_, i) => 1.75 * (Math.cos(a) * e1[i] + Math.sin(a) * e2[i]))
        if (q[2] <= 0 || Math.hypot(q[0], q[1]) < 1.1) continue
        const x = Math.round(128 + q[0] * 70), y = Math.round(128 + q[1] * 70)
        ringLuma += luma(ring, (y * W + x) * 4)
        count++
      }
      out.ringDarkFace = ringLuma / Math.max(1, count)
      const png = canvas.toDataURL('image/png')
      app.dispose()
      return {out, error: gl.getError(), png}
    }, module)
    console.log(JSON.stringify(result.out))
    if (process.env.ORBCRAFT_DISC_SCREENSHOT_DIR) {
      await Bun.write(join(process.env.ORBCRAFT_DISC_SCREENSHOT_DIR, 'photographic.png'), Buffer.from(result.png.split(',')[1], 'base64'))
    }
    expect(result.error).toBe(0)
    const m = result.out as Record<string, {left: number[], right: number[], saturation: number, hot: number, streak: number}> & {ringDarkFace: number}
    // Baseline before the photographic pass (2026-12-17, same probe): ocean saturation .48, crystal saturation .47
    // and hot share .072, magma hot share .165, gas row streak 1.72, ring dark face 37.
    for (const name of ['ocean', 'crystal', 'ice', 'gas', 'metal']) {
      // The light direction can be read back from the image: the brightness centroid follows the sun.
      expect(m[name].left[0]).toBeLessThan(-.08)
      expect(m[name].right[0]).toBeGreaterThan(.08)
      expect(m[name].left[1]).toBeGreaterThan(m[name].right[1])
    }
    // A lava world's glow ignores the sun, but its sunlit crust still moves the centroid toward the light.
    expect(m.magma.right[0] - m.magma.left[0]).toBeGreaterThan(.05)
    // Photographic palettes: the violet crystal and the ocean world stay well short of poster saturation.
    expect(m.crystal.saturation).toBeLessThan(.44)
    expect(m.ocean.saturation).toBeLessThan(.4)
    // Crystal has no glowing seams or blown facets; incandescence on a lava world is sparse, yet it still shows.
    expect(m.crystal.hot).toBeLessThan(.02)
    expect(m.magma.hot).toBeLessThan(.06)
    expect(m.magma.hot).toBeGreaterThan(.001)
    // Gas bands are calm along the flow: little pixel-to-pixel change across a row.
    expect(m.gas.streak).toBeLessThan(1.4)
    // The rings' dark face stays above the #080c19 sky (planetshine).
    expect(m.ringDarkFace).toBeGreaterThan(14)
  } finally {
    await browser.close()
  }
}, 600_000)
