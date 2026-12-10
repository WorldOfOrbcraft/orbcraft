# Smaller APIs asked for by the sites

Contracts of APIs that sites asked for one at a time and that do not fit a larger document. Coordinates are
body-fixed `[longitude, latitude]` in degrees, east and north positive; distances in metres. Sizes are gzip bytes
with dependencies external (`bun tools/perf/entry-sizes.mjs` and named-import probes built the same way).

## Point writers (`/data/points`)

The inverses of `readPointTable`, `readKml` and `readGpx`, plus GeoJSON text. A writer writes what the caller
passes and nothing else: it adds no notice, licence, attribution or source line. A site that wants one passes it
itself, as a document name or description (`writeKml`'s `name` and `description`, `writeGpx`'s `metadata`), as a
property, or as a row of its own. What a writer cannot write so that its reader gives it back is refused with an
error (`TypeError` for a wrong kind of value or geometry, `RangeError` for a value out of range), never dropped or
changed silently. Every writer takes a `FeatureCollection` or an array of features, and none changes its input.

```ts
writeDelimited(rows: readonly (readonly WrittenValue[])[], options?: DelimitedWriteOptions): string
writePointTable(features: FeatureCollection | readonly Feature[], options?: PointTableWriteOptions): string
writeKml(features: FeatureCollection | readonly Feature[], options?: {name?: string; description?: string}): string
writeGpx(features: FeatureCollection | readonly Feature[], options: GpxWriteOptions): string
writeGeoJSON(features: FeatureCollection | readonly Feature[], options?: {space?: string | number}): string

type WrittenValue = string | number | boolean | null | undefined
interface DelimitedWriteOptions {delimiter?: string; newline?: '\r\n' | '\n'; bom?: boolean; formulaGuard?: boolean}
interface PointTableWriteOptions extends DelimitedWriteOptions {longitude?: string; latitude?: string; id?: string; columns?: readonly string[]}
interface GpxWriteOptions {creator: string; metadata?: {name?: string; desc?: string; links?: readonly string[]; time?: string}; unwritable?: 'throw' | 'skip'}
```

Numbers are written as the shortest text that gives back the same double (`String(n)`, with `-0` kept as `-0`);
NaN and ±Infinity are refused, since no reader takes them. Longitudes must lie in −180…180 and latitudes in −90…90,
as the readers require.

**`writeDelimited`** writes RFC 4180 records, each ending with `newline` (default CRLF), the last one too. A field
is quoted when it holds the delimiter, a quote (doubled inside), a line break or a byte order mark, or when it is
the only field of its record and empty. `parseDelimited` with the same delimiter gives back the same strings.
`bom` starts the text with U+FEFF, which spreadsheet programs take as UTF-8 and the reader skips. `formulaGuard`
puts an apostrophe before text starting with `=`, `+`, `-` or `@` (numbers are not changed), as Evo's fossil
export does; the apostrophe is then part of the field when read back.

**`writePointTable`** writes a header row of `longitude`, `latitude` (names set by `longitude`, `latitude`), the id
column when `id` names one, and one column per property: `columns` in order, or every property name in the order
the features first give it. Only Point features without a height are taken. `readPointTable(text, {delimiter, id,
numeric})`, with the numeric columns named in `numeric`, gives back the same coordinates and numbers exactly and
the same strings. KML and CSV hold text, so types other than these do not come back as they went in: a missing
property and null read back as an empty string (null in a numeric column), booleans as `true`/`false` text, a
numeric id as its text. Objects and arrays are refused; headers must be distinct and have no space at either end.

**`writeKml`** writes KML 2.2: a Document (with the given `name` and `description`) and one Placemark per feature.
The properties `name`, `description` and `styleUrl` become those elements; `folders` (names, outermost first)
places the Placemark in nested Folders, opened and closed in feature order so that the order read back is the
order written; every other property becomes ExtendedData `Data`; `feature.id` becomes the Placemark's `id`.
Point, LineString and Polygon with holes are written as such, MultiPoint, MultiLineString, MultiPolygon and
GeometryCollection as MultiGeometry, a null geometry as a Placemark without one, and a third coordinate as the
altitude. `readKml` gives back the same features, with the differences KML makes: ExtendedData values and ids are
text; a Multi geometry reads back as a GeometryCollection of its parts; and the reader trims space at both ends of
text elements, so text with leading or trailing space comes back trimmed. Rings must be closed and have four
positions or more, lines two or more.

