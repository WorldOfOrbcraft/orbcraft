import {expect, test} from '@playwright/test'
import {mkdirSync, writeFileSync} from 'node:fs'

test('measures terrain and point draw time on a hardware WebGL2 context', async ({page, browser}) => {
  test.setTimeout(120000)
  await page.route('**/gpu-probe', route => route.fulfill({contentType: 'text/html', body: '<canvas></canvas>'}))
  await page.goto('/gpu-probe')
  const report = await page.evaluate(async () => {
    const load = <T>(path: string): Promise<T> => import(path)
    const THREE = await load<typeof import('three')>('/tests/browser-three.ts')
    const {PlanetObject, applyCamera} = await load<typeof import('../../src/three/PlanetObject')>('/src/three/PlanetObject.ts')
    const {generateTerrain} = await load<typeof import('../../src/terrain/procedural')>('/src/terrain/procedural.ts')
    const {resolveQuality} = await load<typeof import('../../src/core/quality')>('/src/core/quality.ts')
    const grid = generateTerrain({width: 1025, height: 513, seed: 73, amplitudeM: 8000, oceanBiasM: 1000, frequency: 3})
    const camera = new THREE.PerspectiveCamera(36, 1.5, .001, 100)
    const planet = new PlanetObject({id: 'gpu', name: 'GPU', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'})
    planet.setTerrain(grid)
    planet.setSurfaceLayers([{id: 'relief', kind: 'scalar', grid, domain: [-8000, 8000], palette: ['#20486d','#eddba9'], opacity: .35}])
    planet.setVectors([{id: 'places', visible: true, features: Array.from({length: 1000}, (_, i) => ({
      id: String(i), geometry: {type: 'Point', coordinates: [i * 137.507764 % 360 - 180, Math.asin((i + .5) / 500 - 1) * 180 / Math.PI]},
    }))}])
    const scene = new THREE.Scene()
    scene.add(planet)
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const rows = []
    let gpu = ''
    for (const preset of ['performance','balanced','quality'] as const) {
      const quality = resolveQuality({preset})
      const renderer = new THREE.WebGLRenderer({antialias: quality.antialias})
      document.body.appendChild(renderer.domElement)
      const gl = renderer.getContext()
      if (!(gl instanceof WebGL2RenderingContext)) throw Error('WebGL2 required')
      gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL)
      if (/swiftshader|llvmpipe|software/i.test(gpu)) throw Error('Hardware WebGL context required: ' + gpu)
      const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      if (!timer) throw Error('Hardware GPU timer unavailable')
      renderer.setPixelRatio(quality.pixelRatio)
      renderer.setSize(960, 640, false)
      planet.setQuality({preset})
      for (const mode of ['sphere','quadtree'] as const) {
        planet.setLod(mode)
        const samples: number[] = []
        for (let i = 0; i < 48 && samples.length < 24; i++) {
          applyCamera(camera, {longitude: i * 4, latitude: 12, zoom: 2})
          planet.updateLod(camera.position, 640)
          if (i < 4) {renderer.render(scene, camera); await nextFrame(); continue}
          const query = gl.createQuery()!
          gl.beginQuery(timer.TIME_ELAPSED_EXT, query)
          renderer.render(scene, camera)
          gl.endQuery(timer.TIME_ELAPSED_EXT)
          gl.flush()
          while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) await nextFrame()
          if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6)
          gl.deleteQuery(query)
        }
        if (samples.length !== 24) throw Error('Insufficient valid GPU timing samples')
        renderer.render(scene, camera)
        const pixel = new Uint8Array(4)
        gl.readPixels(gl.drawingBufferWidth >> 1, gl.drawingBufferHeight >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
        if (Math.max(pixel[0], pixel[1], pixel[2]) === 0 || gl.getError() !== gl.NO_ERROR) throw Error('Planet pass did not draw the central pixel')
        samples.sort((a,b) => a-b)
        rows.push({preset, mode, width: gl.drawingBufferWidth, height: gl.drawingBufferHeight, samples: samples.length,
          gpuP50Ms: samples[11], gpuP95Ms: samples[22], lastDrawCalls: renderer.info.render.calls})
      }
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    }
    planet.dispose()
    return {gpu, rows}
  })
  expect(report.rows).toHaveLength(6)
  expect(report.rows.every(row => row.gpuP95Ms > 0)).toBe(true)
  mkdirSync('artifacts/perf', {recursive: true})
  writeFileSync('artifacts/perf/hardware.json', JSON.stringify({timestamp: new Date().toISOString(),
    chromium: browser.version(), workload: 'Controlled PlanetObject render, 1000 points, 1025x513 terrain + scalar overlay, 960x640 CSS, four warmup frames per case. EXT_disjoint_timer_query_webgl2 GPU time per draw pass.', ...report}, null, 2))
})
