import {expect, test} from 'bun:test'
import {chromium} from 'playwright'

function bundleNativeProcedural() {
  return Bun.build({
    entrypoints: ['./src/integrations/procedural-native.ts'],
    target: 'browser',
    format: 'esm',
    plugins: [{
      name: 'no-npm-peers',
      setup(build) {
        build.onResolve({filter: /^[^./]/}, ({path}) => {
          throw Error(`Unexpected external import: ${path}`)
        })
      },
    }],
  })
}

test('bundles the native procedural entry with npm peers unavailable', async () => {
  const result = await bundleNativeProcedural()
  expect(result.success).toBe(true)
  expect(await result.outputs[0].text()).toContain('mountNativeProcedural')
})

const browserTest = process.env.ORBCRAFT_PROCEDURAL_BROWSER === '1' ? test : test.skip
browserTest('draws reproducible seeded planets and responds to camera, resize and disposal', async () => {
  const bundle = await bundleNativeProcedural()
  const browser = await chromium.launch({headless: true})
  try {
    const page = await browser.newPage({deviceScaleFactor: 2})
    await page.setContent('<div id="planet" style="width:160px;height:120px"></div>')
    const result = await page.evaluate(async source => {
      const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
      const {mountNativeProcedural} = await import(url) as typeof import('../../src/integrations/procedural-native')
      URL.revokeObjectURL(url)
      const host = document.querySelector<HTMLElement>('#planet')!
      const planet = {id: 'demo', name: 'Demo', radiusM: 6371000, coordinates: 'body-fixed-east-north-degrees'} as const
      const view = {longitude: 0, latitude: 0, zoom: 1}
      const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const mount = async (seed: number) => {
        const backend = await mountNativeProcedural(host, planet, view, seed, {preset: 'performance', sphereSegments: 63})
        await frame()
        const canvas = host.querySelector('canvas')!
        return {backend, canvas, image: canvas.toDataURL(), ready: canvas.dataset.ready}
      }
      const first = await mount(42)
      const alpha = first.canvas.getContext('2d')!.getImageData(80, 60, 1, 1).data[3]
      first.backend.setCamera({longitude: 90, latitude: 35, zoom: 2})
      await frame()
      const moved = first.canvas.toDataURL()
      let rejectedVectors = false
      try {
        first.backend.setVectors([{id: 'points', visible: true, features: [{id: 'point', geometry: {type: 'Point', coordinates: [0, 0]}}]}])
      } catch {
        rejectedVectors = true
      }
      first.backend.setVectors([])
      host.style.width = '200px'
      await frame()
      await frame()
      await frame()
      const resized = [first.canvas.width, first.canvas.height]
      first.backend.setCamera(view)
      first.backend.dispose()
      first.backend.dispose()
      await frame()
      const disposed = !host.querySelector('canvas') && first.canvas.width === 0
      host.style.width = '160px'
      const same = await mount(42)
      same.backend.dispose()
      const other = await mount(43)
      other.backend.dispose()
      return {ready: first.ready, alpha, moved: moved !== first.image, resized, disposed, rejectedVectors,
        repeat: same.image === first.image, newSeed: other.image !== first.image}
    }, await bundle.outputs[0].text())
    expect(result).toEqual({ready: 'true', alpha: 255, moved: true, resized: [200, 120], disposed: true,
      rejectedVectors: true, repeat: true, newSeed: true})
  } finally {
    await browser.close()
  }
}, 30000)
