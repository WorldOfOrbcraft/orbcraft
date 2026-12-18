# Procedural planet discs

Import createPlanetDiscs from src/gpu/planetDiscs when developing against
Orbcraft source. Give it a dedicated WebGL2 canvas. Set the canvas width and
height to the device-pixel dimensions, then use the same device pixels for
each disc centre and radius. Input order determines which disc appears in
front when bodies overlap. The renderer clears to transparent every frame.

Each disc takes a fixed seed, an angle in radians, and a colour scheme of
three six-digit RGB hex strings. The disc centre faces the east-positive
longitude angle, projected north remains up, and longitude increases
toward the right across the visible face. Supply an absolute angle from
the simulation clock. The render call's time parameter is elapsed seconds
for evolving gas and magma patterns. Passing unchanged time and angle
replays a paused frame. An optional unit light points from the planet
toward the light in screen coordinates, with right, up and toward the
viewer as the positive axes.

Paint and relief strokes use east-positive longitude and north-positive
latitude in degrees. Radius is relative to the body's diameter and maps to
a spherical angular radius of 2 times the supplied radius in radians.
Every stroke is drawn, in input order. Raise and lower change the
apparent terrain lighting and tint. Paint, ice and lava overlay their
surface materials. The renderer does not represent terrain beyond the
sphere's silhouette, displace the surface mesh or model geology.

Up to 32 strokes are evaluated per pixel. Once a list grows past 32, the
renderer bakes all but the newest 16 into body-fixed equirectangular
textures of 1024 by 512 texels, and each pixel then samples those
textures once and evaluates at most 32 newer strokes. Continuous drawing
bakes 16 strokes at a time, over a scissored rectangle around them.
Baked strokes look the same as live ones apart from texture resolution:
the edges of small strokes on large discs are softer, by up to a few
tens of 8-bit levels on individual pixels. Longitude wraps across the
antimeridian and caps over a pole bake whole texel rows.

Stroke lists may be new arrays or reused arrays changed in place with
push, splice, element replacement or field edits. The renderer compares
the baked strokes' values every frame and rebakes when an earlier stroke
changes, so undo above the baked part costs nothing and undo or edits
inside it rebake the list once. A new array whose leading strokes equal
a baked list, such as a reloaded save, reuses that bake. Each baked list
holds about 8 MB of textures, plus one shared 8 MB scratch set while any
list is baked. A list unused for 60 renders, or cut to 32 strokes or
fewer, releases its textures, and dispose or a lost context releases all
of them. A context without float colour targets stores relief in 8 bits;
one that cannot render to the textures at all draws only the newest 32
strokes. Discs without strokes use a shader that has no stroke code.

The renderer uses procedural noise on 3D unit directions, with separate
ocean, forest, desert, ice, magma, metal, crystalline and gas materials.
Optional rings have two main gaps, a tilted plane, self-shadowing from
the sphere, and distinct front and back depth tests. Atmospheres use
a soft analytical edge. No terrain or imagery is loaded from the network.

Rendering uses one scissored draw per visible body and reduces procedural
detail on smaller discs. Cost scales with the total pixel coverage,
including overlap, atmospheres and rings. Gas and editing use additional
fragment work, and a full rebake of a long stroke list costs one pass
per 32 strokes over their bounding texels. Test performance on the device and drawing size used by
your application. On a lost context, render calls skip drawing until
the browser restores the context. Call dispose when removing the canvas.

## Observations and recording

Give each disc an immutable 2:1 `surfaceImage` and optionally an independent `cloudImage`. Decoded objects are cached by identity. Call `releaseImage` when an image leaves the source cache. Transparent areas reveal the underlying material. For a measured-only view, composite known gaps on a disclosed neutral ground and set `requireSurfaceImage` so a missing or rejected image skips the disc. Check `skippedSurfaces` after drawing. Only use `opaqueSurface` for [verified full coverage](disc-opaque.md). See the [image contract](surface-image.md).

### Relighting measured terrain

```ts
import {createDiscRelief} from '@dajiaohuang/orbcraft/gpu/planet-discs'

const dem = await reader.elevation(bodyId, 4096, signal, 4096)
if (dem) {
  const {width, height} = dem.level
  disc.relief = createDiscRelief({width, height, samples:dem.samples, radiusM})
}
```

Use the physical reference radius in metres, independently of the projected disc size. The input is a 2:1 global raster of cell centres from west to east and north to south. The gradient code is shared with `hillshadeGrid`. It wraps longitude, uses one-sided differences next to gaps, and floors the east-west spacing at 2% of its equatorial value near the poles. Int16 −32768 and non-finite heights are missing by default. Missing centres have a flat normal. A separate `waterLevelM` clamps the height used for shading only, including closed depressions below that plane. Leave it unset for negative elevations on the Moon or Mars. Do not attach a modern DEM to a reconstructed Earth.

The two slope bytes per cell represent east and north rise/run in steps of 1/254, clipped to ±0.5 after optional vertical exaggeration (default 1). The renderer limits the resulting normal perturbation. This is a display layer. It cannot displace the limb, cast terrain shadows or change picking, collisions or the source heights. WebGL uses a mipmapped linear RG8 texture on unit 8 in the natural shader. Canvas samples the same two channels bilinearly. A compiling or unavailable natural shader can draw a smooth sphere until the program is ready.

Create each level once and pass the same object to every frame. For large grids use a worker and transfer only the new slope buffer. Keep the source DEM intact. Release a discarded field with `releaseImage(disc.relief)` just as for an image. A 4096 × 2048 field uses 16 MiB on the CPU and about 21.3 MiB in GPU mip levels. A full 8192 × 4096 field uses 64 MiB and about 85.3 MiB respectively.

### Texture budget

`createPlanetDiscs(canvas, {deferCompile:true, imageCacheBytes})` counts each full mip chain against an LRU byte limit. The default is 256 MiB. Zero skips image uploads. Clouds or slopes that would evict a layer bound earlier in the same draw are omitted for that draw. Budget for all maps visible in one frame, including offscreen subjects retained by a recorder. Three 8192 × 4096 RGBA images require about 512 MiB of texture storage with mipmaps. A 2048 × 1024 cloud layer adds another 10.67 MiB. These estimates exclude decoded source images, drawing buffers and driver overhead. Compare `imageUploads` across identical frames to check for re-uploads. Context restoration starts a new count.

Run the opt-in Chromium WebGL2 pixel tests from the repository root.
They use SwiftShader for repeatable software rendering. Setting the
optional screenshot directory writes planets.png after the scene renders.

    $env:ORBCRAFT_DISC_WEBGL='1'
    $env:ORBCRAFT_DISC_SCREENSHOT_DIR='.local/planet-discs'
    rtk bun test tests/unit/planet-discs-webgl.spec.ts tests/unit/disc-strokes-webgl.spec.ts
