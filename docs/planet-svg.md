# Planet SVG

`planetSvg(scene, options?)` in `src/production/planetSvg.ts` turns a production scene into one self-contained,
editable SVG of the globe as the production camera sees it. It returns `{bytes, details}`: `bytes` is the SVG text
(UTF-8), and `details` is a plain record of what was drawn, the level of detail it used, and how long it took.

```ts
import {prepare} from '../src/production'
import {planetSvg} from '../src/production/planetSvg'

const scene = prepare({segments: 384, width: 1920, height: 1080})
const {bytes, details} = planetSvg(scene, {graticule: true})
// details.lod.step, details.bytes, details.degraded, details.ms …
```

The module reads only the `Production` value: its mesh, elevations, colours, source and data class, its recipe and
camera registry. It does not touch the DOM, Node, three.js or the encoders, and it does not modify the scene. It is
not wired into the agent, the production exporters or a package entry yet. Wiring it in is left to whoever owns those
modules.

## What it draws

| Group (`id`, also an Inkscape layer) | Content |
| --- | --- |
| `background` | The raster's space backdrop: base colour and limb glow as one radial gradient, and the same hashed stars as `render` (`starHash`), one 1 px square each, in 8 brightness paths. Absent for `background: 'transparent'`. |
| `terrain` | One filled path per colour class, stacked from the lowest. Class *i* covers all ground at or above its lower bound (`data-min`, `data-max`), so neighbouring classes never leave hairline gaps. The bottom class is a full disc. |
| `glint` | The sun's specular spot as a radial gradient. It sits between the last water class and the first land class, so land covers it. |
| `missing` | Nodes without data, in the raster's grey (`#626262`). |
| `shading` | The renderer's light factor, `ambient + diffuse·√max(0, n·sun)`, on the mesh normal turned into the view frame. This covers relief shading and the night side together. It is drawn as stacked black layers (and one white highlight) whose opacities multiply to the factor of each step, with an optional `feGaussianBlur`. |
| `contours` | Lines at a round interval (`data-level`), with every fifth one bolder (`class="index"`). Depth lines use `class="depth"`. The styles live in one `<style>` block. |
| `coastline` | The sea-level line. |
| `graticule` | Optional. Meridians and parallels in one path, and the 180° meridian as its own dashed `#antimeridian` path. |
| `limb` | The rim light as a radial gradient over the disc. |

All planet groups sit in `<g id="planet" clip-path="url(#disc)" fill-rule="evenodd">`. A `<metadata id="orbcraft">`
block holds JSON with the projection, frame, centre, radius, sea level, palette, source, data class, grid and the
class table (id, bounds and colour). The file has no `<image>`, no `data:` URI, no script and no external reference.
Every `href` and `url()` points inside the document.

## Camera and projection

- The shot comes from `shotAt(recipe, frame, plugins)`, with `frame` 0 by default. That is the first key of a
  `path`, the turntable start, or a registered camera.
- The disc radius follows `render`: the extent radius is `min(width, height) · fill / 2`. The globe is drawn at the
  sea-level sphere inside it (`radiusPx · radiusM / extentM`).
- The projection is orthographic, with east to the right and north up, as in `native/compute/raster.rs`. It was
  checked by unprojecting the coastline points back onto the sphere.
- **Far side.** Area rings are folded, not clipped. A point on the far side moves radially onto the limb, and
  stretches between far points follow the limb as SVG arcs. The even-odd fill of the folded rings is then exactly the
  visible part. There is one exception: an area containing the antipode of the view comes out inverted, so it gets one
  extra limb circle. The antipode test is a planar point-in-polygon in longitude and latitude, which is exact for
  `data/contours` output. The camera is nudged by about 1e-7° so that this one discontinuity never lies on a grid node,
  edge or pole row; this also covers views from directly above a pole.
- Lines (contours, coast, graticule) are cut at the horizon.
- **Antimeridian.** The grid repeats the seam column. An area split there has two halves with exactly the same seam
  vertices in one path, so they join without a visible seam.

## Level of detail and size

Areas are traced with `data/contours` (marching squares) on an exact decimation of the mesh grid. The decimation uses
every *k*-th node, as `lodChain` does: values are copied, never resampled. Nothing is drawn per triangle.

- **Automatic step.** The smallest *k* whose grid cell spans at least `minCellPx` (1.5) at the disc centre. A
  768-segment mesh at 1920 × 1080 keeps every node; the same mesh at 128 × 128 drops to a coarser grid.
- **Screen simplification.** Visible runs are thinned by Douglas–Peucker at `tolerancePx` (0.25). Near-side rings
  smaller than `minAreaPx` (0.5 px²) are dropped. Coordinates are written with `precision` decimals (1) as relative
  `l` commands.
