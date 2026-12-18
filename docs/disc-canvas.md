# Canvas2D planet discs

`src/gpu/discs/canvas.ts` draws a `PlanetDisc` into a `CanvasRenderingContext2D` when WebGL2 is unavailable or lost.
It takes the same input as `createPlanetDiscs` and uses the same geometry. Strokes, the force field, the horizon and
the far side land where a hit test with the GPU convention puts them, at any spin and pitch. The material is
illustrative. It is close to the natural GPU material but is not a copy of it.

## Contract

```ts
import {drawPlanetCanvas} from './discs/canvas'

drawPlanetCanvas(ctx, disc)                          // same PlanetDisc as createPlanetDiscs().render
drawPlanetCanvas(ctx, disc, {time, samples})         // optional: the time passed to render(); a sample budget
```

- `disc.x`, `disc.y` and `disc.radius` are in the context's current user space. The caller's transform is honoured.
- Spin, pitch, strokes, `field`, `emissive`, `rings`, `atmosphere`, `light`, `textureScale`, `seed`, colours and
  `opacity` behave as in the GPU path. Every disc is shaded with the natural material, as it is when `pitch` or `field`
  is set on the GPU.
- `opacity` multiplies the caller's `globalAlpha`. The function runs inside `save()` and `restore()`, so the caller's
  transform, alpha, composite operation, clip, smoothing and styles are unchanged afterwards. It
  never writes to `disc`, its strokes or the field.
- Input that is not finite, a non-positive radius, or zero opacity draws nothing and leaves the context unchanged.

Also exported for tests, offscreen use and hit tests:

| Export | Use |
| --- | --- |
| `projectOnPlanetDisc(disc, lon, lat)` | Screen point of a body-fixed position in degrees. `depth > 0` means it is visible |
| `locateOnPlanetDisc(disc, x, y)` | The inverse. Returns `{lon, lat}` in degrees, or `undefined` off the disc |
| `planPlanetRaster(disc, ctx, samples?)` | The sample grid that `drawPlanetCanvas` shades: origin, size and step |
| `rasterPlanetDisc(disc, raster, rgba, options?)` | Shades into non-premultiplied RGBA bytes. Needs no DOM |
| `planetCanvasStats()`, `clearPlanetCanvasCaches()` | Cache counters and a cache reset |

## Geometry

The screen point `p = ((x - cx) / r, (cy - y) / r)` sits on the visible hemisphere at `z = sqrt(1 - |p|^2)`. It is tilted
by `pitch` about the screen x axis, then turned by `angle` about the body's north axis. The surface normal is
`n = (sin lon cos lat, sin lat, cos lon cos lat)`. This is the transform in `naturalMain` and in the game's
`lonLat` hit test. A positive pitch shows the north pole. Samples beyond the limb are never mapped to the far side,
so a stroke on the hidden hemisphere is not drawn. A stroke that straddles the horizon is cut at the limb.

## How it draws

1. **Rings, back half.** The back half is an elliptical annulus about the GPU ring axis, filled with a banded radial
   gradient and drawn before the body. The front half is drawn after the body.
2. **Corona** (emissive discs only). Radial gradients reach two radii.
3. **Body and limb halo.** These are shaded per sample into a scratch RGBA buffer, then drawn with smoothing at the
   sample spacing. Each sample computes `n`, then applies the field warp. It samples the surface map bilinearly,
   composites the stroke layer and the live strokes, applies lighting and the field overlay, and finishes with a
   filmic curve. The halo outside the body uses the GPU limb-atmosphere formula.

Bodies are distinguished as follows:

