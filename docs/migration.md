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

## Remaining integration

1. Reconcile each original writer's checkout and current exact map files.
2. Introduce a fixed Orbcraft package version; adapt layer types and app-owned controls.
3. Preserve behavior with existing focused globe, drag, raster, coastline and picking tests.
4. Switch only after relevant checks pass. Delete duplicated modules after all consumers move.

No source checkout was modified by this extraction. In particular, Evo's large
in-progress content and database changes were left untouched. Adapter functions
are available, but this does not establish that Homo/Evo currently consume Orbcraft.

## Future Solar bridge

Use planet radius and body-fixed geometry from Orbcraft. Translate `surfacePosition`
into Solar's Three.js axes and units explicitly. Solar owns inertial ephemerides,
body orientation over time, scene scale and orbit camera. Orthographic maps are
not a substitute for a lit perspective sphere.
