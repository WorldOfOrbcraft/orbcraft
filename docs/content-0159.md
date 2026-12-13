# 非分区记录如何建模

[当前指南 · 内容、出处与检索](guides/content.md) · [手册](README.md)

把允许重叠的活动范围和互斥的行政分区分层存储。孤立点和路线分别保留原有几何类型。

**验收方法**　用同一地点、同一时间的两条记录测试检索，确认没有一条被覆盖。

## 相关入口

[`./content`](guides/content.md#content) · [`./content/model`](guides/content.md#content-model)

<details>
<summary>历史资料 · Records that are not a partition in 0.15.9</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

The last part of backlog #9 (asked by Stellaris): a compact binary form for records that are not a partition, which a
Worker hands to the main thread without a copy. Released in 0.15.9.

## What there was

`encodeRegionTopology` / `encodeRegionLayers` (0.14) store a partition: every boundary that two regions share is one arc,
written once. Features that overlap, leave gaps, or are lines and points have no shared boundaries to store; before
this, a site sent them as a structured clone or packed them itself.

Stellaris does the second (`src/detailTransfer.ts` there, read only): its detail Worker replays the refined galaxy
(`RefinedGalaxy`: three partition layers, the special regions, which overlap the districts and reuse a district's
geometry object, and the lanes, `LineString` features with `{from, to}`; 2.5 MB as JSON) and `packDetail` replaces every
array of `[x, y]` pairs by a placeholder and copies the pairs into one transferred `Float64Array`, because a structured
clone spent about 20 ms of a phone's main thread rebuilding every pair. The skeleton of the value is still cloned.

## What there is now

`src/content/encodeRecords.ts`, exported from `/content`:

- `encodeRecords(records, {digits?})` → `Uint8Array`, `decodeRecords(bytes | ArrayBuffer)` → records. A record is any
  JSON object with a `geometry`: a GeoJSON `Point`, `MultiPoint`, `LineString`, `MultiLineString`, `Polygon`,
  `MultiPolygon` or `null` (a Feature, a `Region`, a lane, a site's own row).
- `encodeRecordLayers(layer | layers, {digits?})`, `decodeRecordLayers(bytes)` → `RegionLayer[]` for region layers
  whose regions overlap or leave gaps (Stellaris's specials). Every layer field is kept, in its order.
- `RECORD_ENCODING_FORMAT = 'orbcraft.records/v1'`; types `GeometryRecord`, `RecordGeometry`, `RecordEncodeOptions`.

Layout: `ORBR`, version 1, flags (bit 0: 64-bit numbers), the JSON header (format, digits, the records with the index of
their geometry in place of it, and for layers the layer fields with their number of regions), then every distinct
geometry object once: type and dimension in one varint, the counts, the coordinates as zigzag varint steps from the
position before (across geometries, so a lane that starts where the last one ended costs little). Elevations, when
positions have three numbers, are steps from the elevation before.

- **Transfer.** The bytes own their whole `ArrayBuffer` (`byteOffset` 0, `buffer.byteLength === length`):
  `postMessage(bytes, [bytes.buffer])` moves it, and `decodeRecords` takes the `ArrayBuffer` or any view of it, at any
  offset (64-bit numbers are read through a `DataView`).
- **Drawing.** Decoded geometry is plain GeoJSON, so the records go to `featurePaths`, `drawRegions`,
  `createRegionPainter` and d3-geo as they are; the test measures bounds, lengths and areas with d3-geo against the input.
- **Precision.** Without `digits`, the fewest decimal places that reproduce every coordinate are found; when there are
  none (random fractions), coordinates are written as 64-bit numbers. Either way every coordinate comes back bit for bit
  (`Object.is`, `-0` and `NaN` included). With `digits`, every coordinate is within 0.5·10^−digits of its input
  (tested for 0, 2, 4, 6 and 9 places) and no point is left out, so every geometry keeps its number of positions — unlike
  the region form, which drops points that round onto the one before.
- **Sharing.** A geometry object held by several records (Stellaris's specials reuse districts' geometry) is written once
  and decoded as one object: copy what you change. Position arrays are not shared: a lane's end that is the system's own
  `[x, y]` array decodes as an equal, separate array. Sharing holds within one call, not between a records file and a
  region file.
- **Refused**, with a `RangeError`: `GeometryCollection`, geometry keys other than `type` and `coordinates` (`bbox`),
  positions of other than two or three numbers or of mixed length within a geometry, a record without `geometry`,
  coordinates too large for the places asked. Records are written with `JSON.stringify`. Inputs are not changed (the
  tests encode deep-frozen records).

Measured (Bun 1.4.4, desktop, `tests/unit/record-encoding-0159.spec.mjs` data and a 1,500-lane bench of 60 random
points each, 3.9 MB as JSON):

| | bytes | encode | decode |
| --- | ---: | ---: | ---: |
| test galaxy, JSON | 124,308 | | |
| test galaxy, exact (64-bit numbers) | 54,950 | | |
| test galaxy, 6 places | 28,477 | | |
| bench, `structuredClone` | | | 17.3 ms |
| bench, exact | 1,581,159 | 10.1 ms | 1.7 ms |
| bench, 6 places | 720,615 | 5.6 ms | 3.1 ms |

The decode is what the main thread pays; the encode runs in the Worker.

## Existing formats unchanged

`encodeRecords` shares `Writer`, `Reader`, `exactDigits` and `LIMIT` of `src/content/encode.ts`, which now carry
`export` there and nothing else changed; `/content` lists the names of `encode.ts` it exports, so the four stay internal
(the shaking test checks they are not exports of the built entry). `tests/fixtures/region-encoding-inputs.mjs` writes
twelve region files (versions 1 and 2, default and fixed places, detail ranks, 64-bit numbers) and
`region-encoding-bytes-0159.spec.mjs` checks each one's length and SHA-256 against the values hashed at 9fd4fb6, before
this change.

A first version moved the writer and reader to a module of their own; Bun then inlined `2 ** 50` across modules and
split a `var` statement, +4 B minified / +5 B gzip for `encodeRegionTopology, decodeRegionTopology`. Keeping them in
`encode.ts` leaves every region probe byte-identical.

## Size

`/content` with everything (`export *`): 147.4 / 54.9 → 152.1 / 56.5 kB (+1,586 B gzip, the new code). Imports that do not
name the new functions are byte-identical to 9fd4fb6 (`docs/entry-sizes.md`), and
`tests/unit/shaking-0159-records.spec.mjs` checks that `orbcraft.records/v1` is absent from the region and pack bundles,
that `orbcraft.regions/v1` is absent from the records bundle, and that `decodeRecords` alone stays under 3,000 B minified.

## For sites

- **Stellaris** can delete `src/detailTransfer.ts` (92 lines) and the `isPackedDetail` branch of `src/mapAssets.ts`: the
  Worker sends the partition layers with `encodeRegionLayers` (shared edges once, records and shapes once in version 2),
  the specials with `encodeRecordLayers` and the lanes with `encodeRecords`, each as a transferred buffer, and the small
  rest (`stats`) as it is. Two things to check there: specials then no longer share the decoded districts' geometry
  objects (they did through `packDetail`'s memo), and lane ends no longer share the systems' point arrays. Neither is
  needed for drawing; a site that compares by identity must compare by id. Not changed here: the site is read only.
- Other sites can use it for routes, sites and overlapping zones they send across a Worker; their Workers were not
  surveyed for this line.

</details>