| Body | Treatment |
| --- | --- |
| Star (`emissive`) | Ignores `light`. Uses a limb-darkened photosphere with granulation and spots. Painted strokes emit their colour. A field adds flares where heat is high, plus hot storm filaments around a dark core |
| Gas (`biome: 'gas'`) | Zonal bands with eddies and an oval storm. The bands drift by latitude with `time`. A field twists the bands around storms and adds pale arms with a dark eye |
| Ocean and forest | Coasts, shelves, moisture and ice caps. A cloud layer drifts with `time`. A GGX glint appears on water. A field adds wave crests and troughs, foam, scars on land and white storm spirals |
| Ice, crystal, magma, desert, metal | Lineae, faceted cells with seam glow, a cracked crust with lava, and cratered rock. The field adds fracture networks, heat seams and dust |

## Cost bounds

- **Samples.** At most `samples` samples are shaded per call (default 32 000). A disc smaller than the budget is
  shaded at one sample per device pixel. When the transform is axis-aligned, only the part on the canvas is shaded,
  so a planet zoomed to fill the screen costs no more than a small one.
- **Surface maps.** Equirectangular maps are 128, 256 or 512 columns wide, chosen from the on-screen size. They are
  cached per material: biome, seed, colours, scale and emissive. The 128-column map is built on first sight. Larger
  maps are built at most 12 288 texels per call, and the best finished map is used meanwhile. The cache keeps about
  640 000 texels, least recently used first.
- **Strokes.** The baked history uses the GPU `StrokeHistory` policy: arrays are matched by identity or by an equal
  baked prefix, and in-place edits are detected. It bakes into a 512 x 256 layer, with at most 400 000 stroke-texel
  evaluations per call. A long history therefore catches up over a few calls. The newest strokes, up to 32, are
  evaluated per sample. They are culled per 16 x 16 sample tile, and the baked layer is read only in blocks that a
  stroke touched. Layers unused for 120 frames are released. A frame is one synchronous pass of draws.
- **Field.** Each sample reads the field grid bilinearly in six channels. Up to 8 storms are used, the strongest
  first.

Measured in Chromium with WebGL disabled (`.local/disc-canvas/probe.mjs`) on a 1920 x 1080 canvas, with a planet of
radius 1100 px filling the view and the median of 30 moving frames:

| Case | 32 000 samples | 16 000 samples |
| --- | --- | --- |
| Ocean world | 5.7 ms | 3.0 ms |
| With 60 strokes | 6.5 ms | |
| With a force field (storm and heat) | 15.7 ms | |
| Strokes and field | 16.4 ms | 7.4 ms |
| Gas or star with field | 13.9 ms | |

A small disc with a radius of 70 px costs about 7 ms with strokes, including map building. These are software
timings on one development machine and are not budgets. To keep frames cheap while the view moves, lower `samples`
during the drag (for example 16 000) and raise it when the view is still (for example 80 000).

## Limits

- The materials approximate the natural GPU program rather than reproduce it pixel for pixel. Noise, crater placement,
  cloud shapes and lava extent differ.
- The rings do not cast a shadow on the body, and the body does not shade the rings. The corona has no streaks.
- Fine detail is limited by the 512-column map. Beyond that, per-sample grain adds texture but does not add new
  structure. When the step is above one device pixel, edges are as soft as the step. Field cracks and seams follow
  the field grid and the noise. They can look blocky when zoomed in.
- Lightning flashes, the gradient-based relief of `heightDelta` and wave-slope foam are omitted from the field overlay.
- Without `OffscreenCanvas` or a document to create a scratch canvas, the body is drawn as a lit radial gradient.

## Wiring

```ts
// gpu/planetDiscs.ts re-exports it:
export {drawPlanetCanvas, type PlanetCanvasOptions} from './discs/canvas'

// A consumer falls back when createPlanetDiscs returns undefined or the context is lost:
const gpu = createPlanetDiscs(glCanvas)
if (gpu) gpu.render(discs, time)
else for (const disc of discs) drawPlanetCanvas(ctx2d, disc, {time})
```

Hit tests that use the same convention, such as `locateOnPlanetDisc` or an equivalent, agree with what is drawn in
both paths.
