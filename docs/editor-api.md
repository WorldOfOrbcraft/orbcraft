# 编辑器如何连接投影

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

先用当前相机把屏幕点反算为地理坐标。反算失败时结束预览，保留最后一个有效点。

**验收方法**　在球缘拖出可见范围再返回，检查是否产生跳到零经线的多余顶点。

## 相关入口

[`./editor`](guides/world.md#editor) · [`.`](guides/map.md#core) · [`./view/interact`](guides/interaction.md#view-interact)

<details>
<summary>历史资料 · Editor and projection APIs asked for by the sites</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Contract of what was added in 0.15.3 (`docs/integration-contract.md`, "Added in 0.15.3") for the atlas sites (Azeroth: plane maps, click versus drag, a
preview of the next segment, projection menus, fitting the world; Arda: loading two azimuthal maps on demand). Every
option left out behaves as 0.15.2 did. The rest of the editor is in `docs/editing.md`, the catalogue in
`docs/projections.md`, the sizes in `docs/entry-sizes.md`.

## Vector editing on a plane

```ts
import {geoIdentity} from 'd3-geo'
import {VectorEditor, attachVectorEditor} from '@dajiaohuang/orbcraft/editor'

// A plan in metres, 0.2 px a metre, y pointing up.
const view = geoIdentity().reflectY(true).scale(.2).translate([0, height]).clipExtent([[0, 0], [width, height]])
const editor = new VectorEditor({surface: 'plane', snap: {tolerancePx: 10, graticuleDeg: 250}})
attachVectorEditor(canvas, editor, () => view)
```

| | `surface: 'sphere'` (default) | `surface: 'plane'` |
| --- | --- | --- |
| Positions | `[longitude, latitude]`, degrees, east and north positive | `[x, y]` in units the host chooses |
| Range | [-180, 180] × [-90, 90], else `RangeError` / `out-of-range` | any finite number; only NaN and ±Infinity are refused |
| Edges | great-circle arcs, as d3-geo draws them | straight segments |
| `move-feature {from, to}` | the rotation of the sphere taking `from` to `to` | the translation `to − from` |
| Winding (`fixWinding`) | outer ring under a hemisphere (`geoArea`), holes the other way | outer ring clockwise with y up (negative shoelace sum), holes the other way: what the sphere gives a small ring |
| Self-intersection | `arcsMeet` | `segmentsMeet` |
| Inside a polygon (picking) | `geoContains` | even-odd rule over the rings |
| `graticuleDeg` of `SnapOptions` | spacing of the graticule in degrees | spacing of a square grid in the host's units |
| `segments` | `great-circle` or `map-straight` | not read: the clicks are the vertices |
| Pointer functions take | a d3 `GeoProjection` | a `PlaneView` |

Plane coordinates are not longitude and latitude and nothing here treats them as such: they are never wrapped,
clamped or checked against a degree range, and no length or area is derived from them. Their unit is whatever the
host says it is; a plan in metres, a schematic image in its pixels and a flat chart whose axes read as degrees are all
plain numbers on the plane. The editor holds no planet, radius or scale for them.

```ts
/** What the features lie on. */
type EditSurface = 'sphere' | 'plane'
/** [x, y] in the host's units to a pixel and back; d3's geoIdentity is one. It should be affine (scale,
 * translation, reflection) so that a straight edge is straight on the screen; a `stream` lets its clip extent hide
 * what lies outside. */
interface PlaneView {
  (point: [number, number]): [number, number] | null
  invert?(pixel: [number, number]): [number, number] | null
  stream?: GeoProjection['stream']
}
type EditorProjection = GeoProjection | PlaneView
```

The state, commands and validation are the same on both surfaces; the surface is one more field and one more
optional argument:

```ts
interface VectorEditState {/* as in 0.15.2 */; readonly surface?: EditSurface} // absent: the sphere
createEditState(features?, {tool?, historyLimit?, surface?})
applyCommand(features, command, surface = 'sphere')
execute(state, command) / undo(state) / redo(state)    // read state.surface
checkPosition(p, surface?)  fixWinding(geometry, surface?)
validateGeometry(geometry, surface?)  validateFeature(feature, surface?)  selfIntersection(rings, surface = 'sphere')
snapPointer(features, projection: EditorProjection, pixel, {...options, surface?})
pickFeature(features, projection: EditorProjection, pixel, tolerancePx = 10, surface = 'sphere')
pointerToLonLat(projection: EditorProjection, pixel, project?, surface = 'sphere')
pointerToPlane(view: PlaneView, pixel): [number, number] | null
segmentsMeet(a, b, c, d): boolean   ringsContain(rings, p): boolean   ringArea2(ring): number   lerp(a, b, t)
translationBetween(from, to): (p) => p
new VectorEditor({surface?})        // fixed for the editor's life; editor.surface reads it
```

`checkPosition`, `fixWinding`, `validateGeometry` and `validateFeature` are overloaded, so each is still a
one-argument function where it is passed to `forEach`, `map` or `flatMap` (an index passed as the second argument
is read as the sphere, as before). A state built by 0.15.2 code has no `surface` and stays on the sphere.

## Click to add, drag to pan

```ts
new VectorEditor({addOn: 'click', clickTolerancePx: 4})
```

- `addOn: 'press'` (default) adds a draw tool's vertex on pointer down, as 0.15.2 did.
- `addOn: 'click'`: a draw tool (point, line, polygon) adds on pointer up, at the pixel where the pointer is let go,
  and only if the pointer never moved more than `clickTolerancePx` (CSS pixels, default 4) from where it went down.
  Otherwise the gesture was a drag and the editor adds nothing, so a host that pans on drag can keep doing so while
  a draw tool is chosen. Closing a polygon on its first vertex or ending a line on its last works the same, on click.
- The select tool grabs on press under either setting (a vertex, an edge of the selected feature, the inside of a
  polygon); a press on nothing deselects.
- `pointerCancel()` drops a pending click, and takes back a drag in progress without a history step.
  `attachVectorEditor` calls it on `pointercancel`.

The other option asked for, `claims(pixel, projection)`, was not added: a predicate asked at press time cannot know
whether the press becomes a click or a drag, which is exactly what tells adding from panning, and it would repeat
the editor's own rules (the tool, the snap tolerance, closing on the first vertex) in the host. With `addOn: 'click'`
the editor decides at release, from the whole gesture. A host that wants to know before release whether a press of the
select tool grabs a feature can still call `pickFeature`, as Azeroth does.

## Hover notifications

```ts
const stop = editor.subscribeHover(hover => drawPreview(editor.state.draft, hover))
```

`subscribeHover(listener: (hover: SnapResult | null) => void): () => void` calls the listener each time the hover
(the snap under the pointer while a draw tool is chosen) changes: another kind, feature, vertex or position, or none.
Moves that land on the same snap are not told. The hover becomes null when the select tool is chosen and on
`pointerLeave()` (`attachVectorEditor` calls it on `pointerleave`). Listeners of `subscribe` hear only changes of the
state, exactly as before: a moving pointer never wakes them. `editor.hover` still holds the current hover.

`useVectorEditor` of `/react/editor` passes `addOn` and `clickTolerancePx` on to the editor like the other options;
`surface` is read when the editor is made.

## Projection names without projections

```ts
import {projectionNames, type ProjectionName} from '@dajiaohuang/orbcraft' // also from /projections
type ProjectionName = Pick<ProjectionDefinition, 'id' | 'name' | 'family' | 'properties'>
const projectionNames: readonly ProjectionName[] // 50: the core five, then the 45 of /projections, catalogue order
const mollweideName: ProjectionName // 0.15.4: one constant for each id, the table's own objects
```

Plain data: bundled alone (Bun or Vite, d3 within reach) it is the names and nothing else, 1.5 kB gzip, no d3
(`tests/unit/projection-apis.spec.mjs` holds it to the size of the data as JSON plus 120 bytes under Vite, 260 under
Bun, which names each constant, and to no `Math.`). A page that names a few projections imports their constants
(`equalEarthName`, `mollweideName`, …) and carries those alone (`docs/names-chunks.md`).
A unit test holds it equal to `projectionCatalog`. The sites' own lists (Azeroth's `projectionChoices`, Arda's) can
take `name.zh`, `name.en`, `family` and `properties` from it; where a site shortens a name for its toolbar
("Globe", "方位等积") it keeps its own label.

## fitZoom

```ts
fitZoom(kind: ProjectionId, viewport: Viewport, margin = 0): number
```

The zoom at which the whole world of a registered projection fits the viewport, `margin` CSS pixels clear of every
edge, with the camera at longitude 0, latitude 0. The centre of the viewport is then the projection of [0, 0]; a
world that does not lie evenly about it (the conics, Bonne) is fitted by its farther side, so it fits without
filling. The world is what `createProjection` draws: d3's outline of the sphere for the core five (Mercator's square
band) and `bounds()` for the rest. At zoom z a projection unit is 256 · 2^z / unitWidth pixels, so

    fitZoom = log2(min((width/2 − margin) / max(−x0, x1), (height/2 − margin) / max(−y0, y1)) · unitWidth / 256)