**`writeGpx`** writes GPX 1.1 (`creator` is required by the format). A Point becomes a waypoint, a LineString a
route when its `kind` is `route` and a one-segment track otherwise, a MultiLineString a track of one segment per
line; a `kind` that does not fit the geometry is refused. `name`, `cmt`, `desc`, `src`, `type` and `links` (hrefs)
become those elements, in the order of the GPX 1.1 schema; a waypoint also takes `sym` and `time`; a line's
`times` (one list per line, null where a point has none, as `readGpx` gives them) become its points' times; a
third coordinate becomes `ele`. GPX has no element for a feature id, for a Polygon or for other properties: by
default these are refused, and `unwritable: 'skip'` writes the feature without the property or id instead.
`readGpx` gives back the same features and properties, with `kind` set, and text trimmed at both ends.

**`writeGeoJSON`** is `JSON.stringify` of `{type: 'FeatureCollection', features}` that refuses non-finite numbers
rather than writing them as null.

XML text is escaped (`&`, `<`, `>`; in attributes also `"`, tab and line breaks), a carriage return is written as
`&#13;` so that a parser normalising line ends keeps it, and characters XML 1.0 does not allow (C0 controls other
than tab, line feed and carriage return; U+FFFE, U+FFFF) are refused.

What Homo and Evo write today and the call that replaces it:

| Site code | Replacement |
| --- | --- |
| Homo `shared/placeFiles.ts` `placesToCsv` (`csvField`) | `writeDelimited([columns, ...rows])`, or `writePointTable` with the places as Point features |
| Homo `placesToKml` (`xml`, `Data` list) | `writeKml(features, {name: title, description: exportNotice})`, the table fields as properties |
| Homo `placesToGpx` | `writeGpx(features, {creator: 'homo', metadata: {name: title, desc: exportNotice}})` with `name`, `cmt`, `desc`, `src`, `links`, `type` |
| Evo `services/fossilCsv.ts` `csvCell`, `components/extinctions/ledgerView.ts` `csvCell` | `writeDelimited([headers, ...rows], {formulaGuard: true})` (fossils) and `writeDelimited([header, ...rows], {newline: '\n'})` (ledger) |

Evo's fossil table has two coordinate pairs and rows without coordinates, so it is a table rather than a point
table: `writeDelimited` fits it, `writePointTable` does not. Homo's KML today writes the dating into
`description` as well as ExtendedData; the writer writes whichever the site passes.

Proof (`tests/unit/data-points-write.spec.mjs`): 500 random tables through `writeDelimited` and `parseDelimited`
(comma, tab and semicolon, both line ends, BOM; fields of quotes, delimiters, CR, LF, `]]>`, a BOM, emoji); 300
random point tables through `readPointTable`, compared field by field with `Object.is` (ids, ±0, ±1e-300, ±1e300,
0.30000000000000004, ±180, ±90, null); 300 random KML documents with every geometry type, nested GeometryCollections,
heights, holes, folders, ids and ExtendedData names that need escaping, equal after `readKml` to the input with
Multi types as GeometryCollections; 300 random GPX files of waypoints, routes, one- and many-segment tracks with
heights, times and links, equal after `readGpx`; exact expected text for a Homo-shaped KML and GPX; and the
refusals.

Sizes: `writePointTable` 1,183 B, `writeKml` 1,599 B, `writeGpx` 1,720 B, `writeDelimited` 561 B, `writeGeoJSON`
229 B. A page that imports only the readers loads the same bytes as before (`readPointTable` 1,353 B,
`readPointTable, readGpx, readKml` 3,768 B); the whole entry (`export *`) grows from 3,809 to 6,635 B.

## Paths of any feature (`/overlays`)

`warmRegionPaths` prepares the paths of a region partition; these do the same for any GeoJSON object: Point,
LineString, Polygon and their Multi types, GeometryCollection, Feature and FeatureCollection.

```ts
featurePaths(projection: GeoProjection, options?: {pointRadius?: number}): (object: GeoPermissibleObjects) => Path2D
warmFeaturePaths(projection: GeoProjection, objects: Iterable<GeoPermissibleObjects>,
  options?: {pointRadius?: number; budgetMs?: number; signal?: AbortSignal}): Promise<boolean>
```

