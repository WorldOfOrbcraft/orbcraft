# lib-labels-0260: area names without a painter, names along lines, SVG output, graticule text and rim, coverage audit

0.26.0 line "labels" (`.local/briefs/2026-12-15/0260/labels.md`). Branch `lib-labels-0260` from `next` @ 682bc76
(0.25.0). Each item names the site that asked for it (`docs/library-needs.md`) and the API that answers it. Every new
function is its own module of `./labels` or `./overlays`, so an import that does not use it carries none of it
(`tests/unit/shaking-0260-labels.spec.ts`). No byte or time limit is added; `bun tools/perf/labels-0260.ts` only prints.

## Area names without a region painter (warhammer, toril, lands-between)

`createMapLabels().regions(painter)` needs a region painter that draws. Warhammer draws with `drawRegions` +
`placeMapLabels`, lands-between with `drawPlaneRegions` (which keeps no anchors), toril only outlines its macro-region
layer (`painter.outline`). `addAreaLabels(labels, areas, project, options)` of `./labels` hands such names to the same
set, with the anchors, candidates, shifted copies and fallbacks of `labels.regions`:

```ts
drawPlaneRegions(ctx, projection, layer, {fill})                      // shapes only, no `label`
addAreaLabels(labels, layer, projection, {text: r => name(r.name), measure: t => [ctx.measureText(t).width + 4, 14], font})
addAreaLabels(labels, capitals, projection, {measure, kind: 'province', idPrefix: 'p:'})   // items with a `point`, or `anchors`
```

