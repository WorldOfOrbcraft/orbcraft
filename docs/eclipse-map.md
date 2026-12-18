# Eclipse map

`src/gpu/eclipseMap.ts` draws eclipse shadows on a 2D map on the CPU. It reads the same field the globes and discs
use: `createEclipseField` and `eclipseVisibility` from `src/gpu/eclipse.ts`. The shadow model is not derived a second
time. The module adds two things:

- **A map pixel grid.** It holds the surface direction under every device pixel of a map for as long as the map stays
  put.
- **A pass over the grid.** It runs a cone cull, a horizon test and the field.

The planned entry point is `@dajiaohuang/orbcraft/gpu/eclipse-map`. The module has no DOM, React or WebGL
dependencies.

## Why a grid

The old layer called `projection.invert` and `triaxialEllipsoid().surfacePoint` for every pixel. Most of its time went
into the inverse: array allocations, the rotation's `asin`/`atan2`, and degrees converted to radians and back. On a
432² orthographic frame in Node that was 60–80 % of the time. The cone test and the field took the rest.

With a grid:

- **New instant, same map.** When the clock runs and the map does not move, the layer reads the held grid and inverts
  nothing.
- **New map.** After a pan, a zoom or a change of projection, the grid is built from the closed form of d3's own raw
  inverse, with no allocation per pixel. An equirectangular image layer can read the same grid through
  `mapGridLonLat`.

## API

| Export | Use |
| --- | --- |
| `mapPixelGrid(projection, id, {width, height, ratio})` | Builds the grid. `id` is the projection id. With no `id`, the first closed form that agrees on the lattice is used. |
| `mapGridFromInvert(invert, size)` | Builds the grid by calling `projection.invert` per pixel. This is the reference path. |
| `createMapGridCache(capacity = 4)` | Holds grids by `mapGridKey`. The key comes from the projection's parameters (scale, translate, center, rotate, angle, reflections and size), not from the projection object, because maps often make a fresh projection every frame. |
| `mapGridLonLat(grid)` | Longitude and latitude per pixel, made once per grid. |
| `eclipseCones(light, casters)` | Culling cones. The penumbra is widened by 2 % (`ECLIPSE_CONE_MARGIN`). |
| `eclipseMapPass(field, grid, shape, geometry, scratch?)` | Per-pixel visibility as a `Float32Array`. The value is −1 off the map, −2 at night (the whole light below the horizon), and otherwise the uncovered fraction. Also returns `core` flags for pixels that are candidates for a central eclipse, and counts. |
| `eclipseMapPoint(grid, shape, i, unitMetres)` | The surface point the pass used at pixel `i`, for a caller's own classification. |

Pixel centres sit at `(i + 0.5) / ratio` CSS pixels, as in a loop over `projection.invert`.

The shape takes `triaxialEllipsoid`'s radii in metres and its latitude kind. Surface points use the same operations
in the same order as `fromRay` (planetocentric) and `fromNormal` (planetographic).

## Fidelity

**Closed forms.** The closed forms follow d3-geo 3.1 and d3-geo-projection 4.0 step for step. That includes:

- their clamped `asin`;
- `rotateRadians(...).invert`, including the case where d3 leaves the raw latitude alone and the caller drops
  |φ| > 90°;
- `scaleTranslateRotate`, with angle and reflections.

So a grid holds d3's point at every pixel. That includes the pixels beyond the outline that d3 still answers; the
caller clips them to the outline, as before.

Closed forms exist for `equirectangular`, `mollweide`, `orthographic`, `stereographic` and `azimuthal-equidistant`.
Each is checked before use:

- A 9 × 9 lattice of pixels, edges included, is compared with `projection.invert`.
- The grid falls back to `projection.invert` per pixel, and records the reason in `fallback`, when:
  - the two disagree on which pixels have a point;
  - the angle between them exceeds `GRID_TOLERANCE_DEGREES` (1e-9°);
  - the projection is recentred;
  - there is no closed form for it.

**Longitude and latitude.** `mapGridLonLat` is bit-exact to d3 for these grids:

- grids made by `projection.invert`;
- plate carrée and Mollweide grids whose rotation leaves latitude alone.

Other grids take longitude and latitude from the direction vector. A nearest-neighbour image can then pick the other
of two source pixels only where d3's point lies on the edge between them, which is a tie: both are equally near. The
measured cases were 1 to 4 pixels of 186 624 on a polar stereographic view, each within 3e-12 source pixels of an
edge or on a pole.

**What does not change.** Directions and surface points stay in float64, and the cones and the field are unchanged.
The tests compare against the per-pixel path on the same field:

- `tests/unit/eclipse-map.spec.ts` checks:
  - every pixel of nine projection setups (rotations, an angle, a reflection, a zoom beyond the outline, the
    antimeridian), to under 1e-9° with identical validity;
  - surface points against `triaxialEllipsoid` for a sphere, WGS 84 and a triaxial body;
  - identical counts and visibility between the closed-form grid and `projection.invert`;
  - that no shaded pixel is cut by the cones;
  - antimeridian symmetry.
- In Solar, `tests/surface-shadow-grid.test.ts` checks that the eclipse layer's RGBA matches the per-pixel path
  byte for byte, for five map views at two zooms.

## Cost

These numbers come from `bun tools/perf/eclipse-map.ts`: a Moon-like caster over WGS 84, CPU only, the medians of 9
runs on the development machine.

| View | Per pixel (before) | Grid build | Pass over a held grid |
| --- | --- | --- | --- |
| plate carrée 444 × 222 | 8.6 ms | 3.8 ms | 2.2 ms |
| Mollweide 444 × 222 | 11.7 ms | 6.0 ms | 1.5 ms |
| orthographic 432² | 34.0 ms | 4.7 ms | 4.3 ms |
| polar stereographic 432² | 31.2 ms | 5.1 ms | 1.8 ms |
| azimuthal equidistant 432² | 31.3 ms | 8.1 ms | 2.2 ms |

Solar ran its own browser check (Chromium, `.local/eclipse-map/fixture/run.mjs`), including canvas work. On the
orthographic view:

- a repaint at rest went from 77 ms to 11 ms;
- the first sharp paint went from 90 ms to 26 ms;
- frames while the clock runs went from 19 ms to 2.8 ms;
- frames while zooming and dragging went from about 20 ms to about 8.5 ms.

The canvas was byte-identical to the per-pixel path in all five views.

## Memory and lifetime

A grid holds 25 bytes per device pixel: 3 float64 values and 1 byte. A 432² grid is 4.7 MB. `mapGridLonLat` adds
16 bytes per pixel, and only when an image layer asks for it.

The cache keeps the `capacity` most recently used grids. `clear()` drops them. A caller should clear it when the map
unmounts.

## Not on the GPU, for now

Where time remains after the grid, it goes to `eclipseVisibility` on shaded pixels. A 4× zoom into the umbra shades
all 186 000 pixels, and the pass takes about 24 ms in Node.

A WebGL pass would mostly remove that cost. Two things would come with it:

- float32 directions;
- a second visibility implementation, `eclipseGLSL`, whose limb results differ from the float64 probe.

Some probes would then read a different value than the picture shows. A GPU path would also need `createProgramGate`
and its own handling of context loss. It is left out until a measurement shows the CPU pass limiting a real
interaction. The moving frames already sit at about 8 ms.
