# Foundation extraction and consumer migration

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

The library's generic elevation grid is not a replacement for Homo's existing
COG reader, streamed terrain detail, WebGL compositor or its Earth-specific
coastal models. Those paths need separate adapters before a production replacement.

## Consumer entry points

| Application | Production entry |
| --- | --- |
| Homo | AtlasMap mounts the shared projected map view in all three projections. Orbcraft handles map gestures, frame setup, clustering, hit testing and tooltip placement. Historical geometry and the terrain and sensitivity compositors consume this frame. |
| Evo | ExplorerWorkspace → PaleoMap → ProjectedMap composes the shared view, canvas painter, terrain palette, point layers and popups with Evo's dated evidence. |
| Solar | The trajectory, catalogue, Gaia, orbital elements and mission heatmap views use the shared viewport. Solar supplies the inertial positions, reference frames and specialized shaders. Shared labels and hover placement use projected screen coordinates. |

Each application installs an upstream tarball from its own checkout, with npm
lockfile integrity. Homo and Solar pin [0.4.0](https://github.com/dajiaohuang/orbcraft/releases/tag/v0.4.0)
(`64ba0a58edd268db40eba343a804f374b93227f754dd6cfe8f13d5f19cd233d6`).
Evo uses [0.4.1](https://github.com/dajiaohuang/orbcraft/releases/tag/v0.4.1)
(`e21f8cf082a156f32165209e9a4c6596d43723d29c20e04cd9b30665cd230e26`),
whose declarations accept the GeoJSON feature collections in scientific layers.
Each application controls its own deployment.
