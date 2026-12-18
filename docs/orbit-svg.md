# Editable orbit-scene SVG

`orbitSvg` turns an already projected orbit scene into a standalone, editable
SVG string. It takes plain structures only: no DOM, no application data type, no
renderer and no dependency beyond the library's own random helper. The caller
projects its own world to the image first, so the same serializer serves a
2D map of orbits, a tilted 3D-style view or a mock-up.

```ts
import {orbitSvg} from '@dajiaohuang/orbcraft/production/orbit-svg'

const text = orbitSvg({
  width: 1280, height: 720, title: 'Orbital scene', background: '#040811',
  bodies: [
    {x: 400, y: 360, radius: 90, depth: 12, color: '#df995c', accent: '#ffedbf', shadow: '#8e483d', rings: true},
    {x: 820, y: 300, radius: 40, depth: -3, color: '#3a78c8', accent: '#9fd0ff', shadow: '#10244a', light: [-0.6, -0.4, 0.7]},
    {x: 900, y: 420, radius: 11, kind: 'fragment', angle: 0.7, seed: 99, color: '#777', accent: '#bbb', shadow: '#333'},
  ],
  forecasts: [{points: [[0, 500], [400, 420], [900, 380]], color: '#ffb467ab'}],
})
```

## Input

Everything is in output pixels, x to the right and y down. Colours are `#rgb`,
`#rrggbb` or `#rrggbbaa`; the alpha byte becomes an opacity attribute, because
eight-digit hex is not read by every vector editor.

- `bodies[]`: a disc with `x`, `y`, `radius`, `color`, `accent`, `shadow` and an
  optional `depth` (larger is nearer the viewer and drawn later), `rings`,
  `light` (a direction towards the light, x right, y down, z towards the viewer),
  `opacity` and `kind`: `world` (default), `star` (a glow and no dark limb) or
  `fragment` (an irregular rock; `angle` and `seed` fix its outline).
- `bodies[].tiles[]` and `cells[]`: hexagonal tiles of an assembled world, or free
  cells. A body with tiles is drawn as its tiles instead of a disc.
- `forecasts[]`: a polyline with a colour, an optional `width` and `dash`.
- `background`: one flat colour. Omit it for a transparent image.
- `title` and `description` become `<title>` and `<desc>`; they are escaped and
  stripped of characters XML cannot hold.

## Output

One `<svg>` with a `viewBox`, deduplicated `<defs>` gradients and these groups,
bottom to top: `halos`, `forecasts`, `bodies` (ordered by `depth`), `assemblies`,
`fragments`, `cells`. Each body is a `<g id="body-N" data-kind>` whose parts
(`ring-back`, `disc`, `ring-front`, `glow`) are plain circles and paths, so a
vector editor can recolour, move or delete them. The ring is split into two
halves so the planet sits between them. The element set is `svg`, `title`, `desc`,
`defs`, `g`, `path`, `circle`, `rect`, `radialGradient`, `linearGradient`, `stop`.

There is no script, style sheet, external reference, text label, trademark or
embedded bitmap. Items wholly off the image are left out (`cull`, on by default).
Forecast segments entirely outside the image are dropped and the remainder keeps
its real coordinates.

Invalid input throws a `RangeError` rather than writing a broken file: a
non-finite number, a non-positive size or radius, a colour that is not hex, an
unknown `kind`, or input beyond `orbitSvgLimits` (16384 px per side, 8192 bodies,
32768 tiles, 4096 forecasts, 200000 forecast points, 16 MiB of output). The input
objects are never changed, and equal input gives equal text.

## What it does not claim

It is an editable vector illustration of the view, not a pixel copy of a frame
rendered by a canvas or GPU backend. Differences from a bitmap capture include:
flat radial shading in place of procedural surface texture, painted strokes,
atmosphere and per-pixel lighting; no star field or nebula backdrop; no past
trails, velocity vectors, selection marks or labels; fragments and tiles use a
fixed facet pattern; bodies smaller than a pixel are the caller's decision to
pass or omit. Colours and shading are illustrative, not measured.

## Saving

The serializer only returns text. Saving is the host's job, and a host that
exposes a native save should keep it behind its own allow-list, dialog and size
check; never hand untrusted script a path or a generic file-write API. A web page
can offer the text as a `Blob` download with type `image/svg+xml`.