The result is not clamped; `normalizeCamera` clamps to the zoom limits. An unregistered id throws the
unknown-projection error; a custom projection without `bounds` throws, a margin that leaves no room is a
`RangeError`. The core five carry their extents as numbers (no projection is bundled by `fitZoom` alone, 0.7 kB
gzip). The test derives its expected values from closed forms: equirectangular 2π × π, Mercator 2π square,
the orthographic disc of radius 1 with unitWidth π, Equal Earth's half-width 2π / (√3 A1) and half-height at
l = π/3, Natural Earth's polynomials at the equator and the pole, Mollweide's 4√2 × 2√2, the azimuthal equal-area disc
of radius 2, transverse Mercator's square; and checks, for all 50, that d3's outline of the sphere drawn at that zoom
lies inside the margin and reaches it on the farther side.

## One projection at a time: `/projections/<id>`

```ts
// Each of the 45 ids of the catalogue, e.g.
const {register, definition} = await import('@dajiaohuang/orbcraft/projections/azimuthal-equal-area')
register() // as registerExtendedProjections(['azimuthal-equal-area'])
```

`package.json` has one pattern export, `"./projections/*"` → `./dist/projections/by-id/*.js` with types beside it,
which matches exactly the 45 ids of `extendedProjectionIds` (`tests/unit/package-layout.spec.mjs`). Each module
exports `definition` (the very object `/projections` holds, so registering a projection both ways is one
registration) and `register()`. The eight maps whose formula the view culling knows (`docs/cull-split.md`:
stereographic, the azimuthal equal-area and equidistant, gnomonic, sinusoidal, Mollweide, Eckert IV, Robinson)
export their frame too (`mollweideFrame`, ...), which the definition carries and `register()` registers.

