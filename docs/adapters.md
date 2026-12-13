# 选择格式适配器

[当前指南 · 地理格式与瓦片](guides/formats.md) · [手册](README.md)

先从文件头和元数据确认格式、坐标系与缺测约定，再选用 data 下的单格式入口。远端影像先读取一个窗口。

**验收方法**　拿源文件中的已知要素对照 ID、位置与属性，检查空值是否被误转为零。

## 相关入口

[`./data`](guides/formats.md#data) · [`./data/geotiff`](guides/formats.md#data-geotiff) · [`./data/pmtiles`](guides/formats.md#data-pmtiles)

<details>
<summary>历史资料 · Data format adapters</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Four entries read common vector and terrain formats into GeoJSON and `ElevationGrid`. None of them has a runtime
dependency or ships data; each works in browsers, workers, Node and Bun. Coordinates are body-fixed, east-positive
longitude and north-positive latitude in degrees; heights are metres. Inputs are never mutated.

| Entry | Exports | Minified / gzip (bundled alone) |
| --- | --- | --- |
| `/data/mvt` | `decodeMvt`, `readMvt`, `mvtFeaturesInView`, `tilesInBounds`, `MvtFormatError` | 7.0 kB / 3.0 kB |
| `/data/topojson` | `topoFeature`, `topoMesh`, `TopoJsonError` | 3.8 kB / 1.6 kB |
| `/data/terrain-tiles` | `decodeTerrainPixel`, `decodeTerrainRgba`, `encodeTerrainRgba`, `mosaicTerrainTiles`, `terrainTilesFor` | 3.5 kB / 1.7 kB |
| `/data/points` | `readPointTable`, `parseDelimited`, `strictNumber`, `readGpx`, `readKml`, `parseXml`, `PointFormatError`, `XmlError` | 9.4 kB / 3.8 kB |

Sizes: `bun build --minify` of the built entry, `gzip -9`. For comparison, `pbf` with `@mapbox/vector-tile` is
15.0 kB / 4.2 kB and `topojson-client` (`feature`, `mesh`) 3.2 kB / 1.3 kB; the decoders were written by hand so the
package gains no dependency, and the tests check them against those libraries.

## `/data/mvt` — Mapbox Vector Tiles

`decodeMvt(bytes, z, x, y, {layers?})` returns `Record<layerName, {name, version, extent, features}>`.

- Geometry: Point and MultiPoint, LineString and MultiLineString, Polygon and MultiPolygon with holes. Rings are
  sorted into polygons by winding as specification 2.1 (4.3.4.4) defines it: a ring wound like the first ring with
  area starts a polygon, one wound the other way is a hole of the polygon before it; zero-area rings, lines of one
  point and rings of fewer than four points are dropped. Features of UNKNOWN type are skipped.
- Winding is kept from the tile: exteriors clockwise in longitude and latitude, as d3-geo draws them (the opposite of
  RFC 7946).
- Positions: `lon = (x·extent + px)/(extent·2^z)·360 − 180`, latitude the inverse Web Mercator of the row. Buffer
  points outside the tile keep their position, also past ±180° (no wrapping).
- Properties: string, float, double, int64, uint64, sint64 and bool values. 64-bit values and ids outside the safe
  integer range are returned as exact decimal strings.
- Errors (`MvtFormatError`): truncated varints or fields, unknown wire types, unknown geometry commands, LineTo before
  MoveTo, ClosePath outside a polygon, tag indices outside the tables, a layer without a name, gzip bytes.
- `readMvt(source, z, x, y)` reads a tile from any source whose `read(z, x, y, signal)` returns bytes, `{data}` (as
  `pmtilesSource` does) or null, and gunzips bodies that start with the gzip magic (needs `DecompressionStream`).
- `mvtFeaturesInView(source, bounds, z, {layers, maxTiles = 64, concurrency = 6, signal})` reads the tiles of a view
  (west > east crosses the antimeridian; latitudes are clamped to ±85.0511°) and returns `{tiles, missing, layers}`.
  A feature that spans tiles comes once from each tile, clipped by it; nothing is merged.

Not supported: MVT specification 1 tiles whose polygons mix windings, feature merging across tiles, styling.

## `/data/topojson` — TopoJSON

- `topoFeature(topology, object)`: a FeatureCollection for a GeometryCollection, a Feature otherwise; ids, properties
  and bboxes are kept; `type: null` members become features with null geometry. Quantized topologies
  (`transform`) have delta-encoded arcs and absolute quantized positions; extra position values (z) are kept.
- `topoMesh(topology, object?, filter?)`: each arc of the object once, kept where `filter(a, b)` holds (`a`, `b` the
  geometries on either side, `a === b` on an outer edge, as in topojson-client), joined greedily into lines where
  kept arcs meet. Without an object, every arc of the topology.
- Errors (`TopoJsonError`): not a topology, a missing object, an arc index that does not exist, an empty arc or
  arc list, an unknown geometry type, an invalid transform or position. Longitudes are kept as written.

Not supported: writing topologies, merging (`merge`), neighbours.

## `/data/terrain-tiles` — Terrarium and Terrain-RGB

- `terrarium`: h = R·256 + G + B/256 − 32768, steps of 1/256 m, −32768 … 32767.996 m.
- `terrain-rgb`: h = −10000 + (R·65536 + G·256 + B)·0.1, steps of 0.1 m, −10000 … 1 667 721.5 m.
- Alpha 0 is no value (NaN) both ways. `encodeTerrainRgba(values, encoding, {outOfRange})` rounds to the nearest
  step (`Math.round`) and throws on heights out of range unless `outOfRange: 'clamp'`.
- `mosaicTerrainTiles(tiles, {zoom, encoding, bounds, width, height, sampling})` resamples square tiles of one zoom
  onto an equal-angle grid whose nodes include the bounds. Each node is placed in the global pixel space of the zoom
  (Web Mercator); a pixel's value sits at its centre. `bilinear` (default) interpolates the decoded metres of the four
  surrounding centres, across tile edges, wrapping in longitude and holding the first and last rows at the edge of the
  Mercator square; `nearest` takes the pixel that contains the node. A node needing a missing tile or transparent
  pixel, or north or south of ±85.0511°, is NaN: no coverage is invented.
- `terrainTilesFor(bounds, zoom, size = 256)` lists the tiles a mosaic of the bounds reads, including the one-pixel
  margin of bilinear sampling.

Not supported: decoding image files (PNG/WebP) — pass RGBA pixels, for example from `createImageBitmap` and a canvas;
other encodings (Mapbox Terrain-DEM v1 uses the Terrain-RGB formula and is readable as `terrain-rgb`).

## `/data/points` — CSV/TSV, GPX, KML

- `readPointTable(text, {delimiter, longitude, latitude, id, numeric, invalid})`: RFC 4180 records (quotes, doubled
  quotes, line breaks in quoted fields, CRLF, BOM); tab detected from the header. Coordinate columns default to the
  first of `longitude, lon, lng, long` and `latitude, lat` (any case). Numbers must be decimal numbers written in
  full (`strictNumber`: no empty text, NaN, Infinity, hex or separators); longitudes must lie in −180…180 and
  latitudes in −90…90. Other columns stay strings unless named in `numeric`. `invalid: 'skip'` lists bad rows in
  `rejected` instead of throwing.
- `readGpx(text)`: GPX 1.0/1.1 waypoints (Point), routes (LineString) and tracks (LineString, or MultiLineString with
  several segments; segments of fewer than two points are dropped), with `kind`, name, cmt, desc, src, sym, type,
  time, link hrefs, `ele` as the third coordinate and point times in `times`. Extensions are not read.
- `readKml(text)`: KML 2.2 Placemarks with Point, LineString, LinearRing (as Polygon), Polygon with inner boundaries
  and MultiGeometry (as GeometryCollection); name, description, styleUrl, id, the enclosing folder names in
  `folders`, and ExtendedData (`Data`/`value` and `SchemaData`/`SimpleData`, as strings). Rings must be closed.
  Refused with an error: NetworkLink, GroundOverlay, PhotoOverlay, ScreenOverlay, Model, gx:Track, gx:MultiTrack.
  KMZ archives must be unzipped first; styles are not resolved.
- XML is read by `parseXml`, a small non-validating parser (elements, attributes, CDATA, the five named and numeric
  references; comments, processing instructions and DOCTYPE skipped; DTD entities are not expanded).

Polygon windings of GPX and KML are kept as written.

Writers for these formats (`writeDelimited`, `writePointTable`, `writeKml`, `writeGpx`, `writeGeoJSON`), which the
readers above read back, are described in [misc-apis.md](misc-apis.md#point-writers-datapoints).

## Not done

FlatGeobuf (optional in the brief) is not implemented.

## Tests

`tests/unit/data-mvt.spec.mjs`, `data-topojson.spec.mjs`, `data-terrain-tiles.spec.mjs`, `data-points.spec.mjs`:

- MVT: 600 tiles written with `pbf` from the specification (z 0–14, polar rows, both antimeridian columns, extents
  512/4096/8192, every value type) decode feature for feature as `@mapbox/vector-tile` does (over 5,000 features);
  analytic corner positions; winding; 64-bit ids; broken tiles; gzip; views across the antimeridian.
- TopoJSON: 200 grid topologies, quantized and not, give the same features as `topojson-client`, and the same mesh
  segments under no filter, `a !== b` and `a === b`; a hand-worked quantized example; errors.
- Terrain: anchor pixels from the documented formulas; 40,000 random pixels match the separate decoder of `/data/xyz`
  and round-trip through the encoder; bilinear mosaics reproduce a height linear in Mercator pixels across seams
  exactly; nearest mosaics across the antimeridian with a missing tile and the polar cut-off.
- Points: hand-written CSV, GPX and KML compared exactly; 300 random tables, 200 GPX and 200 KML documents written by
  writers in the tests round-trip; errors for each kind of bad input.

</details>
