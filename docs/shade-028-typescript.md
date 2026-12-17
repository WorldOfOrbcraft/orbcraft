# TypeScript terrain shade

Use `@dajiaohuang/orbcraft/terrain/shade` in a worker that needs grid hillshade and RGBA terrain colors without a WebAssembly dependency.

```ts
import {defineElevationPalette, shadeElevationGrid} from '@dajiaohuang/orbcraft/terrain/shade'

const land = defineElevationPalette([[0, [80, 115, 83]], [4500, [230, 230, 223]]])
const pixels = shadeElevationGrid({width, height, bounds, values}, {
  radiusM: 6_378_137,
  registration: 'cell',
  palette: land,
  shadeSea: true,
  style: {light: [.8, .8, 1], clamp: [.35, 1.25]},
})
```

`hillshadeGrid` from the same entry returns a `Float32Array` with one shade per elevation and `NaN` where a value is missing. `shadeElevationGrid` returns row-major `Uint8ClampedArray` RGBA pixels with transparent missing values. Both use the same options and TypeScript kernel as `@dajiaohuang/orbcraft/terrain` with backend `'ts'`. Import the latter when automatic backend selection is needed.

`rtk proxy bun test tests/unit/shade-028-ts-entry.spec.ts` bundles both source entries for a minified browser target and reports raw and Brotli sizes. With Bun 1.4.4, the automatic entry measured 43,432 bytes raw and 17,128 bytes Brotli. The TypeScript entry measured 4,550 bytes raw and 2,056 bytes Brotli. Its bundle contains neither the encoded WebAssembly module nor the WebAssembly runtime calls.
