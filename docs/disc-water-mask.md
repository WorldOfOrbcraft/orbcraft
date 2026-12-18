# Explicit water masks on planet discs

`PlanetDisc.surfaceWater` is optional static open-water coverage. When present, it decides where an observed `surfaceImage` is water. Without a mask, the disc reads water from the image colour (`b > max(1.3 r, 0.92 g)` after the shader's sRGB round trip). That colour rule misses shallow sea on the paleo Earth palette, which is (153,219,197) at 0 m. The audit in `.local/water-class-audit/README.md` found that the rule classifies 99.7–100 % of sea between −10 and 0 m as land.

## Contract

```ts
interface DiscWaterMask {width: number; height: number; data: Uint8Array}  // 0 no water … 255 open water
```

- **Registration.** The mask is registered like `surfaceImage`: equirectangular 2:1, first row at the north edge, pixel centres starting at −180° and running east. It must have exactly the pixel size of the image it accompanies. A mask of another size is not used, and the disc keeps the colour rule. A malformed mask, meaning one that is not 2:1 or whose `data` does not hold exactly one byte per pixel, throws `RangeError`, as a malformed image does.
- **What the mask changes.** It replaces only the colour classification inside `ocSurface` (GPU) and the matching Canvas step. Colour, alpha, slope, glow, cloud masking and the specular formula are untouched, and all of them still follow the image alpha. A transparent texel therefore ignores the mask. Ice is whatever the mask says. The Doomsday builder writes 0 under ice cover, so ice never becomes water.
- **Filtering.** The GPU uploads the mask as an R8 texture with mipmaps, wraps it at the antimeridian and samples it with the same analytic globe footprint as the colour image. At coasts the water value is fractional instead of a binary jump. Canvas samples the mask bilinearly at its own full resolution, even when it reduces the colour image to 2048 px.
- **Unchanged without a mask.** A disc without a mask, and every existing program, compiles byte-identical shader source. The fingerprints in `tests/unit/disc-natural.spec.ts` still pass. The mask is a separate program variant, bit 16 (`discFragment(strokes, true)` and `naturalFragment(…, waterMask = true)`), for the default, `natural`, `mapped` and field programs.
- **Fallbacks.** The disc uses the colour rule and still draws when any of these happens: the size does not match, the upload is refused (the mask is too wide or does not fit `imageCacheBytes` together with the textures already bound for that disc), the upload throws, or the mask program is still compiling (it never blocks, including under `deferCompile`). `waterMaskFallbacks` counts such discs in the last render.
- **Resources.** The mask shares the renderer's `imageCacheBytes` LRU and counts towards `imageUploads`. A mask costs width × height × 4/3 bytes including mips, a quarter of its colour image. A miss never evicts layers already bound in the same draw: image, mask, cloud and relief reserve one another. `releaseImage(mask)` drops a mask, and after a context loss it is uploaded again with the others. The static image mask uses texture unit 10. Unit 9 holds the time-dependent water plane (foam, wet fraction and slope). The disc can read both during the same draw. The renderer assigns all units in `src/gpu/discs/textureUnits.ts`.
- **Helper.** `createDiscWaterMask({width, height, water, ice?, minIce = 1})` builds a mask from any classification without modifying the input. Ice of at least `minIce` metres is never open water.

## Tests

- `tests/unit/disc-water-mask.spec.ts` runs in the default unit run. It checks that sources without the mask are identical and that mask variants differ only in the classification. It checks that building a mask leaves its inputs unchanged, that ice is excluded and that bad inputs are rejected. On the Canvas side it checks five cases:
  - The 0 m paleo colour becomes water with the mask, for both opaque and non-opaque images.
  - A mask that agrees with the colour rule gives byte-identical output, for both deep water and ice.
  - Alpha 0 ignores the mask.
  - A mask of the wrong size is ignored.
  - There is no seam at the antimeridian.
- `tests/unit/disc-water-mask-webgl.spec.ts` runs with `ORBCRAFT_DISC_WEBGL=1`. `ORBCRAFT_DISC_ANGLE` selects `swiftshader` (the default) or `d3d11`. The test bundles `src/gpu/planetDiscs.ts` in isolation into `.local/disc-water-mask/bundle/` and paints real frames with `createEarthPainter`: paleomist-0 at 1440 and 360, paleomist-20000 at 1440, and scotese-250 at 1200 and 3600. For each view and each of the default, natural and mapped programs, it renders the view with and without the mask. It assigns every screen pixel the class of the texel under it, using only texels whose neighbourhood is homogeneous over the filter footprint. It asserts four things:
  - Pixels where mask and colour agree, including those along the antimeridian, do not change.
  - Most "shallow" pixels, where the mask says water and the colour says land, do change.
  - The painter mask never makes coloured water into land.
  - A transparent band does not change.

  It also asserts budget refusal, display of a tiny disc, mismatch, a simulated R8 upload failure and recovery, steady state without re-uploads, release, switching levels down and up, context loss and restore, deferred compile, and the time to upload a 3600 × 1800 pair. Reports go to `.local/disc-water-mask/report-*.json`.

Measured values are in the delivery notes, `.local/disc-water-mask/report-*.json`.

## Combining real surface data, simulation and paint

The static coverage map uses texture unit 10. Unit 9 holds the simulated water
plane. The two carry independent information, so a single ocean disc may need
both in addition to colour, terrain, clouds and strokes.
`tests/unit/disc-integration-webgl.spec.ts` compares a real 512-wide Earth
mask with an all-land control, at rest and after impact. It checks both the
field response and the mask response, then verifies repeat drawing and context
restoration. The hardware run used ANGLE D3D11 on an RTX 5070 Ti. SwiftShader
also passed. For modern Earth, the optional [polar correction](earth-water-display.md)
applies only to source levels with a known decoded checksum.
