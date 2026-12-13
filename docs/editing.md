# 矢量编辑与保存

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

从要素副本创建编辑状态。用稳定 ID 保留选择，将一次完整手势作为一个可撤销操作。

**验收方法**　依次撤销、重做、导出、重新打开，核对属性、洞、顶点顺序和坐标单位。

## 相关入口

[`./editor`](guides/world.md#editor) · [`./editor/check`](guides/world.md#editor-check)

<details>
<summary>历史资料 · Vector editing</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

`/editor` edits points, lines and polygons on any d3-geo projection: a Mercator map, a globe, or any other map
whose projection has `invert`. The editor knows positions (body-fixed east-positive longitude, north-positive
latitude, degrees) and pixels; it holds no planet, no dataset and no renderer. `/react/editor` is a thin hook over
it, kept out of `/react`.

It also edits on a plane (`surface: 'plane'`: [x, y] in the host's units, straight edges, moves by translation,
shown through a PlaneView such as d3's geoIdentity), adds on click rather than on press (`addOn: 'click'`) and tells
hover changes (`subscribeHover`); `docs/editor-api.md` is the contract of those.

## Entries

| Entry | What | Size, minified (gzip), d3-geo and React external |
| --- | --- | --- |
| `/editor` | `createEditState`, `execute`, `undo`, `redo`, `applyCommand` | 7.4 kB (2.7) |
| `/editor` | `VectorEditor`, `attachVectorEditor` (pulls snapping and validation) | 17.6 kB (6.3) |
| `/react/editor` | `useVectorEditor(options) → {editor, state}` | 17.3 kB (6.3) |

The new code sits in modules of its own; a page importing only the terrain brush and project file from `/editor`
bundles the same 7,442 bytes as before.

## State model

`VectorEditState` is plain data:

- `features: readonly VectorFeature[]` — the shared `VectorFeature` of `/core` (`id`, GeoJSON `geometry`, style).
- `selection: {featureId, vertex?} | null`, `tool: 'select' | 'point' | 'line' | 'polygon'`, `draft: LonLat[]`
  (clicks of a line or polygon being drawn).
- `past`, `future`: history steps `{command, before}`; `historyLimit` (default 100) drops the oldest.

`execute(state, command)` returns a new state; `undo` restores the exact `features` array from before the step,
`redo` re-applies the command to it. Selection, tool and draft are not history. Nothing passed in is mutated:
a command copies only the feature, part and ring it changes; everything else is the same object.

A vertex is `VertexRef {part, ring, index}`: `part` of a Multi* geometry, `ring` of a polygon, `index` among the
distinct positions of the ring or line (a ring's closing repeat has no index; moving vertex 0 moves both).
Editable geometry types: Point, MultiPoint, LineString, MultiLineString, Polygon, MultiPolygon.

## Commands

| Command | Effect |
| --- | --- |
| `add-feature {feature}` | Adds; refuses a duplicate id, too few vertices, an unclosed ring or a position out of range. |
| `delete-feature {featureId}` | Removes. |
| `move-vertex {featureId, vertex, to}` | Moves one vertex. |
| `insert-vertex {featureId, vertex, at}` | Inserts at `vertex.index`; later vertices move up. |
| `delete-vertex {featureId, vertex}` | Refuses to leave a line under 2 or a ring under 3 distinct vertices. |
| `move-feature {featureId, from, to}` | Turns every vertex by the rotation of the sphere that takes `from` to `to`, so shape, size and area are kept anywhere, poles included. Refuses an antipodal move. |
| `set-properties {featureId, properties}` | Sets style/label fields; `undefined` removes one; `id`/`geometry` refused. |
| `split-line {featureId, vertex, newId}` | Splits a LineString at an interior vertex; the head keeps the id, the tail is `newId` with the same style. |
| `merge {first, second}` | Into `first`: lines sharing an end become one LineString (reversed as needed), other lines a MultiLineString; polygons a MultiPolygon (parts side by side, **no boolean union**); points a MultiPoint. Mixed kinds refused. |
| `batch {commands}` | One history step. |

After any command that touches a polygon, ring winding is set as d3-geo reads it (`fixWinding`).

## Validation

`validateGeometry(geometry)` / `validateFeature(feature)` return `ValidationIssue[]` with `code`:
`out-of-range` (not finite, or outside [-180, 180] × [-90, 90]), `too-few-points`, `unclosed-ring`,
`self-intersection` (with the two edges), `unsupported`. Edges are great-circle arcs, as d3-geo draws them, so an
edge across the antimeridian is checked where it really runs. Self-intersection compares every pair of edges of a
polygon (O(n²)); it suits hand-edited shapes, not whole datasets. Commands refuse range and vertex-count errors
outright; a self-intersecting polygon can exist mid-edit and is reported by `editor.issues()`.

`fixWinding(geometry)` follows d3's convention, the opposite of RFC 7946: an outer ring encloses less than a
hemisphere (by `geoArea`), a hole is wound the other way. It returns the same object when nothing changes.

## Interaction

- `pointerToLonLat(projection, pixel)` inverts a pixel and accepts the position only if it projects back (through
  the projection's clipping) to within half a pixel: the far side of a globe and anything off the canvas give null.
- `snapPointer(features, projection, pixel, options)` snaps, in this order: a vertex, an edge, the graticule, the
  free position. Distances are in screen pixels (`tolerancePx`, default 10). Edges are sampled about once a degree
  along the great-circle arc d3 draws, and the snapped position lies exactly on that arc. Graticule snapping
  (`graticuleDeg`) tries the crossing first, then a meridian or a parallel alone. `exclude` hides a feature, or one
  vertex and the edges of its ring (used while dragging it). Hidden vertices and edges are never targets.
- `pickFeature(features, projection, pixel, tolerancePx)`: vertex, then edge, then the inside of a polygon
  (`geoContains`), topmost first.
- Segments (`SegmentMode`): `great-circle` stores the clicks only; d3 draws the shorter arc, across the
  antimeridian when that is shorter. `map-straight` adds a vertex every 4 px along the straight pixel line on the
  current map (`straightOnMap`, `segmentPath`), which on a flat map means the long way round when the two clicks lie
  either side of the map's antimeridian, and on Mercator a rhumb line. It needs the projection at the time of
  drawing and refuses a segment that leaves the map.

`VectorEditor` holds a state and the drag in progress. `pointerDown/Move/Up(pixel, projection)`:

- `point`: a click adds a point (snapped).
- `line` / `polygon`: clicks add snapped draft vertices; a click on the last vertex ends a line, on the first
  closes a polygon; `finishDraft(projection)` (Enter or double click in `attachVectorEditor`) ends either;
  `cancelDraft()` drops it.
- `select`: press on a vertex and drag to move it (snapping to other features); press on an edge of the selected
  feature to insert a vertex there and drag it; press inside a polygon to drag the whole feature. A whole drag is
  one history step.

`subscribe`/`getState` fit `useSyncExternalStore`. `attachVectorEditor(element, editor, () => projection)` wires
DOM pointer events (and `pointercancel`, `pointerleave`).

With `addOn: 'click'` the draw tools add on release, and only when the pointer moved no more than `clickTolerancePx`;
`subscribeHover` tells each change of `editor.hover` (see `docs/editor-api.md`).

## Proof

- `tests/unit/editing.spec.mjs` (26 tests, one for the hook): every command on deep-frozen input with undo → the same array and redo →
  the same result, untouched features shared; rejections; history limit; rotation checked against the analytic
  quarter turn about the pole and against d3's `geoDistance` and `geoArea`; arc intersection against analytic
  cases (the great circle through (±60, 60) reaches 73.9° at longitude 0); winding against `geoArea`; snapping on
  Mercator and a globe (an arc's middle at atan(tan 50° / cos 40°)); the far side of a globe not picked.
- `tests/browser/editing.spec.mjs` (6 tests) drive `demo/editing.ts` with real mouse events: on Mercator and on a
  globe, draw a line and a polygon, drag a vertex, undo (exact), redo, undo everything; a point on the far side
  of a globe cannot be selected but can on Mercator; on a plan (`?surface=plane`) a polygon and a line in plan units
  with no vertex added along the edges, a point snapped onto a straight edge, a polygon dragged by translation and
  undone exactly; with `?addOn=click`, on the sphere and on the plane, a drag pans the view and adds nothing, clicks
  (one with 2 px of jitter) add vertices where they are let go, and the hover is told.
- `tests/unit/editing-plane.spec.mjs` (13 tests): every command on a plane with undo and redo, translation, no range
  but finite, winding as the sphere's for a small ring, straight self-intersection, snapping and picking through
  geoIdentity, the editor on a plane, click versus drag, cancel, hover notifications apart from `subscribe`.

## Known limits

- Polygons larger than a hemisphere are rewound as small ones; the editor does not draw them.
- `merge` of polygons does not dissolve shared edges (no boolean union).
- `split-line` takes LineStrings only. GeometryCollection is not editable.
- On a plane the view should be affine (`geoIdentity`): edges are snapped and picked as straight on the screen.
- No lengths or areas are computed here; when needed, take them from the geodesy functions with an explicit planet
  radius.
- `attachVectorEditor` handles one pointer; pinch and pan are the host's.

</details>
