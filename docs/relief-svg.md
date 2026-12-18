# Relief SVG

`reliefSvg` turns a regional grid of cell-centre heights into one editable,
flat vector map: equirectangular, north up, east positive, with fine depth and
height bands, a separate coastline, lakes, exposed seabed, ice, ticks, a legend
and attribution passed in by the caller. It is plain TypeScript on numbers and
strings: no DOM, no Node, no raster image, no script, no link, no font file.
The same call runs in a browser, a worker, Node or Bun.

```ts
import {reliefSvg} from '@dajiaohuang/orbcraft/production/relief-svg'

const {bytes, details} = reliefSvg({
  width: 1024, height: 512,            // cells
  bounds: [112.5, 20, 122.5, 25],      // west, south, east, north, degrees
  heights,                             // metres, row-major, north row first
  water,                               // optional, non-zero = water (default heights < 0)
  exposed,                             // optional, non-zero = dry seabed
  ice,                                 // optional thickness in metres, >= 1 is ice
  noData: -32768,                      // optional; NaN and infinities are missing anyway
}, {
  title: 'Sunda shelf at the last glacial maximum',
  credit: 'Reconstruction: A. Author, 2026. Elevations: GEBCO 2024.',
  basis: ['Sea level 120 m below present (Lambeck 2014).', 'Ice from ICE-6G.'],
  levels: [-4000, -2000, -1000, -200, -100, -50, 0, 100, 500, 1000, 2000],
  width: 2400, maxBytes: 4e6,
})
```

`bytes` is the SVG text (UTF-8), `details` says what was drawn and what was
given up (see below). The inputs are never modified.

## Input

- `heights` are metres relative to sea level at cell centres, row-major, the
  north row first. Cell `(i, j)` sits at
  `west + (i + 0.5)·dx`, `north − (j + 0.5)·dy`. Non-finite values and
  `noData` are missing.
- Longitude is east positive. `east` may exceed 180 (a region across the
  antimeridian) as long as `east − west ≤ 360`. Tick labels wrap to ±180, so
  190°E reads 170°W. Latitude is north positive within ±90.
- `water` is the external mask (non-zero is water), else `heights < 0`. It
  overrides the sign of the height: a lake above sea level and a dry basin below
  it both work. `exposed` (non-zero) is dry seabed and wins over `water`.
- `ice` is thickness in metres; one metre or more is ice. Missing or negative
  values count as no ice.

## Layers

Every layer is a top-level `<g id="…" inkscape:groupmode="layer"
inkscape:label="…">` (Inkscape layers; plain named groups in Figma and
Illustrator), in painting order. A layer with nothing to draw is left out.

| id | content |
| --- | --- |
| `background` | paper rectangle of the map |
| `sea` | `sea-0 … sea-n`: stacked depth bands |
| `lakes` | `lake`: enclosed water bodies |
| `land` | `land-0 … land-n`: stacked height bands of all dry ground |
| `dry-seabed` | `dry-seabed-0 …`: exposed seabed, own sand/grey palette, over the land |
| `ice` | `ice-0 …`: thickness classes 1, 500, 2000 m, translucent with an edge |
| `contours` | `isobaths-minor/-index`, `isohypses-minor/-index`, one `<path data-level>` per level |
| `coastline` | `coast` (sea) and `lake-shore` as their own stroked paths |
| `no-data` | `no-data-area`, dashed grey, over everything traced |
| `graticule` | `graticule-meridians`, `graticule-parallels` |
| `frame` | `outline`, `ticks-major`, `ticks-minor`, `tick-labels` |
| `contour-labels` | `N m` along the longest index line of each index level |
| `scale-bar`, `legend` | bar true along the standard parallel; one row per band set |
| `credit`, `basis`, `title` | the caller's text, wrapped; the title above the map |

Colour bands are **stacked**, not sliced. `sea-k` covers all water at or above
its lower bound `data-min` (and `sea-0` all water), so neighbouring bands never
leave hairline gaps, a band is one path to recolour, and deleting a band lets
the one below show. The bounds are in the attributes (`data-min`, `data-max`).
Sea bands are drawn in the order deep to shallow, land bands low to high.

Colours are tied to metres, not to band numbers: a depth has the same blue in
every map, whichever levels the map uses. Exposed seabed is deliberately sandy
and grey, so a lowstand shelf never reads as vegetated land.
All paths use `fill-rule="evenodd"` on their group; holes are subpaths.
Styling is by presentation attributes on groups and paths, with no `<style>`
element and no `url(…)`, which is what Figma's importer handles best.

### Sea, lakes, land, dry seabed

- **Dry ground** is everything that is not water, including exposed seabed.
  The land bands are traced over all of it; the exposed seabed layer is drawn on
  top, so the two never need matching edges.
- **Sea and lakes.** Water cells are grouped into 4-connected bodies. A body is
  a lake when it does not touch the region's outline and has at most
  `lakeMaxFraction` (default 0.04) of the region's cells; everything else is
  sea. A lake therefore shows as a hole in the land and as its own flat-coloured
  layer with its own `lake-shore`. A sea basin that fills much of the region stays
  sea; raise `lakeMaxFraction` to have the caller's idea of "enclosed" win.
- **Coastline.** Traced from the water mask with the magnitude of the height as a
  weight, so when the mask follows the sign of the height it lies exactly where
  the linearly interpolated height crosses zero (a quarter of the way between
  −100 m and +300 m, not half-way), and in proportion to the two heights when the
  mask differs. The same numbers trace the sea, the land and the coast, so they meet.

## Levels