- **Byte cap.** If the text exceeds `maxBytes` (8 MB by default), the SVG is rebuilt with these fallbacks, in order:
  1. a coarser grid (while a cell stays small)
  2. fewer shading layers
  3. no contour lines
  4. no stars
  5. no shading
  6. an even coarser grid

  Each step taken is listed in `details.degraded`. If the cap still cannot be met, `details.overBudget` is true.

Measured on this machine, from `.local/planet-svg/compare.ts` and the unit test, with default options and a `prepare`
illustrative scene:

| Scene | Output | Time | Bytes |
| --- | --- | --- | --- |
| 256 segments | 1280 × 720 | 0.15–0.4 s (cold start is slower) | ≈ 0.23 MB |
| 768 segments | 1920 × 1080, with graticule | ≈ 0.5 s | ≈ 0.7 MB |
| 768 segments | 1920 × 1080, `maxBytes: 300000` | ≈ 1 s | 0.30 MB |

The last row degraded as follows: grid step 1 → 3, then shading 7 → 3.

Rasterised by Chromium at 320 × 320, the SVG was compared with `render` inside 0.8 of the disc. Water and land agreed
at 92.5 % of pixels (water means blue > 1.5 × red), and the mean channel difference was 8.4.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `width`, `height` | recipe | Output size in pixels. |
| `frame` | 0 | Camera frame. |
| `step` | auto | Fixed grid step. Must divide both the longitude count and the row count. |
| `minCellPx` | 1.5 | Smallest cell at the disc centre for the automatic step. |
| `bandSteps` | 3 | Splits of each built-in palette interval. |
| `bands` | 16 | Quantile classes for custom materials. Sea level is added when the data crosses it. |
| `shading` | `true` | `false`, or `{levels, soften}`. `soften` is the blur in pixels, `0` keeps crisp, fully editable edges. |
| `contours` | `true` | `false`, or `{intervalM, index}`. |
| `coastline` | `true` | The sea-level line. |
| `graticule` | `false` | `true`, or `{stepDeg, antimeridian}`. |
| `limb` | `true` | Rim light and glint. |
| `background`, `stars` | recipe, `true` | Space backdrop and stars. |
| `tolerancePx`, `minAreaPx`, `precision` | 0.25, 0.5, 1 | Screen simplification and coordinate decimals. |
| `maxBytes` | 8e6 | Size cap that triggers the fallbacks above. |
| `title` | generated | Text of the SVG `<title>`. |

## Limits

- **Flattened relief.** The geometry is the sea-level sphere. Relief changes colour and shading but not the
  silhouette, so mountains on the limb do not stick out as they do in `render`. With the default 14× exaggeration
  they can move by up to a few per cent of the radius.
- **Height-band colours.** Each class colour is the mean mesh colour of its nodes. A material whose colour varies
  with longitude or latitude at the same height (ice caps, for example) is averaged within each class. Use more
  `bands` or a fixed palette.
- **Posterised light.** Shading and glint are stepped and approximate the renderer's per-pixel lighting. The rim
  light is alpha-blended rather than added. The night side is a little lighter than in the raster.
- **Water classes.** The glint placement uses the raster's rule (blue > 1.5 × red) on the class colours. Some land
  colours pass that rule, for example archipelago greens around 1500 m.
- **Sub-sampled grid.** Decimation picks nodes and does not average them, so a coarse level can alias fine relief,
  as `lodChain` does.
- **Renderer support.** The blur filter and Inkscape layer attributes are standard SVG. Editors that ignore filters
  show crisp shading steps instead.

## Tests and samples

- `tests/unit/planet-svg.spec.ts` covers:
  - structure, and that the inputs are left unchanged
  - coastline points unprojected onto the true small circle, also across the antimeridian and from a pole
  - the far side and the antipode cases
  - path frame 0, missing data and custom colours
  - automatic LOD, the byte ladder and timing
  - a Chromium rasterisation compared with `render` and with analytic caps

  `ORBCRAFT_PLANET_SVG_CHROMIUM=0` skips the browser part. `ORBCRAFT_PLANET_SVG_SHOTS=<dir>` keeps its PNGs.
- `.local/planet-svg/compare.ts <name> '<recipe json>' '<options json>'` writes `<name>.svg`, `<name>-svg.png`
  (Chromium) and `<name>-raster.png` (`render`). `pair.ts <names…>` puts each pair side by side. Samples are kept
  there: `default`, `hd`, `antimeridian`, `pole`, `seam` and `budget`.