The two options were a function of `/projections` that registers one projection and survives tree-shaking, or an
entry for each. An entry was chosen: with a function, a lazy `import('/projections')` still makes the whole
module a lazy chunk (Rollup shakes a dynamic import only when the names are destructured statically), and the
definitions would still take their d3-geo functions from the importer's d3-geo. An entry is a chunk of its own
for the bundler without any convention on the host's side.

d3-geo is published as one module, so a binding a lazy chunk takes from it is emitted in whichever chunk holds
d3-geo, the importer's. d3-geo's own azimuthal projections would therefore have stayed in the importer even from an
entry of their own. The four azimuthal maps of the catalogue (`azimuthal-equal-area`, `azimuthal-equidistant`,
`stereographic`, `gnomonic`) are written on d3-geo's public `geoProjection`, with d3-geo 3.1.2's raw functions,
scales and clip angles operation for operation; a unit test holds every point, every inverse and the outline to d3's,
to the bit. `geoProjection` is in the importer already wherever a core projection is drawn. The conics and transverse
Mercator still take their d3-geo functions from the importer's d3-geo; the projections of d3-geo-projection take
`geoProjection` and, for a few, other raw functions of d3-geo.

Measured with `bun tools/perf/lazy-projections.mjs` (Vite 8.3.6, minified, d3 bundled; a page with
`createProjection`, `invertPoint`, `panCamera`, `geoPath` and the graticule that loads the two azimuthal maps
later; gzip / brotli bytes):

| Loading the two azimuthal maps later | Importer (first screen) grows by | Lazy chunks |
| --- | ---: | ---: |
| `registerExtendedProjections`, 0.15.2 | 841 / 761 | 6,824 / 5,933 |
| `registerExtendedProjections`, now | 721 / 654 | 7,202 / 6,273 |
| `/projections/<id>` `register()` | 133 / 154 | 1,234 / 1,108 (188 + 175 + the shared 871 gzip) |

What the importer still gains with the entries is `registerProjection` itself, an export line for
`geoProjection` and `visiblePointProjector`, and the page's own two `import()` calls; a unit test bounds it by
200 B gzip and checks that d3's scales of the two (124.75, 79.4188) are not in it.

</details>
