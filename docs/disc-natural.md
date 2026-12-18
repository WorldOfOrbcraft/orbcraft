# Natural disc material

`createPlanetDiscs` (`@dajiaohuang/orbcraft/gpu/planet-discs`) draws each `PlanetDisc` with the default material
unless the disc opts in:

```ts
gpu.render([
  {...sun, emissive: true},                 // light source: photosphere and corona, ignores `light`
  {...planet, natural: true, light: toSun}, // toSun: body to light, x right, y up, z toward the viewer
], time)
```

- `natural?: boolean` selects the natural program for that disc. Other discs in the same frame keep the default
  program, and their pixels match the default output exactly.
- `emissive?: boolean` draws the disc as a star and implies `natural`. The corona widens the drawn extent to
  about two radii.

## What changes

All of it is procedural from the disc's seed, colors, `textureScale`, `atmosphere` and `rings`. It adds no
assets or setting-specific content.

| Surface | Natural material |
| --- | --- |
| Lighting | Linear-space Lambert with a soft terminator (wider with atmosphere), reddened sunlight at the terminator, an ACES filmic curve, and a dim cool fill. Airless solids (atmosphere under about 0.12) blend in Lommel-Seeliger scattering, so the lit side stays bright toward the limb and the terminator stays sharp, as in lunar photographs. The night side stays dark but sits above a `#080c19` sky. The limb shell is one to two percent of the radius thick and tighter on giants. |
| Relief | Normals come from analytic noise gradients and crater slopes. Default glint speckle and isolated white dots do not appear. Craters smaller than about two pixels fade out, and lines (lineae, seams, cracks) are drawn with exact pixel coverage, so thin ones get fainter instead of breaking up. |
| Ocean, forest | Dark open ocean (linear albedo near 0.05) with turquoise only on thin shelves, muted olive, ochre and brown land, polar ice, a GGX sun glint on water as wide as Cox–Munk sea-surface slopes at a 7 m/s wind (a broad patch a few times brighter than the sea, see [render realism](render-realism-0280.md)), and wind-stretched cloud decks whose opacity follows their density: translucent veils and edges, white only in the thick cores. Clouds lift under painted strokes. Close up: a fractal coast with surf, ridged mountains with bare crests and snow, layered ground cover, sharp-crested wind waves in the glint, and cloud billows lit from the sun's side. |
| Gas | Uneven zonal bands with soft gradients. The eddies warp latitude instead of streaking color, and the mottling gathers where belts meet zones. A seeded oval storm, polar haze, limb darkening and a muted palette complete it. Close up: fine striations, festoon filaments along the flow, and spiral arms inside the storm. |
| Ice | Bright ice, brownish chaos regions, and stained lineae whose width varies along their length inside a diffuse stain. Relief and softened craters give it real shading. Close up: double ridges along the lineae, pressure ridges and a fracture network. |
| Crystal | Plates of large flat facets on ordinary relief and craters, lit like rock. Each facet is a slightly tilted plane that catches the sun on its own. Seams are dark fractures. Facet tints differ only a little, and the palette is muted. Nothing glows. |
| Magma | Mostly cooled black-brown basalt. A sparse share of the plate seams is open, each with a narrow hot core, and lava lakes carry floating crust. The glow stays visible on the night side. Close up: ropy crust, dark fresh flows beside open seams, and glowing hairline cracks. |
| Desert, metal | Relief, dark plains, and sparse craters on rotated lattices. Deserts get softer craters and wind streaks. Close up: two finer crater levels, scarps and boulder relief, and on deserts strata on slopes and dune ripples on flats. |
| Rings | Optical depth by radius, with gaps, view-angle opacity, a lit or transmitted face, forward scatter, and planetshine on the dark face. The planet shadows the rings, and the rings shadow the planet. Ringlets resolve with size, finest last. |
| Stars | Limb darkening and color shift, granulation, sunspots and a streaked corona. Close up: intergranular lanes and penumbral filaments around the spots. |

The look aims at astronomical photography at true scale, invented bodies included. Palettes keep each disc's
hue but are desaturated toward what a camera records. Highlights come from the sun direction alone: no rim
lighting, outlines or emissive trim. A surface image (`ocSurface`) is composited as measured sRGB with its alpha
mask, and no biome tint is applied after it.

Strokes (`raise`, `lower`, `paint`, `ice`, `lava`) and baked stroke history use the same compositing as the
default material. On a star, painted strokes become emitted color.

Natural surfaces don't depend on `time` apart from lava and star flicker. A rotating body moves only through
`angle`.

## Detail and filtering

Detail follows how much of the sphere one screen pixel covers at each fragment, not a per-disc octave count.
The shader computes that footprint from the sphere projection (`ndSetFootprint` in
`src/gpu/discs/naturalDetail.ts`). It takes radius and foreshortening into account, and it leans toward the
radial footprint near the limb. It does not use screen derivatives, so it is the same on every driver, inside
branches and in software rasterizers.