- `areas` is a `RegionLayer` (anything with `regions`), a list of `Region`s, GeoJSON features with an `id`, or one's own
  items: `{id, text?, geometry | anchors | point, source?, priority?}`. Where the name goes comes from `anchors` (a
  painter's `labelAnchors(id, regionLabelAnchors)` works, `options.anchors` supplies them), else the geometry's
  `areaLabelAnchors` (`regionLabelAnchors`, worked out once per geometry object and kept), else the single `point`.
- The priority is the room the area gives on the canvas (its widest inscribed circle in pixels, as the painter's), times
  `priority`; a bare point has its text's width. `regionAnchorRadius(to, anchor)` is exported for pages that rank by it.
- A layer drawn by `drawPlaneRegions` therefore needs no change in the drawing: leave `label` out of the style and add
  the names here. `project` is the plane projection (`planeFrameProjection`) or any function of the frame's units.
- Benchmark (`bun tools/perf/labels-0260.ts`, 400 areas of 80 vertices, medians of 9 rounds of 20 frames): anchors kept
  per geometry 2.4 ms a frame, worked out every frame 7.1 ms.
- Site code that goes: azeroth's, warhammer's, toril's and lands-between's own request gathering over their name points
  (lands-between: the precomputed name points become `anchors` or `point`; toril: `painter.outline` stays, the names come
  from `addAreaLabels(labels, painter-regions, ...)` with `anchors: item => painter.labelAnchors(item.id, regionLabelAnchors)`).

## Two painters in one set (snaiad's ecozone mode)

`labels.regions` already took any number of painters; what was missing was a way to keep their labels apart when their
regions share ids (biome `1` and province `1`). New option `idPrefix` (and the existing `kind` and `priority`):

```ts
const labels = createMapLabels()
biomes.draw(ctx, p, {...style, label: nameOf, ...labels.regions(biomes, {kind: 'biome', idPrefix: 'b:', priority: 0.5})})
provinces.draw(ctx, p, {...style, label: nameOf, ...labels.regions(provinces, {idPrefix: 'p:'})})
for (const label of labels.layout({width, height, order: ['region', 'biome', 'point']})) drawMapLabel(ctx, label)
```

`mapLabelKey` is `kind` + `id`, so with different kinds or prefixes `createLabelLayoutCache` keeps them apart. Tested in
`tests/unit/labels-0260.spec.ts` ("two painters in one set").

## Names along lines in one step (arda, hyborian, lovecraft, toril, continent)

`addCurvedLineLabels(labels, lines, project, {text, measure, height, font, ...CurvedLineLabelOptions})` of `./labels`:
items `{id, text?, line, source?, priority?}` (a `LineString`, a `MultiLineString` or positions, in the frame's units)
become `line` requests: glyph advances measured, the line put on the canvas and cut at what is not drawn and at jumps
(`curvedLineLabelCandidates`), the request's `parts` set, and `MapLabelData.curve` carrying the glyphs and each
candidate's placement. Draw with `drawCurvedLabel(ctx, label, {halo})` (or `drawMapLabel` for the upright ones), or write
SVG with `svgCurvedLabel`. A curved name has no fallbacks: it is placed whole or not at all. Lines with no text, none
on the canvas, or shorter than the text have no request. The rivers need named entries with citations first (content
work: hyborian, lovecraft); the library step is this one.

`drawGlyphs(ctx, glyphs, placed, {halo, haloWidth})` gains a halo (continent's need): each glyph is stroked under its fill.

## SVG and DOM output (azeroth, solar)

`svgLabel(label, {align, inset})` turns a placed label into `{text, x, y, anchor, scale, transform, font, box,
attributes, props}`: `attributes` by SVG's names (`text-anchor`, `dominant-baseline`), `props` by React's; a fallback's
scale becomes `translate(x y) scale(s)` with the text at 0, 0. `box` is the layout's box for a DOM element placed by
`left`/`top` (solar's `TrajectoryCanvas` places labels as absolutely positioned elements from `placeMapLabels`: with
`createMapLabels().point(...)` and `svgLabel(...).box` the same layer takes the layout with markers and fallbacks).
`svgCurvedLabel(label)` gives one `transform` per glyph (`translate(x y) rotate(deg)`, text-anchor middle, as
`drawGlyphs`) and a `path` through the glyph centres for a `<textPath>`; the per-glyph form is exact, the path form
follows the renderer's metrics. Size the requests without a canvas with `estimateTextWidth` (0.25).
Not here: `attachZoomGestures` taking an SVG element (azeroth) is the view line's.

## Graticule label text and the rim (orions-arm #7, ochre #6)

- `graticuleLabelRequests(..., {format: (kind, value, text, line) => string})`: the text is formatted before it is
  measured and carried as `GraticuleLabelData.text`; lines keep their longitudes. A sky seen from inside:
  `format: (kind, value, text) => kind === 'meridian' ? graticuleText('meridian', -value) : text` (or through
  `fromSkyLongitude`). `createMapLabels().graticule` passes it on; its ids stay the line's kind and value.
- `rim: 'also' | 'only' | {meridian, parallel}` (+ `rimCost`, default 0): where a drawn line ends because the projection
  draws no more (a clip angle, a lobe), a candidate stands just inside the end, the box's far corner `inset` from it,
  `edges` code 5. `only` leaves no other place on the line (candidates at the canvas edges stay: see `edges`). On a polar
  azimuthal view (clip 80°) `{meridian: 'only'}` labels the 12 meridians round the rim and leaves the parallels alone.
  `rim` off is exactly 0.25.0 output.

## Complement audit (ochre #4)

`auditRegionCoverage(layer | regions, {limit, polar, allow, seams})` of `./overlays`: for each region the share of the
sphere `drawRegions` paints (d3's area of `woundForSphere(geometry, polar)`), the share the rings as given read as, and
whether a ring crosses ±180° or winds a pole. Issues: `over-half` (more than `limit`, default 0.5), `complement` (the
painters rescue it by winding but d3, GeoJSON exports and `drawPlaneRegions` under a sphere paint the rest of the globe),
`seam`, `pole`. `allow` lists regions meant to be large or to wind a pole. For a build step or test:
`expect(auditRegionCoverage(layer).issues).toEqual([])`. Nothing is drawn or changed.

## The outer edge of a layer (teyvat #5)

Already possible, now tested: `borderClasses((a, b) => b ? undefined : 'outer', {outer: null})` leaves the layer's outer
edge out (`b` is null there), so the extent box no longer shows in the sea. No new API.

## The four places of `placeMapLabels` for `layoutLabels` (traveller #5)

`mapLabelCandidates(x, y, width, height = 14)`, `MAP_LABEL_LAYOUT` (`{gap: 4, padding: 2}`) and `MAP_LABEL_HEIGHT` of `./labels`: the
box 7 px right of the point and 8 px above it (cost 0), 10 px below (1), then left of it (2, 3), as box centres, and the
layout settings that make `layoutLabels` keep the gaps `placeMapLabels` keeps. A page switches engines first and changes
placements later:

```ts
const labels = createMapLabels()
for (const l of polities.concat(worlds)) labels.point(l.x, l.y, l.width, MAP_LABEL_HEIGHT, l.text, {id: l.id, candidates: mapLabelCandidates})
const placed = labels.layout({...MAP_LABEL_LAYOUT, width, height, keepOut: [[width - 52, 0, width, 110]]})
// each label's box is [left, top, right, bottom]: the old `{x, y}` is `box[0]`, `box[1]`
```

`MapPointLabelOptions.candidates` takes any generator `(x, y, width, height) => candidates`. Tested against
`placeMapLabels` on 60, 300 and 900 random labels with a keep-out rectangle: the same labels in the same boxes (to 1e-6).
The labels must come in `placeMapLabels`' order, one category and equal priority (the layout keeps the order of equals).
Site code that goes (after the switch): the `placeMapLabels` call and its filter; the engine can then change on its own.

## Class order of a point cloud (traveller)

`fillCloudClasses(..., {keepOrder: true})`: one pass in the cloud's paint order, the fill style set whenever the class
changes from one dot to the next, so where classes interleave the source order decides which dot is on top (0.24's per-dot
`paint` look) at a style change per run. `batch: 'path'` makes one path per run. Default false: class after class (0.25.0).

## Behaviour changes

- None for existing calls. `rim`, `format`, `idPrefix`, `candidates`, `keepOrder`, the new functions and `drawGlyphs' fourth argument are all opt-in;
  `graticuleLabelRequests` without them gives the same requests as 0.25.0.
- `GraticuleLabelData.edges` may now hold 5 (rim), only under `rim`.
- `MapLabelData` gains an optional `curve`.

## Not done

- Fallbacks (shrink or shift) for curved names: the glyph boxes are fixed; a name that does not fit along the line is
  dropped. Not asked for by a site.
- Binary point-catalogue tiers on the stars (orions-arm #4): site work (`scripts/stars.ts` needs the local HYG file).
- `formatSourcePointer` short labels (teyvat, rune-world): the content line's.
- `format` for the older `graticuleLabels` of `./guides`: outside this line's files; `graticuleLabelRequests` is the
  one for layout.
- trajectory-canvas labels (solar) beyond the DOM box: its labels are few and nothing overlaps; the box is there if wanted.
