# 迁移既有地图

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

先把旧中心数组转换成具名经纬字段。保留旧地图以同一视口、中心和控制点进行对照。

**验收方法**　按投影、矢量、文字、拾取的顺序逐层切换。数据库和年代换算继续留在宿主。

## 相关入口

[`.`](guides/map.md#core) · [`./adapters`](guides/interaction.md#adapters) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Foundation extraction and consumer migration</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

## Current delivery

| Module | Origin | Orbcraft implementation |
|---|---|---|
| Camera, projection, inverse, anchored zoom | Homo shared/map.ts + Evo mapProjection.ts | core/projection.ts; named camera fields |
| Sphere back/corner clipping | Evo projection stream approach + Homo orthographic | shared forward/inverse clipping |
| Polygon orientation | Evo projectionGeometry.ts | geometry/projectionGeometry.ts |
| Cached drag detail | Evo mapDisplayDetail.ts | geometry/mapDisplayDetail.ts |
| Terrain sample/detail fusion | Homo terrainDetail.ts | terrain/terrainDetail.ts |
| Connected ocean and sensitivity bands | Homo coastEstimate.ts | terrain/coastEstimate.ts |
| Raster coastline and binary codec | Homo rasterCoast.ts, coastBinary.ts | terrain modules |
| Coast simplification/regional clipping | Homo coast.ts, coastComposite.ts | geometry modules |
| Terrain camera synchronization | Evo coarse/full and worker ownership approach | generic terrain/render + render/terrainEngine |
| Vector drawing/picking | Homo + Evo canvas approach | render/vectors.ts |
| Input gestures | Both original canvases | React PlanetCanvas, including pointer pinch |

Eight source modules are extracted with a recorded source hash. Adapted and
new modules are distinguished above; they are not eight completed consumer migrations.

## Consumer bridge

Both applications currently use `center: [latitude, longitude]`.
Use `fromLegacyView` / `toLegacyView` from the adapters entry; preserve each
application's existing zoom bounds (Homo max 14, Evo max 6).

Homo maps entities, political geometry, coastline and terrain source data to
VectorLayer/ElevationGrid. Its API stays read-only; this library adds no authoring
path to Homo. Keep modern vs historical geometry and estimate labels in Homo.

Evo maps its scientific scene to VectorLayer/ElevationGrid. Do not move fossil
models, reconstruction choices or scientific interpolation policies into Orbcraft.
The Orbcraft canvas renders coordinates it receives, without performing plate rotations.

Homo's GeoTIFF adapter can use the shared HTTP range reader. Source selection,
streamed terrain detail, WebGL compositing and Earth-specific coastal models
remain in the application.

## Consumer entry points

| Application | Production entry |
| --- | --- |
| Homo | AtlasMap mounts the shared projected map view in all three projections. Orbcraft handles map gestures, frame setup, clustering, hit testing and tooltip placement. Historical geometry and the terrain and sensitivity compositors consume this frame. |
| Evo | ExplorerWorkspace → PaleoMap → ProjectedMap composes the shared view, canvas painter, terrain palette, point layers and popups with Evo's dated evidence. |
| Solar | The trajectory, catalogue, Gaia, orbital elements and mission heatmap views use the shared viewport. Solar supplies the inertial positions, reference frames and specialized shaders. Shared labels and hover placement use projected screen coordinates. |

Each application installs a copy of the upstream release tarball from its own
checkout. Its lockfile records package integrity. The data transport and frame
scheduling entries are available in [0.5.0](https://github.com/WorldOfOrbcraft/orbcraft/releases/tag/v0.5.0).
Each application controls its own deployment.

## Measurements for the 0.5.0 integration

Homo sampled 256 elevations per source through the DEM proxy, with identical
values to uncached reads. Reopening the Copernicus raster transferred 65,536
bytes after a cold read of 655,360 bytes. Reopening the ETOPO raster transferred
zero bytes after a cold read of 262,144 bytes.

Evo reused the same 100 Ma coastline when a separate layer was toggled. Its
serialized coastline input fell from 2,761,907 bytes to a 46-byte reference.
With both layers switching between 100, 105 and 110 Ma, every geometry object
changed. In 17 paired Chromium samples at a fixed 960 × 540 viewport, worker
round-trip P95 was 78.7 ms with the old worker and 81.3 ms with the new one.
Both comparisons produced byte-identical pixels. These timings exclude data
loading, touch or pointer events, and browser presentation.

Solar read 10,000 live MPCORB rows using a window of four shards. Two shards
were delivered and three remaining prefetched shards were discarded when the
row capacity was reached. The positions, appearance, masks and coefficients
matched the previous reader supplied with the same decoded metadata.

</details>
