import {expect, test} from 'bun:test'
import {fileURLToPath} from 'node:url'
import {compressedSize} from '../../src/bundler/size'
import {hillshadeGrid as autoHillshade, shadeElevationGrid as autoShade} from '../../src/terrain/hillshadeGrid'
import {defineElevationPalette, hillshadeGrid, shadeElevationGrid, type ElevationGridView, type ShadeElevationGridOptions} from '../../src/terrain/shade'

const grid: ElevationGridView = {
  width: 4, height: 3, bounds: [-180, 50, 180, 90], noData: -9999,
  values: new Float64Array([-1400, 1200, -9999, 4100, 1700, 2000, NaN, 1500, -440, 100, 700, 3000]),
}
const palette = defineElevationPalette([[-2000, [10, 20, 30]], [0, [80, 100, 120]], [5000, [200, 220, 240]]])

test('the TypeScript-only entry matches the legacy TypeScript branch for shading and color', () => {
  for (const options of [
    {radiusM: 6_378_137},
    {radiusM: 3_397_000, registration: 'cell', seaLevelM: 200, shadeSea: true, palette, exaggeration: 4},
    {radiusM: 6_378_137, wrap: false, hillshade: false, palette: 'ice'},
  ] satisfies ShadeElevationGridOptions[]) {
    const shades = hillshadeGrid(grid, options), legacy = autoHillshade(grid, options, 'ts')
    expect(Array.from(shades).every((value, index) => Object.is(value, legacy[index]))).toBe(true)
    const pixels = shadeElevationGrid(grid, options)
    expect(pixels).toEqual(autoShade(grid, options, 'ts'))
    expect(pixels[2 * 4 + 3]).toBe(0)
    expect(pixels[6 * 4 + 3]).toBe(0)
    expect(pixels[3]).toBe(255)
  }
  expect(() => hillshadeGrid({...grid, values: [0]}, {radiusM: 6_378_137})).toThrow('values do not match')
})

test('browser bundling of the TypeScript shade entry carries neither embedded WASM nor its runtime', async () => {
  async function bundle(file: string) {
    const entry = fileURLToPath(new URL(`../../src/terrain/${file}.ts`, import.meta.url))
    const result = await Bun.build({entrypoints: [entry], target: 'browser', minify: true})
    expect(result.success).toBe(true)
    expect(result.outputs).toHaveLength(1)
    return result.outputs[0].text()
  }
  const legacy = await bundle('hillshadeGrid'), pure = await bundle('shade'), kernel = await bundle('../native/hillshade')
  for (const marker of ['AGFzbQE', 'WebAssembly', 'hillshade_grid']) {
    expect(kernel).toContain(marker)
    expect(pure).not.toContain(marker)
  }
  // 0.45: the automatic entry runs the TypeScript port of the kernel (terrain/hillshadeGridF32.ts), so it embeds no
  // WASM either; it keeps only the check for WebAssembly that picks between its two paths.
  for (const marker of ['AGFzbQE', 'hillshade_grid']) expect(legacy).not.toContain(marker)
  expect(pure.length).toBeLessThan(legacy.length)
  console.log(JSON.stringify({
    automatic: {bytes: Buffer.byteLength(legacy), brotli: compressedSize(legacy)},
    typescript: {bytes: Buffer.byteLength(pure), brotli: compressedSize(pure)},
  }))
})