`featurePaths(projection)` returns a function that gives the Path2D of an object under the projection as it is
when `featurePaths` is called. d3 builds it by writing into the Path2D the calls it would write into a canvas
context (`moveTo`, `lineTo`, `arc` for points of radius `pointRadius`, default 4.5 as in d3, `closePath`), so
`ctx.fill(path)` and `ctx.stroke(path)` draw exactly the pixels of `ctx.beginPath(); geoPath(projection, ctx)
.pointRadius(r)(object); ctx.fill(); ctx.stroke()` under the same transform and styles. What the projection clips
away entirely gives an empty path. Fill a path with the rule the site draws with (d3's own drawing fills with the
context's default, `nonzero`).

Paths are kept per object, by identity and weakly, one projection at a time: the same object under a projection
that draws the same (its settings and where it puts some fixed points, as `projectionKey` tells it; another
projection object with the same settings counts as the same) gives back the same Path2D. A projection moved,
turned, zoomed or clipped otherwise, or another `pointRadius`, makes new ones. Call `featurePaths` again after
the projection changes, each frame for instance: the function it returned gives the paths of the projection as it
was. An object must not be changed after its path is made, for the path is found by the object, not by its
coordinates. An object drawn under two projections in turn (a main map and an inset) is built again each time.

`warmFeaturePaths` builds the same paths in time slices of `budgetMs` (default 8) and resolves to true when all
of them are ready for the projection as it is at the end, false when the projection changed meanwhile; aborting
`signal` rejects with its reason. A frame that follows calls `featurePaths(projection)` and only fills and strokes.

`mapPath` (`/view`) is now typed `MapPath`, d3's `GeoPath` whose `digits` also takes `null`, as d3-geo 3.1 does
(SVG text at full precision); the getter keeps d3's type, a number, and returns null after `digits(null)`.

Proof (`tests/browser/feature-paths.spec.mjs`, Chromium): 400 drawings (5 projections: orthographic, clipped
Mercator, rotated Equal Earth, conformal conic, a plane frame; 2 canvas transforms, pixel ratio 2 and turned with
fractional offsets; 10 objects of every type, lines across the antimeridian, a polygon round a pole, holes; fill,
stroke, and both at point radius 4.5 and 7), each compared pixel for pixel with the same drawing through d3 into
the canvas, all 400 identical (392 leave ink); paths kept after warming and found by another projection object,
new after a turn and for another radius, warming stopped by a change (false) and by an abort (rejected), and an
empty path for a polygon on the far side of a globe.

Sizes: `featurePaths, warmFeaturePaths` 858 B; `/overlays` (`export *`) 34,844 to 35,077 B; `drawRegions`,
`warmRegionPaths`, `createViewRaster` and `mapPath` imported by name unchanged.

Warhammer (`src/AtlasMap.tsx`, `prepareDetail`) makes these paths itself as SVG text
(`mapPath({projection}).digits(null as unknown as number)` then `new Path2D(text)`), one feature a slice; it can
call `warmFeaturePaths(projection, shownGeometries)` instead and `featurePaths(projection)` in the frame. Its SVG
text draws a point as two SVG arcs rather than d3's canvas `arc`, so its points are not guaranteed the pixels of
drawing through d3; the Path2D written by d3 is.

## A bitmap prepared without a canvas (`createViewRaster().prepare`, `/overlays`)

```ts
interface ViewRaster {
  draw(ctx, projection, paint, state?): 'painted' | 'reused'
  prepare(projection: GeoProjection, paint: (target: Painter) => void, view: ViewRasterPrepare): 'painted' | 'reused'
  clear(): void
}
interface ViewRasterPrepare {
  width: number; height: number                                       // the canvas `draw` will be given, in pixels
  transform?: {a: number; b: number; c: number; d: number; e: number; f: number}  // its transform; default the identity
  key?: unknown                                                       // as ViewRasterState.key
}
```

`prepare` paints the bitmap that `draw` would paint for a context of `width` × `height` pixels with that transform
(the canvas's `width` and `height` attributes and `ctx.getTransform()`), and keeps it, without a canvas and without
putting it anywhere. `paint` is called as `draw` calls it, on the bitmap's context with the transform moved by the
margin. The view is taken to be at rest, as `draw` without `moving`. It returns 'reused' when the bitmap kept is
already that one and 'painted' otherwise. A later `draw` with a context of that size and transform, the same
projection (or another that draws the same) and the same key then puts the bitmap on the canvas without painting
and returns 'reused'; the pixels are those of a `draw` that painted (checked in Chromium, below). Another size,
transform, key or projection paints again, as with `draw`.

The transform is compared number for number, so pass the numbers the context will be given by `setTransform`
(for a plain pixel-ratio scale, `[dpr, 0, 0, dpr, 0, 0]`), or the matrix `ctx.getTransform()` returns.

Use it to paint a settled map in idle time or ahead of a frame, while the canvas shows something else:

```ts
const raster = createViewRaster()
// When the view settles: paint ahead, off the frame that shows it.
requestIdleCallback(() => raster.prepare(projection, paint, {key, width: canvas.width, height: canvas.height, transform: new DOMMatrix([dpr, 0, 0, dpr, 0, 0])}))
// In the frame: shown without painting when prepared for this view.
ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
raster.draw(ctx, projection, paint, {key})
```

Stellaris (`src/GalaxyCanvas.tsx`) gets this today by calling `draw` with a stand-in context (`bitmapOnly`: a
canvas size, a `getTransform` and no-op `save`, `restore`, `resetTransform`, `setTransform`, `drawImage`,
`beginPath`, `rect`, `clip`); it can call `raster.prepare(projection, paint, {key: paintKey, width: canvas.width,
height: canvas.height, transform: new DOMMatrix([scale, 0, 0, scale, 0, 0])})` and delete `bitmapOnly`.

Proof (`tests/browser/feature-paths.spec.mjs`): under two transforms (pixel ratio 2, and turned with fractional
offsets) a prepared bitmap shown by `draw` is identical pixel for pixel to a `draw` that painted (over 10,000 inked
pixels each); a second `prepare` and the `draw` reuse it without calling `paint`; another key or size paints again;
without `transform` the identity is used. The existing browser tests of `createViewRaster` (`regions.spec.mjs`)
pass unchanged.

Size: `createViewRaster` 2,152 to 2,214 B (+62 B; `prepare` is a method of the object it returns).

## Graticule labels thinned by spacing (`graticuleLabels`, `/guides`)

```ts
graticuleLabels(lines: readonly GraticuleLine[], options?: GraticuleLabelOptions): GraticuleLabel[]
interface GraticuleLabelOptions {
  meridianLatitude?: number; parallelLongitude?: number                      // as before
  minSpacingPx?: number                                                      // new
  projection?: (point: [number, number]) => [number, number] | null          // new: a d3 projection or any such function
}
```

Without `minSpacingPx` the labels are those of 0.15.3, one per line. With it (and a `projection`, else a
`RangeError`; a negative spacing is refused too), labels whose anchors would crowd on the map are left out, by a
rule that depends only on the lines, the options and where the projection puts each anchor:

1. Labels are taken roundest value first. A label's rank is the first of 90, 60, 45, 30, 20, 15, 10, 5, 2, 1, 0.5,
   0.25, 0.2, 0.1, 0.05, 0.02, 0.01 degrees that its value is a multiple of (0 and 180 rank with 90; a value that
   is a multiple of none ranks last). Labels of the same rank are taken in the order of `lines` (`graticule` gives
   meridians west to east, then parallels south to north), so between a meridian and a parallel of the same rank
   the meridian wins.
2. A label is kept when its projected anchor lies at least `minSpacingPx` pixels (Euclidean distance between
   anchors, not between text boxes) from the anchor of every label kept before it. Meridian and parallel labels
   are judged together.
3. A label the projection puts nowhere (null, or a coordinate that is not finite) is kept and takes no room; a page
   drops the labels its projection hides, as before.
4. The labels kept are returned in the order of `lines`.

Proof (`tests/unit/guides-labels.spec.mjs`): a hand-worked plane case (one pixel per degree) where the equator's
label sits on the −30° meridian's anchor and that meridian's label is left out; the boundary (10 px kept at
`minSpacingPx: 10`, left out at 10.001); an orthographic globe of radius 100 px where x = 100 sin λ gives the
expected kept set at 15° steps and every pair kept is at least 20 px apart; hidden anchors; refusals; the lines
are not changed.

Size: `graticuleLabels` 289 to 589 B (+300 B); `/guides` (`export *`) 2,912 to 3,152 B.

Stellaris (`src/GalaxyCanvas.tsx`) thins its own labels on a phone, keeping parallels and the meridians at
multiples of 60° (`mark.value % 60 === 0`); it can instead call `graticuleLabels(lines, {meridianLatitude: 0,
parallelLongitude: 0, minSpacingPx, projection})` with the projection of the frame and draw what it returns. The set
differs from its rule: spacing is judged on the map, and ±90° (a multiple of 90) outranks ±60°.
