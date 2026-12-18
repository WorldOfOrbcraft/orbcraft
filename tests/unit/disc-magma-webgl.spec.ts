import {chromium} from 'playwright'
import {expect, test} from 'bun:test'
import {join} from 'node:path'
import {magmaMaterial} from '../../src/gpu/discs/magma'

const runWebGL = process.env.ORBCRAFT_DISC_WEBGL === '1' ? test : test.skip

test('magma material keeps one copy of each expensive search and loops the compiler keeps flat', () => {
  const code = magmaMaterial.replace(/\/\/.*$/gm, '')
  const count = (pattern: RegExp) => code.match(pattern)?.length ?? 0
  // noiseD() inlines eight hashes per call site. The cell search is the one cells() runs, flattened with the joint
  // generations into a single loop: calling cells() inside a loop nests two dynamic loops, which measured about
  // 2 s more D3D compile time. Loop bounds read a uniform (ndLimit), so drivers keep one body instead of unrolling.
  expect(count(/\bcells\(/g)).toBe(0)
  expect(count(/\bnoiseD\(/g)).toBe(1)
  expect(count(/\bndFbmD?\(/g)).toBe(0)
  const loops = code.match(/for \(int \w+ = 0; \w+ < [^;]+;/g) ?? []
  expect(loops.length).toBe(2)
  for (const loop of loops) expect(loop).toContain('ndLimit(')
  // Neither loop contains another: each body closes before the next loop starts.
  const bodies = code.split(/for \(int /).slice(1).map(rest => {
    let depth = 0
    for (let i = rest.indexOf('{'); i < rest.length; i++) {
      if (rest[i] === '{') depth++
      else if (rest[i] === '}' && --depth === 0) return rest.slice(0, i)
    }
    return rest
  })
  for (const body of bodies) expect(body.includes('for (')).toBe(false)
})

/**
 * Probe a natural magma disc from orbit down to a grazing surface lens (docs/disc-magma.md). Before the realistic
 * pass (2026-12-18, same probe, SwiftShader): near-view detail .72 and grazing-lens detail .27-.42 (flat crust),
 * light-swap response .16 near the ground; the far disc kept hot share .019.
 */
runWebGL('magma discs: recognizable from orbit, rough and lit close up, continuous zoom, stable under motion', async () => {
  const built = await Bun.build({entrypoints: ['src/gpu/planetDiscs.ts'], format: 'esm'})
  expect(built.success).toBe(true)
  const module = await built.outputs[0].text()
  const browser = await chromium.launch({headless: true, args: [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  ]})
  try {
    const page = await browser.newPage({viewport: {width: 256, height: 256}})
    await page.setContent('<body style="margin:0;background:#000"><canvas width="256" height="256"></canvas></body>')
    const result = await page.evaluate(async code => {
      const url = URL.createObjectURL(new Blob([code], {type: 'text/javascript'}))
      const {createPlanetDiscs} = await import(url) as typeof import('../../src/gpu/planetDiscs')
      URL.revokeObjectURL(url)
      type Disc = import('../../src/gpu/planetDiscs').PlanetDisc
      const canvas = document.querySelector('canvas')!
      const app = createPlanetDiscs(canvas)
      if (!app) throw Error('WebGL2 disc renderer unavailable')
      const gl = canvas.getContext('webgl2')!
      const W = canvas.width, H = canvas.height
      async function draw(disc: Disc, time = 1) {
        app!.render([disc], time)
        for (let i = 0; i < 2400 && app!.pending(); i++) {
          await new Promise(resolve => setTimeout(resolve, 25))
          app!.render([disc], time)
        }
        const data = new Uint8Array(W * H * 4)
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, data)
        const luma = new Float32Array(W * H), hot = new Uint8Array(W * H), solid = new Uint8Array(W * H)
        for (let i = 0; i < W * H; i++) {
          const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2]
          luma[i] = .2126 * r + .7152 * g + .0722 * b
          hot[i] = r > 200 && r > b + 60 ? 1 : 0
          solid[i] = data[i * 4 + 3] > 250 ? 1 : 0
        }
        return {luma, hot, solid}
      }
      type Frame = Awaited<ReturnType<typeof draw>>
      // Mean absolute Laplacian: how much resolved structure the surface shows.
      function detail({luma, solid}: Frame) {
        let sum = 0, count = 0
        for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
          const i = y * W + x
          if (!solid[i]) continue
          sum += Math.abs(4 * luma[i] - luma[i - 1] - luma[i + 1] - luma[i - W] - luma[i + W])
          count++
        }
        return sum / Math.max(1, count)
      }
      const share = ({hot, solid}: Frame) => {
        let h = 0, s = 0
        for (let i = 0; i < W * H; i++) if (solid[i]) {s++; h += hot[i]}
        return h / Math.max(1, s)
      }
      const difference = (a: Frame, b: Frame) => {
        let sum = 0, count = 0
        for (let i = 0; i < W * H; i++) if (a.solid[i] && b.solid[i]) {sum += Math.abs(a.luma[i] - b.luma[i]); count++}
        return sum / Math.max(1, count)
      }
      // Change under a sub-pixel horizontal shift d, relative to what the horizontal gradient predicts. A filtered
      // image moves by about its gradient times d (ratio near one); aliased detail changes more and shimmers.
      function shimmer(a: Frame, b: Frame, d: number) {
        let change = 0, predicted = 0
        for (let y = 0; y < H; y++) for (let x = 1; x < W - 1; x++) {
          const i = y * W + x
          if (!a.solid[i - 1] || !a.solid[i + 1] || !b.solid[i]) continue
          change += Math.abs(a.luma[i] - b.luma[i])
          predicted += .5 * Math.abs(a.luma[i + 1] - a.luma[i - 1]) * d
        }
        return change / Math.max(1e-6, predicted)
      }
      // Zoom by f about the canvas centre with bilinear resampling, to compare consecutive zoom steps in place.
      function zoomed(frame: Frame, f: number) {
        const luma = new Float32Array(W * H)
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const sx = W / 2 + (x + .5 - W / 2) / f - .5, sy = H / 2 + (y + .5 - H / 2) / f - .5
          const x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0
          const at = (u: number, v: number) => frame.luma[Math.min(H - 1, Math.max(0, v)) * W + Math.min(W - 1, Math.max(0, u))]
          luma[y * W + x] = (1 - fy) * ((1 - fx) * at(x0, y0) + fx * at(x0 + 1, y0)) + fy * ((1 - fx) * at(x0, y0 + 1) + fx * at(x0 + 1, y0 + 1))
        }
        return {...frame, luma}
      }

      const base = {x: 128, y: 128, seed: 5, angle: .4, pitch: .12, natural: true, biome: 'magma', color: '#ef572d',
        accent: '#ffd05a', shadow: '#922a26', atmosphere: .15, textureScale: 1.4, light: [-.6, .45, .66]} as Disc
      const far = await draw({...base, radius: 90})
      const farAgain = await draw({...base, radius: 90})
      // Looking straight down near the disc centre, close enough that the shared terrain sum has run out.
      const near = {...base, radius: 20000, y: 128 + 20000 * .35} as Disc
      const nearFrame = await draw(near)
      const nearShift = await draw({...near, angle: near.angle + .35 / near.radius})
      // The same sun elevation from the opposite azimuth: a flat crust looks the same, relief does not.
      const swapped = await draw({...near, light: [.6, .45, .66]})
      // Grazing lens at 600 m on a 6000 km body.
      const tilt = .12, c = 1.0001
      const lens = {...base, radius: 200, light: [-.45, .8, .4],
        lens: {center: [0, -c * Math.cos(tilt), -c * Math.sin(tilt)], x: 128, y: 60, focal: 220, axes: [[1, 0, 0], [0, 1, 0], [0, 0, 1]]}} as Disc
      const lensFrame = await draw(lens)
      // Continuous zoom across more than one octave of the sliding detail windows (2 and 2.7 per step).
      const steps: number[] = []
      let previous: Frame | undefined
      for (let k = 0; k <= 24; k++) {
        const radius = 4000 * Math.pow(1.05, k)
        const frame = await draw({...base, radius, y: 128 + radius * .35})
        if (previous) steps.push(difference(zoomed(previous, 1.05), frame))
        previous = frame
      }
      const sorted = [...steps].sort((a, b) => a - b)
      app.dispose()
      return {
        error: gl.getError(),
        farHot: share(far), farDetail: detail(far), farRepeat: difference(far, farAgain),
        nearDetail: detail(nearFrame), nearShimmer: shimmer(nearFrame, nearShift, .35),
        lightResponse: difference(nearFrame, swapped), lensDetail: detail(lensFrame), lensHot: share(lensFrame),
        zoomMedian: sorted[sorted.length >> 1], zoomMax: sorted[sorted.length - 1],
      }
    }, module)
    console.log(JSON.stringify(result))
    if (process.env.ORBCRAFT_DISC_SCREENSHOT_DIR) await Bun.write(join(process.env.ORBCRAFT_DISC_SCREENSHOT_DIR, 'magma.json'), JSON.stringify(result))
    expect(result.error).toBe(0)
    // From orbit: a dark lava world with sparse incandescence, rendered identically twice.
    expect(result.farRepeat).toBe(0)
    expect(result.farHot).toBeGreaterThan(.004)
    expect(result.farHot).toBeLessThan(.05)
    // Close up the crust keeps resolving (before: .72 near, .27-.42 grazing) and its relief follows the sun.
    expect(result.nearDetail).toBeGreaterThan(3)
    expect(result.lensDetail).toBeGreaterThan(1.5)
    expect(result.lightResponse).toBeGreaterThan(1.5)
    // Filtered detail moves with the surface instead of shimmering.
    expect(result.nearShimmer).toBeLessThan(1.6)
    // No zoom step pops: the largest change between 5 % zoom steps stays near the typical one.
    expect(result.zoomMax).toBeLessThan(2.5 * result.zoomMedian + 1)
  } finally {
    await browser.close()
  }
}, 900_000)
