# 如何评估外部渲染方案

[当前指南 · Three 场景与外部引擎](guides/scene.md) · [手册](README.md)

列出必须支持的相机、矢量、地形与资源生命周期。先读适配器，再核对目标宿主的运行结果。

**验收方法**　保留设备、引擎版本、交互用例和失败记录。研究候选不能据此标成已集成。

## 相关入口

[`./integrations`](guides/scene.md#integrations) · [`./integrations/engines`](guides/scene.md#integrations-engines) · [`./three`](guides/scene.md#three)

<details>
<summary>历史资料 · Planetary rendering research coverage</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

This ledger compares Orbcraft source with the 23 public project READMEs and OrbisEarth catalogue captured on 2026-11-25. **Integrated** means Orbcraft calls the dependency. **Reference** means the project informed the comparison, while Orbcraft implements only the capabilities named in the ledger.

## OrbisEarth

The public catalogue lists 388 layers across ten chapters. These are catalogue titles. The capture does not show that each layer was selected and rendered in a browser. [OrbisEarth](https://www.orbisearth.com/) · [Public catalogue](https://www.orbisearth.com/data/catalog.json?v=aaf91378fe)

| Chapter | Layers | Examples of catalogue titles |
| --- | ---: | --- |
| Earth | 20 | Physical map, Satellite view, Day and night, Elevation, Ocean depth, Rivers, Tectonic plates |
| Climate | 26 | Climate zones, Average temperature, Temperature through the year, Rain through the year |
| Life | 34 | Biomes, Ecoregions, Land cover |
| People | 38 | Population, Where people live, Cities, Earth at night |
| Health | 30 | Infant mortality, Hospital beds |
| Society | 27 | Primary school enrolment, Youth literacy |
| Economy | 90 | Economy size, Income per person, Trade |
| Energy | 65 | Power plants, Solar farms, Wind farms |
| Change | 47 | CO₂ emissions, Historic CO₂, Warming |
| Hazards | 11 | Earthquakes, Tornado paths, Volcanoes, Wildfires |

The public client signals are consistent with Three.js/WebGL, instancing, terrain and a render loop that adapts pixel density and refines after movement. The capture does not establish a particular terrain mesh scheme, exact streaming architecture, shader design or per-layer renderer. Catalogue kinds describe data presentation, including terrain, features, classes, continuous rasters, flows, choropleths and arcs.

Orbcraft has an independently implemented [Canvas projection and worker pipeline](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/react/PlanetCanvas.tsx), [Three globe](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/three/PlanetObject.ts), [quality controls](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/core/quality.ts), and [imagery, scalar, categorical and timed surface primitives](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/core/scene.ts). The terrain renderer supports elevation, bathymetry, hillshade and sea level. The [thematic adapters](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/adapters/thematic.ts) bin caller-supplied regional values, sample surface great-circle routes, and trace static flows from an east/north velocity field. They emit selectable vector layers for both built-in backends. The [thematic demo](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/demo/thematic.tsx) uses fictional regional values, routes and wind data. Earth data products, the OrbisEarth catalogue and dedicated animated flow rendering are outside this coverage.

## Public projects

| Project | Public approach | Orbcraft coverage |
| --- | --- | --- |
| [CesiumJS](https://github.com/CesiumGS/cesium) | Web globe with terrain, imagery and streamed 3D data | Integrated optional globe, configurable ellipsoid and asset base, camera and GeoJSON vectors. The bridge uses the bare globe. |
| [iTowns](https://github.com/iTowns/itowns) | Three-based geographic globe and planar views | Integrated Earth globe and Mercator planar views with camera and vector conversion. The bridge mounts with no imagery provider. |
| [OpenGlobus](https://github.com/openglobus/openglobus) | WebGL globe with vector and terrain layers | Integrated optional globe with camera and vector entities. The bridge uses empty terrain and currently rejects MultiPoint and GeometryCollection. |
| [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) | WebGL style and tile pipeline with globe projection | Integrated globe, shared worker URL, camera and GeoJSON source. The bridge has a basic style. |
| [globe.gl](https://github.com/vasturiano/globe.gl) | Data-driven globe widget built on Three | Reference. The package provides a broader widget and layer catalogue than Orbcraft's Three wrapper. |
| [three-globe](https://github.com/vasturiano/three-globe) | Reusable Three globe with data-driven layers | Integrated points, paths, polygons and camera in an optional view. |
| [3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) | View-dependent 3D Tiles streaming and cache | Integrated as a Three host module with a screen-error target and cache budget. The host demo exercises a local glTF tileset. |
| [three-geospatial](https://github.com/takram-design-engineering/three-geospatial) | Three scene packages for geospatial rendering, atmosphere and clouds | Reference. Orbcraft composes its own planet and atmosphere objects. |
| [loaders.gl](https://github.com/visgl/loaders.gl) | Modular loaders for large geospatial datasets | Reference. Orbcraft uses dedicated TIFF and archive readers plus its 3D Tiles module. |
| [deck.gl](https://github.com/visgl/deck.gl) | GPU data-layer composition | Reference. Orbcraft has vector and surface contracts and Three point instancing. |
| [Martini](https://github.com/mapbox/martini) | Error-bounded RTIN terrain triangulation | Integrated in the adaptive mesh helper. The built-in Three runtime also has a separate cube-quadtree LOD path. |
| [Procedural Planets](https://github.com/ZyFou/ProceduralPlanets) | Procedural terrain, atmosphere, gas bodies and baking for Three | Integrated optional terrain view and separate gas preset, renderer and bake API. The procedural view leaves vectors to its host scene. |
| [Azgaar Fantasy Map Generator](https://github.com/Azgaar/Fantasy-Map-Generator) | Generated worlds with extensive interactive editing | Reference. Orbcraft edits terrain and vector data, saves projects, and includes original fantasy studies. Generating governments, settlements and cultures is outside scope. |
| [PMTiles](https://github.com/protomaps/PMTiles) | Range-readable, single-file tile archive | Integrated header and tile byte adapter. Applications choose how to decode or render tile content. |
| [geotiff.js](https://github.com/geotiffjs/geotiff.js) | TIFF parsing and range windows | Integrated local TIFF decoding and COG node sampling with missing-data propagation. Source CRS and supplied bounds must agree. |
| [Red Blob planet generation](https://github.com/redblobgames/1843-planet-generation) | Procedural world generation on a sphere | Reference. Orbcraft generates a seeded continuous spherical field and authored rasterized landforms. |
| [Mindwerks plate-tectonics](https://github.com/Mindwerks/plate-tectonics) | Plate-driven terrain simulation | Reference. Orbcraft uses authored rigid motion and boundary diagnostics. |
| [GPlates](https://github.com/GPlates/GPlates) | Plate reconstruction with geological data and rotations | Reference. Orbcraft previews Euler rotations over authored time and geometry. Geological rotation-file import and scientific calibration are outside scope. |
| [Tectonics.js](https://github.com/davidson16807/tectonics.js) | Interactive terrain and tectonic simulation in the browser | Reference. Orbcraft has a cancellable Worker for kinematic drift and grid diffusion. |
| [CosmoScout VR](https://github.com/cosmoscout/cosmoscout-vr) | Multi-body visualization of planetary and simulation datasets | Reference. Orbcraft composes planets, atmospheres and 3D Tiles in a shared renderer. |
| [Web WorldWind](https://github.com/NASAWorldWind/WebWorldWind) | Browser globe SDK with layer and terrain integration | Reference. Orbcraft provides its own globe and adapters for selected engines. |
| [Celestia](https://github.com/CelestiaProject/Celestia) | Real-time exploration of celestial objects and space | Reference. Orbcraft embeds planet objects with body-fixed cameras. Orbital ephemerides and a browsable star catalogue are outside scope. |
| [GeoGenesis](https://github.com/nico2525nn/geogenesis) | Rust/Wasm terrain genesis and landscape evolution | Reference. Orbcraft's seeded relief, kinematic drift and diffusion are illustrative. Physics-based landscape evolution is outside scope. |

Implementation entry points are [engine adapters](https://github.com/WorldOfOrbcraft/orbcraft/tree/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/integrations/), [data readers](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/data/index.ts), [terrain and LOD](https://github.com/WorldOfOrbcraft/orbcraft/tree/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/terrain/), [project editor](https://github.com/WorldOfOrbcraft/orbcraft/tree/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/editor/), and [simulation](https://github.com/WorldOfOrbcraft/orbcraft/tree/eb55853ecfbfb62182e83d5ff930cb84632f3307/src/simulation/).

</details>
