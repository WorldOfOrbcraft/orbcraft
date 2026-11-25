import {expect, test} from '@playwright/test'
import {mkdirSync, writeFileSync} from 'node:fs'
import {resolveQuality, type QualityPreset} from '../../src/core/quality'

test.use({deviceScaleFactor: 2.5})
test('performance: demand rendering, scale, LOD and stable resources', async ({page}, info) => {
  test.setTimeout(180000)
  const results: unknown[] = [], errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {if (message.type() === 'error') errors.push(message.text())})
  const cases = ['sphere', 'quadtree', 'canvas'].flatMap(backend => [...[100, 1000, 10000].map(points => ({backend, points, quality: 'balanced'})), ...['performance', 'quality'].map(quality => ({backend, points: 1000, quality}))])
  for (const {backend, points, quality} of cases) {
    await page.goto(`/perf.html?backend=${backend}&points=${points}&quality=${quality}`)
    const output = page.getByRole('region').locator('canvas').nth(backend === 'canvas' ? 1 : 0)
    await expect(output).toHaveAttribute('data-render-count', /[1-9]/)
    if (backend === 'canvas') await expect(page.getByRole('region').locator('canvas').first()).toHaveAttribute('data-frame', /[1-9]/)
    const settings = resolveQuality({preset: quality as QualityPreset})
    const result = await page.evaluate(async ({backend, points, quality, settings}) => {
      const canvas = document.querySelectorAll('canvas')[backend === 'canvas' ? 1 : 0] as HTMLCanvasElement
      const terrain = backend === 'canvas' ? document.querySelector('canvas')! : null
      const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const until = async (condition: () => boolean, describe = () => `camera ${canvas.dataset.camera}`) => {
        const deadline = performance.now() + 10000
        while (!condition()) {
          if (performance.now() > deadline) throw new Error(`Timed out waiting for ${backend}/${quality}: ${describe()}`)
          await nextFrame()
        }
      }
      for (let i = 0; i < 4; i++) await nextFrame()
      const updateMs: number[] = [], cpuMs: number[] = []
      let finalStarted = 0, previousTerrainFrame: string | undefined
      for (let i = 0; i < 32; i++) {
        const previous = canvas.dataset.renderCount, start = performance.now()
        const camera = {longitude: i * 4, latitude: 15 * Math.sin(i / 5), zoom: i < 16 ? 1 : 4}
        finalStarted = start
        previousTerrainFrame = terrain?.dataset.frame
        window.orbcraftPerf.move(camera)
        await until(() => {
          if (previous === canvas.dataset.renderCount || !canvas.dataset.camera) return false
          const drawn = JSON.parse(canvas.dataset.camera) as typeof camera
          return Math.abs(drawn.longitude - camera.longitude) < 1e-9 &&
            drawn.latitude === camera.latitude && drawn.zoom === camera.zoom
        })
        updateMs.push(performance.now() - start)
        if (canvas.dataset.cpuMs) cpuMs.push(Number(canvas.dataset.cpuMs))
      }
      const expectedRatio = Math.min(devicePixelRatio, settings.pixelRatio)
      let terrainRefineMs: number | null = null
      if (terrain) {
        const {clientWidth: width, clientHeight: height} = terrain.parentElement!
        const scale = Math.min(expectedRatio, settings.refinePixels / Math.max(width, height))
        const refineWidth = Math.round(width * scale), refineHeight = Math.round(height * scale)
        // The final overlay draw synchronously replaces the terrain with a preview.
        // Require a new worker publication at the settled dimensions.
        await until(() => Number(terrain.dataset.frame) > Number(previousTerrainFrame) &&
          terrain.width === refineWidth && terrain.height === refineHeight,
        () => `refinement after frame ${previousTerrainFrame} at ${refineWidth}×${refineHeight}, got ${terrain.dataset.frame} at ${terrain.width}×${terrain.height}`)
        terrainRefineMs = performance.now() - finalStarted
      } else {
        await until(() => Number(canvas.dataset.pixelRatio) === expectedRatio)
        // Let the camera burst expire before measuring fully idle draws.
        await new Promise(resolve => setTimeout(resolve, 200))
      }
      const settledMs = performance.now() - finalStarted
      const before = canvas.dataset.renderCount
      const terrainBefore = terrain?.dataset.frame
      await new Promise(resolve => setTimeout(resolve, 250))
      const idleDraws = Number(canvas.dataset.renderCount) - Number(before)
      const terrainIdle = terrainBefore === terrain?.dataset.frame
      const quantile = (values: number[], q: number) => values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] : null
      const gl = backend === 'canvas' ? null : canvas.getContext('webgl2'), debug = gl?.getExtension('WEBGL_debug_renderer_info')
      return {backend, points, quality, updateP50Ms: quantile(updateMs, .5), updateP95Ms: quantile(updateMs, .95), cpuP95Ms: quantile(cpuMs, .95), terrainRefineMs, settledMs, idleDraws, terrainIdle, drawCalls: Number(canvas.dataset.drawCalls ?? 0), triangles: Number(canvas.dataset.triangles ?? 0), geometries: Number(canvas.dataset.geometries ?? 0), textures: Number(canvas.dataset.textures ?? 0), pixelRatio: terrain ? null : Number(canvas.dataset.pixelRatio), expectedRatio, gpu: debug ? gl!.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unavailable'}
    }, {backend, points, quality, settings})
    expect(result.idleDraws).toBe(0)
    expect(result.terrainIdle).toBe(true)
    const chunkBudget = quality === 'quality' ? 192 : quality === 'performance' ? 36 : 96
    if (backend !== 'canvas') {expect(result.pixelRatio).toBe(result.expectedRatio); expect(result.geometries).toBeLessThanOrEqual(chunkBudget * 2 + 2); expect(result.textures).toBeLessThanOrEqual(5); expect(result.drawCalls).toBeLessThanOrEqual(chunkBudget + 2)}
    results.push(result)
  }
  expect(errors).toEqual([])
  const worker = await page.evaluate(async () => {
    let previous = performance.now(), maximumGapMs = 0, ticks = 0
    const timer = setInterval(() => {const now = performance.now(); maximumGapMs = Math.max(maximumGapMs, now - previous); previous = now; ticks++}, 16), started = performance.now()
    try {await window.orbcraftPerf.simulate(); const roundtripMs = performance.now() - started
      const controller = new AbortController(), pending = window.orbcraftPerf.simulate(controller.signal); controller.abort()
      let cancelled = false; try {await pending} catch {cancelled = true}
      return {roundtripMs, maximumGapMs, mainThreadTicks: ticks, cancelled}
    } finally {clearInterval(timer)}
  })
  expect(worker.cancelled).toBe(true); expect(worker.mainThreadTicks).toBeGreaterThan(0)
  mkdirSync('artifacts/perf', {recursive: true})
  const report = {timestamp: new Date().toISOString(), environment: {platform: process.platform, arch: process.arch, browser: page.context().browser()?.browserType().name(), viewport: page.viewportSize()}, note: 'Update latency includes RAF and React scheduling. cpuMs measures CPU draw work and submission. GPU execution time and hardware FPS are unmeasured.', worker, results}
  const output = info.project.name === 'hardware' ? 'hardware-interaction.json' : 'latest.json'
  writeFileSync('artifacts/perf/' + output, JSON.stringify(report, null, 2))
  await info.attach('performance', {body: JSON.stringify(report, null, 2), contentType: 'application/json'})
})

