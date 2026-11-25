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

## Consumer integration branches

| Application | Local integration head | Production entry exercised on that branch |
| --- | --- | --- |
| Homo | `feat/orbcraft-homo` · `87209ebf` | AtlasMap uses shared projections, clipped points and terrain/coast modules. Its own worker and historical data still drive the map. |
| Evo | `feat/orbcraft-evo` · `4132c5db` | ExplorerWorkspace → PaleoMap → ProjectedMap and workers use shared projections, display detail, polygon winding and Int16 grid sampling. |
| Solar | `feat/orbcraft-planet-surfaces` · `f24d0fb6` | TrajectoryCanvas3D embeds PlanetObject in Solar's existing renderer. Solar owns orbit camera, visual scale and inertial positions. |

These branch builds resolve `file:../orbcraft` against the sibling library
checkout after its build. A clean standalone deployment needs package
provisioning. Trusted builds can use a versioned tarball with locked integrity.
The three application branches have separate merge and deployment lifecycles.
