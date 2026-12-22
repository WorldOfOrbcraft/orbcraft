# Orbcraft 全库手册

[安装与第一个投影](../README.md) · [集成契约与依赖](integration-contract.md) · [版本记录](releases.md)

开发分支的新增项、迁移注意事项和实测范围见[开发版指南](next.md)。

## 按任务选入口

每份指南从一个最小示例开始，随后按导入路径列出运行时导出和独立类型。搜索符号时可在仓库根目录运行 `rtk rg -w hexPartition docs/guides`。类等同时具有值和类型的名称只列在运行时一组。

| 我想做什么 | 从这里开始 |
| --- | --- |
| [无头生成、检查和导出](headless-agent.md) | `./agent` · `orbcraft-agent` · [可执行示例](examples/agent-session.jsonl) · [性能](agent-028-perf.md) |
| [坐标、投影与测地](guides/map.md) | `.` · `./projections` · `./geodesy` |
| [视口、矢量绘制与标注](guides/interaction.md) | `./view` · `./view/interact` · `./canvas` |
| [内容、出处与检索](guides/content.md) | `./content` · `./content/model` · `./content/days` |
| [区域拓扑与离散网格](guides/geometry.md) | `./content/hex` · `./content/seeds` · `./content/seed-distance` |
| [地理格式与瓦片](guides/formats.md) | `./data` · `./data/geotiff` · `./data/pmtiles` |
| [加载、缓存与并发](guides/loading.md) | `./data/bytes` · `./data/stream` · `./data/cache` |
| [地形与异步栅格](guides/terrain.md) | `./terrain/grid` · `./terrain/martini` · `./terrain` |
| [日食与天体投影](eclipse.md) | `./gpu` · `./gpu/planet-discs` · `./three/planet` |
| [古地理图集与水位情景](paleo-atlas.md) | `./paleo/explorer` · `./terrain/epochs` · `./terrain/basins` |
| [Three 场景与外部引擎](guides/scene.md) | `./three` · `./three/planet` · `./three/stellar` |
| [React 与图谱](guides/ui.md) | `./react` · `./react/hooks` · `./react/content` |
| [编辑、世界包与模拟](guides/world.md) | `./editor` · `./editor/check` · `./simulation` |
| [太阳系、轨道与碰撞](guides/dynamics.md) | `./solar/catalog` · `./simulation/collisions` · `./simulation/forces` |
| [GPU 投影与行星绘制](guides/gpu.md) | `./gpu` · `./gpu/planet-discs` · `./gpu/surface-tiles` |
| [构建、站点与测量](guides/tools.md) | `./bundler` · `./site` · `./perf` |
| [扩展点：注册表、钩子与内核加载器](guides/extending.md) | 投影 · 行逆变换 · 内容类型 · 生产插件 · 站点检查器 · 按需内核 · 撤销注册 |
| [投影目录扩充、椭球测量与畸变](guides/projection-tools.md) | `./geodesy/transverse-mercator` · `./geodesy/datum` · `./overlays/distortion` |
| [行星写实渲染](guides/realism.md) | `./gpu/realism` · `./gpu/planet-discs` · `./three/planet` |
| [宇宙尺度：相机、星点、银河与行星细节层次](guides/universe.md) | `./universe` · `./terrain/cube-sphere` · `./gpu/universe` |

## 按导入路径查找

`.` 表示 `@dajiaohuang/orbcraft`，`./` 表示该包下的子路径。可导入路径以[包导出表](../package.json)为准。
`./projections/*` 和 `./styles/*` 分别匹配独立投影模块和样式文件。

### [无头运行和资产](headless-agent.md)