test('WebGL point layer and selection rebuilds release instance buffers', async ({page}) => {
  await page.goto('/perf.html?points=100')
  const buffers = await page.evaluate(async () => {
    const objectPath = '/src/three/PlanetObject.ts'
    const threePath = '/tests/browser-three.ts'
    const {PlanetObject, applyCamera} = await import(objectPath) as typeof import('../../src/three/PlanetObject')
    const THREE = await import(threePath) as typeof import('three')
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2')!
    const live = new Set<WebGLBuffer>()
    const createBuffer = gl.createBuffer.bind(gl), deleteBuffer = gl.deleteBuffer.bind(gl)
    let creations = 0
    gl.createBuffer = () => {
      const buffer = createBuffer()
      if (buffer) {live.add(buffer); creations++}
      return buffer
    }
    gl.deleteBuffer = buffer => {
      if (buffer) live.delete(buffer)
      deleteBuffer(buffer)
    }
    const renderer = new THREE.WebGLRenderer({canvas, context: gl})
    const planet = new PlanetObject({id: 'test', name: 'Test', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'})
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(36, 1, .001, 100)
    scene.add(planet)
    applyCamera(camera, {longitude: 0, latitude: 0, zoom: 1})
    const layers = [{id: 'points', visible: true, features: [{id: 'center', geometry: {type: 'Point' as const, coordinates: [0, 0]}}]}]
    const render = () => {renderer.render(scene, camera); return live.size}
    const baseline = render()
    planet.setVectors(layers)
    const visible = render()
    const previousCreations = creations
    planet.setSelection({layerId: 'points', featureId: 'center', position: [0, 0]})
    render()
    planet.setSelection(null)
    render()
    const selectionCreations = creations - previousCreations
    const selections: number[] = [], hidden: number[] = []
    for (let i = 0; i < 6; i++) {
      planet.setVectors(layers, {layerId: 'points', featureId: 'center', position: [0, 0]})
      selections.push(render())
      planet.setVectors([])
      hidden.push(render())
      planet.setVectors(layers)
      selections.push(render())
    }
    planet.dispose()
    const disposed = live.size
    renderer.dispose()
    return {baseline, visible, selections, hidden, disposed, selectionCreations}
  })
  expect(buffers.visible).toBeGreaterThan(buffers.baseline)
  expect(buffers.selectionCreations).toBe(0)
  expect(buffers.selections).toEqual(Array(12).fill(buffers.visible))
  expect(buffers.hidden).toEqual(Array(6).fill(buffers.baseline))
  expect(buffers.disposed).toBe(0)
})
