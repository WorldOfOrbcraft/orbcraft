# Impact rock

`@dajiaohuang/orbcraft/simulation/impact-rock` (`src/simulation/impactRock.ts`) draws a free impact fragment as broken,
tumbling rock in Canvas 2D. It is for persistent fragments that the player can grab and drag. Transient sparks, embers and
chunks come from `simulation/impact-overlay`.

```ts
import {createImpactRockPainter} from '@dajiaohuang/orbcraft/simulation/impact-rock'

const rocks = createImpactRockPainter()          // one per canvas or app; holds a bounded sprite cache
rocks.draw(ctx, {id, seed, material: 'magma', color, accent, shadow, atmosphere}, x, y, r, {angle, heat})
```

- `r` is the collision radius in the context's current units. Every silhouette vertex lies within `[0.52, 1]·r`
  (`RIM_MIN`, `RIM_MAX`), and the mean radius is above `0.72·r`. Picking and collision against the disc stay honest.
- `angle` is the screen rotation. The shape and its texture turn with it. The light is given in screen space, so it
  moves across the rock as it tumbles. The default light comes from the upper left; pass `light: {x, y, z}` to change
  it. A negative `z` lights the rock from behind.
- `heat` runs from 0 to 1 and should decay as the fragment cools. Lava fragments keep a glow floor. Ice fragments
  glow cooler and weaker.
- The caller's `globalAlpha` multiplies every layer and is restored afterwards. The context transform is used as
  given, so DPR scaling is detected from it.
- `material` is free text, matched by `impactArt/material` `materialKind`: rock, metal, ice, ocean, lava, gas or star.
  Gas and star fragments become torn soft clumps instead of hard solids. Matching is by keyword, so pass the material
  family (`'rock'`, `'magma'`, ...), not a biome such as `forest`, which contains `ore` and matches metal.

## Look

The shape is deterministic in `(seed, id)`. It has 7–9 major vertices. Four fragments in five keep a smooth arc of the
parent's surface (the skin). The other sides are broken fracture planes, refined by midpoint displacement per level of
detail. A finer level only adds vertices between the coarse ones, so zooming never reshapes a fragment. Each facet
exposes its 3D plane (`normal`, `offset`).

Hard materials (rock, ocean crust, lava, metal and ice) are baked per pixel by `impactRock/pixels`. There are no
outlines or strokes.

- **Relief.** The height field is the lower envelope of the fracture planes, so faces meet in convex ridges. The
  envelope is evaluated at a slightly warped position, so the crests wander instead of running straight. Edges fall
  off steeply and are chipped. On top come band-limited roughness, ledges along the bedding that come and go, craters
  and micro-pits on the old surface, vesicles in lava, and the grooves of a few tapering cracks. Cracks run in from
  broken edges, and one in three follows the bedding.
- **Shading.** Normals, two-scale cavity occlusion and a soft self-shadow are marched through the height field
  toward the light. Shading is Lambert, with wrap and a cold scatter for ice, and Blinn gloss for glassy lava, ice and
  metal. Colour is in linear light with a filmic shoulder, so the shadow side is dark but keeps its texture.
- **Albedo.** The fresh interior has strata, mottling, mineral grains and a per-face tone. The skin carries the
  parent's colours, weathered and desaturated, with a dark seam at the crust base. Cracks are dark in rock and pale in
  ice, where inner fractures scatter light. Broken metal shows etched lamellae.
- **Heat.** A temperature field is hottest in cracks, along the crust seam and in concavities of the fresh faces. On
  the skin it stays low. Lava fresh faces and vesicles run hotter. A cool layer shows only the hottest seams, which
  carry the late glow. A hot layer lights the fresh faces in incandescent colours. Ice does not incandesce: its heat is
  a faint pale melt sheen. Lava keeps its glow floor. Emission stays inside the silhouette, with no halo.
- **Consistent sizes.** Noise comes from a prefiltered tile sampled at one sprite pixel's footprint, and sub-pixel
  cracks and pits fade by area. Neighbouring size steps therefore show the same rock.

Gas and star fragments stay torn soft clumps (`impactRock/bake`, vector). The vector painter is also the fallback for
hard rock when the sprite surfaces offer no pixel access (`createImageData`/`putImageData`).

Fracture ridges use a smooth lower envelope in the baked height field. Exposure, mineral tone and roughness follow the same blend, so a triangle boundary does not leave a colour step. Heat along the weathered rim collects in broken pockets. The collision radius and outline remain independent of both the light and the temperature.

## Cost

| on-screen radius (device px) | path |
| --- | --- |
| < 2.2 | one `fillRect` fleck in the lit tone |
| < 5.5 | coarse silhouette, one lit gradient fill plus an additive heat fill, no cache |
| < `litLimit` (14) | one blit of the nearest of eight lit bearings, plus 0–2 heat blits |
| larger | two bearings blended (2 blits when opaque, 3 at partial opacity, exact), plus 0–2 heat blits |

- **Size steps.** Sprite sizes step in thirds of an octave, so a sprite is scaled by at most 26%. Sprite radius is
  capped at 220 device px. Beyond that the sprite is scaled up and stays soft rather than aliased.
- **What a size step bakes.** One light-independent field, then lit sprites for 8 light bearings (45° apart, at the
  light's elevation in 15° steps) and two heat sprites. Bearings bake lazily as the rock turns. Tumbling and light
  changes only blend cached bearings.
- **Jobs.** Call `beginFrame()` once before drawing a moving scene. Without explicit frames the painter
  uses rolling 12 ms windows. Each window gets both a work allowance (`bakeBudget`, 2e5 pixel units)
  and a measured time allowance (`bakeTime`, 4 ms by default). It starts at most `bakesPerFrame` (3) new fields and 24 lit or heat sprites. A large field spreads over
  several frames while a cached neighbouring size, or a neighbouring bearing, stands in. With nothing to stand in, a
  first preview uses the same material in miniature, with a shaded chip as the final fallback.
- **Still view.** While `pending` is true, repaint the same scene with `beginFrame(true)`. The painter finishes
  visible layers in order and lowers the largest sprite size when their combined footprint exceeds the LRU.
  A single step can exceed the time allowance. See [frame budgets](impact-budget.md).
- **Bounds.** The sprite cache is an LRU bounded by `maxPixels` (6 Mpx) and `maxEntries` (2048). Fields live in a
  second LRU (`maxFieldPixels`, 1.6 Mpx) only while their sprites are pending.
- **Measured.** In the original per-pixel benchmark on a desktop core, before the ridge blend, a field takes 0.4 ms at R 20, 1.3 ms at R 40, 7 ms at R 100 and
  30 ms at R 220. A lit bearing takes 0.1, 0.2, 1 and 5 ms. The first bake also builds the 256² noise tile once.
- **No canvas.** Without `OffscreenCanvas` or a document, or when `createCanvas` returns null, the painter draws
  directly with the vector painter, uncached.

`stats` reports entries, pixels, bakes, fields, hits, stand-ins, deferred, direct, flecks and chips.