[`./agent`](guides/assets.md#agent) · [无头操作](headless-agent.md) · [生产入口对照](guides/assets.md) · [单次和批量生产](production.md) · [六角格可达范围](hex-reach-028.md) · [球面路线导出](routes-028-lines.md)

[`./production`](guides/assets.md#production) · [`./production/node`](guides/assets.md#production-node) · [`./production/formats`](guides/assets.md#production-formats) · [`./production/light`](guides/assets.md#production-light) · [`./production/gpu`](guides/assets.md#production-gpu) · [`./production/webgpu`](guides/assets.md#production-webgpu) · [`./production/webcodecs`](guides/assets.md#production-webcodecs) · [`./production/wgpu`](guides/assets.md#production-wgpu) · [`./production/cuda`](guides/assets.md#production-cuda) · [`./production/worker`](guides/assets.md#production-worker)

[生产管线](guides/production-pipeline.md)：[`./production/run`](guides/production-pipeline.md#production-run) · [`./production/sequence`](guides/production-pipeline.md#production-sequence) · [`./production/poster`](guides/production-pipeline.md#production-poster) · [`./production/print`](guides/production-pipeline.md#production-print) · [`./production/snapshot`](guides/production-pipeline.md#production-snapshot) · [`./production/gltf-displacement`](guides/production-pipeline.md#production-gltf-displacement) · [`./production/recipe-video`](guides/production-pipeline.md#production-recipe-video)

[`./production/relief-svg`](guides/assets.md#production-relief-svg) · [`./production/orbit-svg`](guides/assets.md#production-orbit-svg) · [`./production/planet-svg`](guides/assets.md#production-planet-svg) · [`./production/capture`](guides/assets.md#production-capture)

### [坐标、投影与测地](guides/map.md)

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./geodesy`](guides/map.md#geodesy) · [`./geodesy/triaxial`](guides/map.md#geodesy-triaxial) · [`./geodesy/locate`](guides/map.md#geodesy-locate) · [`./geodesy/bodies`](guides/map.md#geodesy-bodies) · [`./guides`](guides/map.md#guides) · [独立投影模块](guides/map.md#独立投影模块)

[`./projections/catalog`](guides/map.md#projections-catalog) · [`./geodesy/obliquity`](guides/map.md#geodesy-obliquity)

[`./geodesy/gravity`](guides/map.md#geodesy-gravity) · [`./geodesy/earth-lighting`](guides/map.md#geodesy-earth-lighting)

[投影目录扩充、椭球测量与畸变](guides/projection-tools.md)：[`./projections/row-inverse`](guides/projection-tools.md#projections-row-inverse) · [`./geodesy/auxiliary`](guides/projection-tools.md#geodesy-auxiliary) · [`./geodesy/rhumb`](guides/projection-tools.md#geodesy-rhumb) · [`./geodesy/transverse-mercator`](guides/projection-tools.md#geodesy-transverse-mercator) · [`./geodesy/datum`](guides/projection-tools.md#geodesy-datum) · [`./overlays/distortion`](guides/projection-tools.md#overlays-distortion)

### [视口、矢量绘制与标注](guides/interaction.md)

[`./view`](guides/interaction.md#view) · [`./view/interact`](guides/interaction.md#view-interact) · [`./view/navigation`](guides/interaction.md#view-navigation) · [`./canvas`](guides/interaction.md#canvas) · [`./overlays`](guides/interaction.md#overlays) · [`./overlays/pick`](guides/interaction.md#overlays-pick) · [`./overlays/cloud`](guides/interaction.md#overlays-cloud) · [`./labels`](guides/interaction.md#labels) · [`./adapters`](guides/interaction.md#adapters)

### [内容、出处与检索](guides/content.md)

[`./content`](guides/content.md#content) · [`./content/model`](guides/content.md#content-model) · [`./content/days`](guides/content.md#content-days) · [`./content/frames`](guides/content.md#content-frames) · [`./content/placing`](guides/content.md#content-placing) · [`./content/evidence-chunks`](guides/content.md#content-evidence-chunks) · [`./content/search-facets`](guides/content.md#content-search-facets) · [`./content/search-index`](guides/content.md#content-search-index) · [`./content/pack-diff`](guides/content.md#content-pack-diff) · [`./content/timeline`](guides/content.md#content-timeline)

### [区域拓扑与离散网格](guides/geometry.md)

[`./content/hex`](guides/geometry.md#content-hex) · [`./content/hexAssembly`](guides/geometry.md#content-hexAssembly) · [`./content/seeds`](guides/geometry.md#content-seeds) · [`./content/seed-distance`](guides/geometry.md#content-seed-distance) · [`./content/antimeridian`](guides/geometry.md#content-antimeridian) · [`./content/nearest`](guides/geometry.md#content-nearest) · [`./content/transform`](guides/geometry.md#content-transform) · [`./content/repair`](guides/geometry.md#content-repair) · [`./content/union`](guides/geometry.md#content-union) · [`./content/levels`](guides/geometry.md#content-levels) · [`./content/sphere-surface`](guides/geometry.md#content-sphere-surface)

[`./geometry/planar`](guides/geometry.md#geometry-planar) · [`./geometry/simplify`](guides/geometry.md#geometry-simplify)

### [地理格式与瓦片](guides/formats.md)

[`./data`](guides/formats.md#data) · [`./data/geotiff`](guides/formats.md#data-geotiff) · [`./data/pmtiles`](guides/formats.md#data-pmtiles) · [`./data/xyz`](guides/formats.md#data-xyz) · [`./data/mvt`](guides/formats.md#data-mvt) · [`./data/topojson`](guides/formats.md#data-topojson) · [`./data/terrain-tiles`](guides/formats.md#data-terrain-tiles) · [`./data/points`](guides/formats.md#data-points) · [`./data/shapefile`](guides/formats.md#data-shapefile) · [`./data/contours`](guides/formats.md#data-contours)

[`./data/hydro-tiles`](guides/formats.md#data-hydro-tiles) · [`./data/relief-window`](guides/formats.md#data-relief-window) · [`./data/image-window`](guides/formats.md#data-image-window) · [`./data/source-link`](guides/formats.md#data-source-link) · [`./data/cell-overlap`](guides/formats.md#data-cell-overlap)

[`./data/cog`](guides/formats.md#data-cog) · [`./data/quantized-mesh`](guides/formats.md#data-quantized-mesh) · [`./data/rgb-dem`](guides/formats.md#data-rgb-dem) · [`./data/units`](guides/formats.md#data-units)

### [加载、缓存与并发](guides/loading.md)

[`./data/bytes`](guides/loading.md#data-bytes) · [`./data/stream`](guides/loading.md#data-stream) · [`./data/cache`](guides/loading.md#data-cache) · [`./data/persistent`](guides/loading.md#data-persistent) · [`./data/decode-worker`](guides/loading.md#data-decode-worker) · [`./data/verified`](guides/loading.md#data-verified) · [`./data/concurrency`](guides/loading.md#data-concurrency) · [`./data/shards`](guides/loading.md#data-shards) · [`./server`](guides/loading.md#server)

[`./data/bytes/standalone`](guides/loading.md#data-bytes-standalone) · [`./data/network`](guides/loading.md#data-network) · [`./data/tile-queue`](guides/loading.md#data-tile-queue) · [`./data/tile-store`](guides/loading.md#data-tile-store)

### [地形与异步栅格](guides/terrain.md)

[`./terrain/grid`](guides/terrain.md#terrain-grid) · [`./terrain/martini`](guides/terrain.md#terrain-martini) · [`./terrain`](guides/terrain.md#terrain) · [`./render/worker`](guides/terrain.md#render-worker) · [`./raster`](guides/terrain.md#raster) · [`./raster/worker`](guides/terrain.md#raster-worker) · [`./raster/regions`](guides/terrain.md#raster-regions)

[`./terrain/shade`](guides/terrain.md#terrain-shade) · [`./terrain/shade-async`](guides/terrain.md#terrain-shade-async) · [`./terrain/value-noise`](guides/terrain.md#terrain-value-noise) · [`./terrain/fast-inverse`](guides/terrain.md#terrain-fast-inverse) · [`./native`](guides/terrain.md#native)

[`./terrain/cell-window`](guides/terrain.md#terrain-cell-window) · [`./terrain/epochs`](guides/terrain.md#terrain-epochs) · [`./terrain/basins`](guides/terrain.md#terrain-basins) · [`./terrain/spill`](guides/terrain.md#terrain-spill) · [`./terrain/cell-bathymetry`](guides/terrain.md#terrain-cell-bathymetry)

[`./terrain/streaming`](guides/terrain.md#terrain-streaming) · [`./terrain/stream-sources`](guides/terrain.md#terrain-stream-sources) · [`./terrain/missing`](guides/terrain.md#terrain-missing)

[`./paleo/navigation`](guides/terrain.md#paleo-navigation) · [`./paleo/atlas`](guides/terrain.md#paleo-atlas) · [`./paleo/worker`](guides/terrain.md#paleo-worker) · [`./paleo/explorer`](guides/terrain.md#paleo-explorer)

### [Three 场景与外部引擎](guides/scene.md)

[`./three`](guides/scene.md#three) · [`./three/planet`](guides/scene.md#three-planet) · [`./three/stellar`](guides/scene.md#three-stellar) · [`./three/geometry`](guides/scene.md#three-geometry) · [`./three/atmosphere`](guides/scene.md#three-atmosphere) · [`./three/react`](guides/scene.md#three-react) · [`./integrations`](guides/scene.md#integrations) · [`./integrations/engines`](guides/scene.md#integrations-engines) · [`./integrations/maplibre`](guides/scene.md#integrations-maplibre) · [`./integrations/cesium`](guides/scene.md#integrations-cesium) · [`./integrations/openglobus`](guides/scene.md#integrations-openglobus) · [`./integrations/itowns`](guides/scene.md#integrations-itowns) · [`./integrations/procedural`](guides/scene.md#integrations-procedural) · [`./integrations/three-globe-orbcraft`](guides/scene.md#integrations-three-globe-orbcraft) · [`./integrations/procedural-native`](guides/scene.md#integrations-procedural-native) · [`./integrations/three-globe`](guides/scene.md#integrations-three-globe) · [`./integrations/tiles`](guides/scene.md#integrations-tiles)

### [React 与图谱](guides/ui.md)

[`./react`](guides/ui.md#react) · [`./react/hooks`](guides/ui.md#react-hooks) · [`./react/content`](guides/ui.md#react-content) · [`./react/model`](guides/ui.md#react-model) · [`./react/popup`](guides/ui.md#react-popup) · [`./react/editor`](guides/ui.md#react-editor) · [`./react/camera`](guides/ui.md#react-camera) · [`./graph`](guides/ui.md#graph) · [`./graph/kernel`](guides/ui.md#graph-kernel)

[`./react/ui`](guides/ui.md#react-ui) · [`./react/shell`](guides/ui.md#react-shell) · [`./react/map-ui`](guides/ui.md#react-map-ui) · [`./react/graph`](guides/ui.md#react-graph) · [`./themes`](guides/ui.md#themes) · [`./react/a11y`](guides/ui.md#react-a11y) · [站点外壳与无障碍检查](guides/site-shell.md)

### [编辑、世界包与模拟](guides/world.md)

[`./editor`](guides/world.md#editor) · [`./editor/check`](guides/world.md#editor-check) · [`./simulation`](guides/world.md#simulation) · [`./simulation/worker`](guides/world.md#simulation-worker) · [`./worlds`](guides/world.md#worlds) · [`./procedural`](guides/world.md#procedural)

[`./simulation/solvers`](guides/world.md#simulation-solvers) · [`./physics`](guides/world.md#physics) · [`./physics/tide`](guides/world.md#physics-tide) · [`./physics/radiative-cooling`](guides/world.md#physics-radiative-cooling) · [`./physics/shock-plume`](guides/world.md#physics-shock-plume) · [`./physics/entry`](guides/world.md#physics-entry) · [`./physics/blast`](guides/world.md#physics-blast) · [`./physics/crater`](guides/world.md#physics-crater) · [`./physics/ejecta`](guides/world.md#physics-ejecta) · [`./physics/thermal-evolution`](guides/world.md#physics-thermal-evolution) · [`./physics/tidal-heating`](guides/world.md#physics-tidal-heating) · [`./physics/impact-ocean`](guides/world.md#physics-impact-ocean) · [`./physics/seismic`](guides/world.md#physics-seismic) · [`./physics/aerosols`](guides/world.md#physics-aerosols) · [`./physics/energy-balance`](guides/world.md#physics-energy-balance) · [`./simulation/impact-climate`](guides/world.md#simulation-impact-climate)

[`./core`](guides/world.md#core) · [`./geometry/convex`](guides/world.md#geometry-convex) · [`./execution-profile`](guides/world.md#execution-profile) · [`./simulation/kepler`](guides/world.md#simulation-kepler)

[`./simulation/precise-waves`](guides/world.md#simulation-precise-waves) · [`./simulation/planet-climate`](guides/world.md#simulation-planet-climate) · [`./physics/relativity`](guides/world.md#physics-relativity) · [`./physics/impact`](guides/world.md#physics-impact)

[`./physics/impact-continuum`](guides/world.md#physics-impact-continuum) · [`./physics/offline-impact`](guides/world.md#physics-offline-impact) · [`./physics/impact-fluid`](guides/world.md#physics-impact-fluid) · [`./physics/impact-heat`](guides/world.md#physics-impact-heat)

[`./physics/impact-stress`](guides/world.md#physics-impact-stress) · [`./physics/voxel-impact`](guides/world.md#physics-voxel-impact) · [`./physics/debris-contacts`](guides/world.md#physics-debris-contacts) · [`./simulation/shock-field`](guides/world.md#simulation-shock-field)

[`./simulation/impact-tracks`](guides/world.md#simulation-impact-tracks) · [`./simulation/impact-replay`](guides/world.md#simulation-impact-replay) · [`./simulation/impact-mix`](guides/world.md#simulation-impact-mix)

[`./editor/history`](guides/world.md#editor-history) · [`./core/random`](guides/world.md#core-random) · [`./editor/model`](guides/world.md#editor-model)

### [太阳系、轨道与碰撞](guides/dynamics.md)

[`./solar/catalog`](guides/dynamics.md#solar-catalog) · [`./solar/surface`](guides/dynamics.md#solar-surface) · [`./solar/elements`](guides/dynamics.md#solar-elements) · [`./solar/systems`](guides/dynamics.md#solar-systems) · [`./solar/epochs`](guides/dynamics.md#solar-epochs)

[`./simulation/orbitalTools`](guides/dynamics.md#simulation-orbitalTools) · [`./simulation/orbitalPatterns`](guides/dynamics.md#simulation-orbitalPatterns) · [`./simulation/collisions`](guides/dynamics.md#simulation-collisions)

[`./simulation/impact-camera`](guides/dynamics.md#simulation-impact-camera) · [`./simulation/impact-motion`](guides/dynamics.md#simulation-impact-motion) · [`./simulation/impact-overlay`](guides/dynamics.md#simulation-impact-overlay) · [`./simulation/impact-rock`](guides/dynamics.md#simulation-impact-rock) · [`./simulation/impact-sound`](guides/dynamics.md#simulation-impact-sound) · [`./simulation/coastal-wave`](guides/dynamics.md#simulation-coastal-wave) · [`./simulation/impact-effects`](guides/dynamics.md#simulation-impact-effects)

[`./simulation/forces`](guides/dynamics.md#simulation-forces) · [`./simulation/force-overlay`](guides/dynamics.md#simulation-force-overlay)

### [GPU 投影与行星绘制](guides/gpu.md)

[`./gpu`](guides/gpu.md#gpu) · [独立逆解模块](guides/gpu.md#独立逆解模块)

[`./gpu/eclipse-map`](guides/gpu.md#gpu-eclipse-map) · [`./gpu/planet-discs`](guides/gpu.md#gpu-planet-discs) · [`./gpu/surface-tiles`](guides/gpu.md#gpu-surface-tiles)

[`./gpu/realism`](guides/realism.md#gpu-realism) · [行星写实渲染](guides/realism.md)

### [构建、站点与测量](guides/tools.md)

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site) · [`./perf`](guides/tools.md#perf) · [`./perf/steps`](guides/tools.md#perf-steps) · [`./packs/stage-atlas`](guides/tools.md#packs-stage-atlas) · [`./packs/bundle-notices`](guides/tools.md#packs-bundle-notices)

核对导出清单时，先运行 `rtk bun run build:lib`，再用 `rtk proxy node tools/check-guides.ts` 校验固定入口的运行时名称和类型声明。仅需同步带 `exports:start` 标记的名单时，执行 `rtk proxy node tools/check-guides.ts --write`，然后再次运行只读校验。使用 Node 24 与本仓库的开发依赖。独立投影与 CSS 通配入口另由包测试核验。

### [宇宙尺度：相机、星点、银河与行星细节层次](guides/universe.md)

[`./universe`](guides/universe.md#universe) · [`./universe/camera`](guides/universe.md#universe-camera) · [`./universe/precision`](guides/universe.md#universe-precision) · [`./universe/photometry`](guides/universe.md#universe-photometry) · [`./universe/catalog`](guides/universe.md#universe-catalog) · [`./universe/galaxy`](guides/universe.md#universe-galaxy) · [`./universe/systems`](guides/universe.md#universe-systems) · [`./universe/tiers`](guides/universe.md#universe-tiers)

[`./terrain/cube-sphere`](guides/universe.md#terrain-cube-sphere) · [`./gpu/universe`](guides/universe.md#gpu-universe) · [`./three/universe`](guides/universe.md#three-universe)

## 专题索引

- 地表与天气可从[浅水稳态](force-rest.md)、[浅水内核](shallow-water-native.md)、[地震波内核](seismic-native.md)、[云层平流](surface-transport.md)、[平流性能](transport-hot.md)与[球面施力](disc-field.md)开始。
- 着色器加载请参阅[共享编译门控](program-gate.md)、[行星首帧](disc-async.md)与[长笔画历史](disc-stroke-async.md)。
- 行星近景请参阅[观测图快速路径](disc-opaque.md)、[球缘纹理采样](disc-gradients.md)、[高程坡度](disc-relief-native.md)和[碎岩烘焙](impact-rock-native.md)。
- 图集和观测地图共用[年代格网](epoch-native.md)、[跨日界线裁切](cell-window.md)、[日食投影](eclipse-map.md)与[后台编译](program-gate.md)。

专题页先给出操作和验收方法，展开页末可查原始资料。历史测量只适用于各自的样本和环境。设计草案中的设想以已发布接口为准。

### 无头生成与导出专题

- [工作室示例](examples/agent-studio.jsonl) · [视频生成计时](agent-video-benchmark.md)
- [导入 Unity](agent-unity.md) · [导入 Unreal](agent-unreal.md)
- [浏览器画布录像](capture-webm.md)
- [行星 SVG](planet-svg.md) · [轨道 SVG](orbit-svg.md) · [地形 SVG](relief-svg.md)

### 坐标、投影与测地专题

- [天体半轴与 PCK 数据](bodies-pck.md)
- [天体引力参数](body-gravity.md)
- [地球上的日月光照](earth-lighting.md) · [海洋连通和独立湖面](earth-waters.md) · [极区水面显示修正](earth-water-display.md)

- [天体与球面分区](bodies-0180.md)
- [按公式注册裁剪规则](cull-split.md)
- [什么是投影视域](frames-0154.md)
- [内置投影的边界](frames-core-0155.md)
- [扩展投影的边界](frames-more-0155.md)
- [选择距离与面积模型](geodesy.md)
- [三轴最短线与切点](geodesy-0158.md)
- [三轴测量入口](geodesy-0159.md)
- [迁移既有地图](migration.md)
- [切换投影保持比例](proj-0156.md)
- [分瓣地图与星图](proj-0180.md)
- [根据用途选择投影](projections.md)
- [缩放状态与显示名称](zoom-names-0155.md)

### 视口、矢量绘制与标注专题

- [视域裁剪何时值得开启](cull.md)
- [在开发环境排查裁剪](cull-dev-0156.md)
- [对照完整路径定位漏绘](cull-exact.md)
- [极区与裁剪圆](cull-poles.md)
- [手势与相机](interact-0170.md)
- [球面导航与逆投影](globe-navigation.md)
- [统一拾取顺序](interact-0190.md)
- [避让面板与复用几何](label-keepout-geometry-cache.md)
- [经纬网文字与选择](labels-0156.md)
- [组织标注候选](labels-0170.md)
- [拖动中的标注](labels-0190.md)
- [衡量渲染成本](render-0160.md)
- [分层绘制与文字](render-0180.md)
- [视口改变后的裁剪](view-0159.md)
- [可见范围与网线密度](view-0200.md)
- [评估几何筛选的收益](view-cost.md)
- [画布边缘的标签](view-labels-0158.md)

### 内容、出处与检索专题

- [非分区记录如何建模](content-0159.md)
- [出处、年代与嵌套](model-0170.md)
- [地图中的放置依据](model-0190.md)
- [组合内容规则](model-0200.md)
- [共享内容层的落地范围](shared-content-design.md)

### 区域拓扑与离散网格专题

- [球面掩膜与多级几何](geometry-0170.md)
- [从种子生成区域](geometry-0190.md)
- [六角格拼装与连通性](hex-assembly.md)
- [分区拓扑验收](topology-0200.md)

### 地理格式与瓦片专题

- [选择格式适配器](adapters.md) · [跨瓦片影像取样与取消](image-window.md)
- [点数据导出与辅助图层](misc-apis.md)
- [点格式与三轴参数](writers-triaxial-0155.md)

### 地形、古地理与水位专题

- [古地理图集](paleo-atlas.md)
- [外海连通水位](ocean-spill.md)
- [高程与水位瓦片](hydro-tiles.md)
- [区域地形窗口](relief-window.md)

### 加载、缓存与并发专题

- [数据读入、修复与定位](data-0160.md)

### Three 场景与外部引擎专题

- [如何评估外部渲染方案](research.md)
- [Three 整球影像](surface-image.md)
- [星球画面真实感：大气散射、海面耀斑和色调映射](render-realism-0280.md)
- [0.29 画面：日食大气、肩部色调映射、火球光照与潮汐形体](render-0290.md)
- [0.30 画面：两端撕裂、潮汐圆盘、火球照云与本影天光](render-0300.md)
- [0.30 关系图标签字号](ui-0300.md)
- [0.31 视图：精度无关的投影登记、莫尔韦德逐行逆投影、关系图按词换行与潮汐圆盘点选](view-0310.md)

### React 与图谱专题

- [选用图谱视口或内核](graph.md)
- [筛选结果与详情联动](ui-0180.md)

### 编辑、世界包与模拟专题

- [0.31 模拟：整段推进、周期存档、速度碎裂、平衡潮与裂口火球](sim-0310.md)
- [0.30 模拟：碰撞配置、碎片冷却与海啸近岸修正](sim-0300.md)
- [0.30 地形与性能：投影登记、SIMD 合成与写色](terrain-perf-0300.md)
- [0.29 模拟：碰撞步进器、被动碎片、破裂壳与声音排程](sim-0290.md)
- [0.29 地形与性能：格内水深统计、逐行逆投影与基线](terrain-perf-0290.md)
- [模拟真实感：地震震源标定、碰撞定律与守恒界](sim-realism-0280.md)
- [0.29 模拟：可延续的碰撞步进器、被动碎片、步长筛选、随轨破裂壳、声音排程与水面平面按需发送](sim-0290.md)
- [0.28 性能：栅格平移、影像重采样、内核解码与位掩码](perf-0280.md)
- [手势与编辑会话](edit-0180.md) · [修订时间线快照](snapshot-revision.md)
- [区分工具按下与文字命中](edit-labels-0155.md)
- [矢量编辑与保存](editing.md)
- [编辑器如何连接投影](editor-api.md)
- [复现气态行星外观](gas-giants.md)
- [如何解释模拟结果](simulation.md)
- [类别预览与素材边界](stellaris.md)
- [设定站点的数据边界](worlds-0160.md)
- [在多个世界间共享组件](worlds2-0160.md)

### 太阳系、轨道与碰撞专题

- [太阳系天体目录](solar-catalog.md) · [SBDB 小天体编号](sbdb-identity.md)
- [轨道观测与物理计算](guides/orbits.md) · [空间轨道](spatial-orbits.md) · [批量预测](orbital-batch.md)
- [引力与碰撞](collisions.md) · [手势路径](gesture-path.md)
- [撞击特效](impact-overlay.md) · [碰撞时钟与母体归属](impact-motion.md) · [碎块和喷出物遮挡](impact-visibility.md) · [碎片外观](impact-rock.md) · [碎岩轮廓分段计算](impact-silhouette.md) · [碎岩逐帧烘焙预算](impact-budget.md) · [撞击声音](impact-sound.md)
- [行星力](planet-forces.md) · [读取施力格点与单位](force-probe.md) · [冲击气流与火山供热](surface-sources.md) · [球面声波性能](pulse-perf.md) · [热量平流性能](thermal-perf.md) · [笔画识别](force-gesture.md)
- [地形异步加载与施力回放](force-timeline.md) · [按原时刻撤销和重放](force-history.md) · [后台求解与传输](force-channel.md) · [独立示意动画（可选）](force-overlay.md)

### GPU 投影与行星绘制专题

- [行星圆盘](planet-discs.md) · [自然材质](disc-natural.md)
- [行星表面扰动](disc-field.md) · [水面覆盖与冰岸](disc-water-mask.md) · [Canvas 降级绘制](disc-canvas.md)
- [正射球面瓦片图集](surface-tiles.md)

- [逆投影的精度检查](glsl-0158.md)

### 构建、站点与测量专题

- [分块体积的比较口径](bundle-0159.md)
- [延迟加载与首屏预算](bundler-0156.md)
- [构建后校验块名](bundler-0157.md)
- [无哈希入口与复制上限](bundler-0158.md)
- [让可选地图按需加载](bundling.md)
- [怎样读入口体积表](entry-sizes.md)
- [名称与投影分块](names-chunks.md)
- [站点接入顺序](sitekit-0170.md)
- [发布前的站点检查](sitekit-0190.md)
- [资源处理与交互测量](tooling-0200.md)