- Each noise octave, ringlet band, crater level and periodic pattern fades to its mean as it nears pixel size.
  Detail therefore grows continuously as a body comes closer, and nothing finer than the pixel is left to shimmer
  while the body turns. This is a filter on the pattern, not a random dither.
- Terrain sums keep their first five octaves as before, so continents, plains and coastlines stay where they
  were. Later octaves keep more contrast, so close views show structure instead of going flat. The sum stops at
  `NATURAL_DETAIL_OCTAVES` (10) octaves, which resolve up to a radius of about 7,000 px at `textureScale` 1.
- Thresholds on a filtered sum (coast, clouds, gas zones, plains, lakes, spots) widen by the detail filtered out
  of it. A small disc therefore keeps the land, cloud and spot coverage, and the mean color, that a close view
  averages to.
- Lines use box-filter coverage across the pixel. Coast and shore blends span one pixel of elevation change.
- Strokes, baked strokes, pitch and force fields use the same body-fixed direction as before. A paint stroke and a
  field heat spot at one longitude and latitude land on the same projected pixel at every size.

## Comparing against a baseline

`bun tools/perf/disc-detail.ts` renders a baseline copy of `natural.ts` and the current material on the same
inputs in Chromium WebGL2. The default baseline is `.local/disc-detail/baseline/natural.ts`, and `--baseline`
selects another. It runs on the GPU through ANGLE, or on SwiftShader with `--software`, and `--quick` limits the
run to three biomes. It reports:

- Rotation shimmer: the frame-to-frame change that the surface's own motion does not explain, next to the same
  for a 4×4 supersampled render.
- Sharpness and mean-color bias against that render.
- A radius sweep that flags detail pops.
- Close-up detail, first compile time, and frame time overall and by on-screen size.

It writes `far-mid.png`, `near.png`, `motion.png` and `report.json` to `.local/disc-detail` (or `--out`).

## Cost and fallback

- The natural program compiles the first time a disc asks for it. Where the context supports
  `KHR_parallel_shader_compile`, it compiles in the background and the disc draws with the default material
  meanwhile. `pending()` returns `true` until the program is ready, so render again while it is `true`. On
  D3D11 the first compile took about 4 s, and the browser's program cache makes later page loads fast.
- If the natural program cannot compile, its discs fall back to the default material. If the stroke variant
  also fails, they draw without strokes.
- Steady cost, measured on an RTX 5070 Ti with ANGLE D3D11 for an 11-body 1440×900 scene: 0.3 to 0.5 ms natural
  against about 0.3 ms default. The first frame that draws the new program stalled for about 0.3 s once while
  the driver finished it. On SwiftShader (software) the same scene took about 100 ms against 34 ms.
- Footprint-filtered detail (2026-12-17, `tools/perf/disc-detail.ts`, the same inputs before and after). On an
  RTX 5070 Ti with ANGLE D3D11, a 960×540 canvas tiled with one biome costs about the same as before at radius 16
  (0.36 to 0.54 ms). It costs 5 to 35% more from radius 130 up, which still leaves a full canvas under 0.12 ms.
  A full-screen close-up costs 0.26 ms against 0.17 ms. The first D3D11 compile stayed in the same range
  (4 to 7 s against 4 to 7 s, which varies with machine load). SwiftShader costs 25 to 35% more at every size,
  because it runs every biome's branch under lane masks. Loops would let it skip those branches, but they made
  the D3D11 compile 13 to 46 s, so the shader keeps `if`.

- Photographic pass (2026-12-17, `.local/disc-photo/photo.ts`, the same game scenes before and after). On an RTX
  5070 Ti with ANGLE D3D11, the first compile was 5.9 s before and 6.6 s after (one cold sample each, under
  load). Steady 1280×800 frames were 0.06 to 0.09 ms both before and after. On SwiftShader the three-body scene
  went from 108 to 121 ms (+12%, from craters on ice and crystal) and the five-body scene from 115 to 113 ms.

## Tests

- `tests/unit/disc-natural.spec.ts` pins the default and bake shader sources. It also checks that the natural
  sources share the uniforms and the stroke compositing.
- `tests/unit/disc-natural-webgl.spec.ts` runs on SwiftShader with `ORBCRAFT_DISC_WEBGL=1`. It checks that the
  default pixels are unchanged, day/night levels, the speckle count, determinism and seeds, static time, the
  emitter's light independence and extent, ring shadows both ways, paint and lava strokes, and context restoration.
  Set `ORBCRAFT_DISC_SCREENSHOT_DIR` to keep the frame.
- `tests/unit/disc-photographic.spec.ts` checks the photographic targets on SwiftShader with
  `ORBCRAFT_DISC_WEBGL=1`. The brightness centroid must follow the light direction for every biome. It also bounds
  the saturation of crystal and ocean worlds and the incandescent share of a lava world, checks that gas bands stay
  calm along rows, and checks that planetshine lifts the rings' dark face. Its static part checks that crystal
  emits nothing.
