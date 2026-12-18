# Orthographic surface tile atlas

The WebGL2 surface tile cache adds imagery detail to an existing globe
renderer. It selects visible geographic tiles, queues them by proximity
to the visible centre, and keeps recently used tiles within a bounded
atlas. The caller owns the base colour texture, projection, assets, and
WebGL context.

```ts
import {
  createSurfaceTiles, fetchSurfaceTileSource, surfaceTileShader,
} from '@dajiaohuang/orbcraft/gpu/surface-tiles'

const tiles = createSurfaceTiles(gl, {
  source: fetchSurfaceTileSource('./manifest.json', (column, row) =>
    './tiles/' + column + '-' + row + '.png'),
  minRadiusPx: 850,
  onChange: invalidateFrame,
})
await tiles.initialize()
tiles.update(longitude, latitude, globeRadiusPx, viewportWidth, viewportHeight)
tiles.bind(2, 3)
```

A source may instead supply a static manifest or an asynchronous manifest
callback and implement tile(column, row, signal) directly. The tile callback
returns a north-up ImageBitmap. Ownership transfers to the cache, which
closes it after upload or discard. Callbacks should respond to cancellation
so their request slots can be reused promptly. The HTTP helper uses the
URLs supplied by the caller and lets the browser decode its supported
image formats.

## Coordinates and shader

The manifest gives width, height, columns, rows, and tileSize. Use a global
2:1 equirectangular grid with dimensions that are exact multiples of its
square tile size, a power of two from 64 to 1024 pixels. Tile columns count
east from longitude -180 degrees and rows count south from latitude
90 degrees. Longitude wraps and the pole rows clamp.

update accepts the visible centre in degrees, followed by globe radius and
viewport size in the same pixel units. Its optional last argument is a
screen position {x, y} for the centre of a panned globe, measured from the
upper-left of the viewport. A fully offscreen globe uses the base colour.

Insert surfaceTileShader in a high-precision GLSL ES 3.00 fragment shader.
Bind its uTileAtlas and uTileIndex samplers to the distinct units passed to
bind, then call sampleDetail(uv, baseColor), with north at uv.y = 0. At
loaded tile boundaries the shader interpolates across both tiles. Where a
neighbour is missing, it fades back to the caller's colour near that edge.
Apply any colour-space conversion consistently to both images. The module
returns their sampled RGB values in the imagery's stored encoding.

## Runtime and lifecycle

Defaults are four concurrent loads, one retry interval of 15 seconds,
eight atlas slots along each dimension, and a maximum atlas side of
4096 pixels. The latter caps the default RGBA8 atlas allocation at 64 MiB,
subject to the GPU texture limit and chosen tile size. The atlas allocates
storage on the first usable tile. Metadata and its small index can load
before the view reaches the configured minimum globe radius.

Requests outside the desired view are canceled. Failed tiles fall back to
the base surface while other requests proceed. The current view has
priority during replacement and out-of-view atlas slots use least-recently
used eviction. onChange requests a host redraw when imagery availability
changes.

Use dispose when leaving the view. Context restoration is owned by the
host. Dispose the old cache and initialize another one on the restored
context. The cache preserves unpack state and the active texture unit.
bind changes the two texture bindings selected by the caller.