`levels` are metres: depths negative, heights positive. They split the colour
bands and give the contour lines. Zero is the coastline and never a contour or
a band bound. Levels are sorted and deduplicated; a level the data never
reaches draws nothing. By default fine ladders are chosen from the data: depths
5, 10, 20, 30, 50, 75, 100, 150, 200 … 10 000 m, heights 5, 10, 20, 50 …
8000 m, scaled by a power of ten for a region with much less relief, and
only as far as the data reach. `details.levels` lists those used.

Index contours are the multiples of 1000 m (or every fifth level when there
are none); the labels sit on them.

## Projection and layout

The map is equirectangular with the east–west scale true at a standard parallel,
by default the middle of the region (limited to ±85°; override with
`standardParallel`). Pixels per degree: `ky = kx / cos φ0`. The image height
follows from the width and the bounds; `details.projection` gives the pixel scale
and metres per pixel at that parallel (the planet radius is `radiusM`, default
Earth's mean radius 6 371 008.8 m; it is only used for the scale bar and
`details`). Away from φ0 the east–west scale is off by the factor `cos φ / cos φ0`: a
region ±5° around 30° is off by under 2 % at its edges, ±20° around the equator
by 6 %, but ±20° around 40°N by +23 % at 20°N and −35 % at 60°N. The scale bar says "true
along" its parallel. Distances anywhere else need a proper projection.

`width` is the image width including margins (default 1600); text sizes follow it.

## Precision

- **Positions.** Outlines come from marching squares with linear interpolation
  along cell edges on the cell-centre grid. A crossing is placed within a fraction
  of a cell for smooth data (a cone of 50 cells' radius keeps its area within 1 %),
  with a worst case of half a cell for a mask-derived edge, which comes out as a staircase smoothed only by the
  corner cuts of marching squares (`details.grid.cellPx` gives the cell size in
  pixels). Nothing is smoothed beyond that; it does not invent detail finer than
  the grid, and a coarse grid (cells over 12 px) shows straight facets, which the
  writer warns about.
- **Bands.** The edge of a band is the contour of `min(water field, height − t)`
  (likewise for land and seabed); within one cell where both limits act the
  interpolation is approximate, and the error stays inside that cell.
- **Pen.** Coordinates are rounded to 10⁻ᵖʳᵉᶜⁱˢⁱᵒⁿ px (default 0.01 px; the
  steps are relative on a fixed integer grid, so rounding never accumulates) and
  every outline is simplified with Douglas–Peucker on the screen at
  `tolerancePx` (default 0.2 px). The largest deviation of a vertex from the
  traced line is that tolerance plus the rounding. Rings under half the
  tolerance squared in area are dropped.
- **Edges.** The grid is padded by one cell and the padding is clamped back onto
  the outline, so areas close exactly along the frame and lines reach it.
- **Missing cells** take the class of the nearest valid cell under the
  `no-data` layer, so no layer has a gap there; the layer's edges run along cell
  edges (corners cut at 45°).

## Size and degradation

`maxBytes` (default 8 MB) caps the UTF-8 length of the text. The map is traced
once; when the text is too big it is written again with a coarser pen and less
detail, one step at a time, until it fits:

1. tolerance 0.5 px; 2. one decimal; 3. tolerance 1 px; 4. minor contour lines
dropped; 5. contour labels dropped; 6. every second colour band dropped;
7. tolerance 2 px; 8. all contour lines dropped; 9. every fourth colour band;
10. whole pixels; 11. tolerance 4 px.

Each step taken is in `details.degraded`; the coastline, the frame, the legend
and the attribution are never dropped. If the cap is still not met,
`details.overBudget` is `true` and the result is the smallest form. Dropping a
band only merges its colour into the one below (bands are stacked), so a
degraded map stays valid and editable. `details.bytes` is exact.

Cost is linear in cells: a 1024 × 512 grid with 34 levels takes about 1.3 s
(Bun on a desktop; contouring runs in the library's WebAssembly kernel, with no
fallback when WebAssembly is unavailable) and writes 2–5 MB; the pen, not
the width, sets the size.

## Safety

Text from the caller (title, credit, basis) is cleaned of characters XML 1.0
forbids and lone surrogates, folded to one line, and escaped (`& < > " '`). The
output has no `script`, `image`, `foreignObject`, `a`, `use`, `style`, event
attribute, `href` or `url(…)`. The only URLs are the two namespace declarations;
a URL in the credit is text. Credit and basis are written as given, wrapped to
the map width (credit up to 4 lines, basis up to 8; longer text is cut with an
ellipsis in the drawing, and `details.warnings` says so), and in full in
`<metadata id="orbcraft-relief">` as JSON. The writer adds no attribution
of its own: with none passed, `details.warnings` says the map carries none.

## Details

`details` holds `bytes`, `maxBytes`, `overBudget`, `degraded`, `attempts`,
`projection`, `bounds`, `map` (frame rectangle in pixels), `grid` (cells, cell
size in degrees and pixels, valid and missing counts), `cells` (sea, lake, land,
exposed, ice counts), `levels`, `bands` (kept per layer), `layers` (paths and
points per layer), `ticks`, `pen`, `credit`, `basis`, `warnings` and `ms`.

## Limits

- It draws what the grid says. A mask edge is only as smooth as its cells;
  smoothing for looks belongs in the data, not in the writer.
- A region across the poles or wider than 360° is not supported; very narrow
  or tall regions that would make an image taller than 32 768 px are refused
  (`RangeError`). More than 64 million cells is refused.
- It does not decide what is science and what is illustration. Say which it is in
  `basis`; the writer states only what the numbers are (depths, heights, masks).
- There are no sub-grid features, rivers or names; add them in the editor.
