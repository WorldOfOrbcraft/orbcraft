# Orbcraft 全库手册

[安装与第一个投影](../README.md) · [集成契约与依赖](integration-contract.md) · [版本记录](releases.md)

开发分支的新增项、迁移注意事项和实测范围见[开发版指南](next.md)。

## 按任务选入口

每份指南从一个最小示例开始，随后按导入路径列出运行时导出和独立类型。搜索符号时可在仓库根目录运行 `rg -w hexPartition docs/guides`。类等同时具有值和类型的名称只列在运行时一组。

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
| [Three 场景与外部引擎](guides/scene.md) | `./three` · `./three/planet` · `./three/stellar` |
| [React 与图谱](guides/ui.md) | `./react` · `./react/hooks` · `./react/content` |
| [编辑、世界包与模拟](guides/world.md) | `./editor` · `./editor/check` · `./simulation` |
| [GPU 投影](guides/gpu.md) | `./gpu` |
| [构建、站点与测量](guides/tools.md) | `./bundler` · `./site` · `./perf` |

## 按导入路径查找

`.` 表示 `@dajiaohuang/orbcraft`，`./` 表示该包下的子路径。可导入路径以[包导出表](../package.json)为准。
`./projections/*` 和 `./styles/*` 分别匹配独立投影模块和样式文件。

### [无头运行和资产](headless-agent.md)

[`./agent`](headless-agent.md) · [生产入口对照](guides/assets.md) · [单次和批量生产](production.md) · [六角格可达范围](hex-reach-028.md) · [球面路线导出](routes-028-lines.md)

[`./production`](guides/assets.md#production) · [`./production/node`](guides/assets.md#production-node) · [`./production/formats`](guides/assets.md#production-formats) · [`./production/light`](guides/assets.md#production-light) · [`./production/gpu`](guides/assets.md#production-gpu) · [`./production/webgpu`](guides/assets.md#production-webgpu) · [`./production/webcodecs`](guides/assets.md#production-webcodecs) · [`./production/wgpu`](guides/assets.md#production-wgpu) · [`./production/cuda`](guides/assets.md#production-cuda) · [`./production/worker`](guides/assets.md#production-worker)

### [坐标、投影与测地](guides/map.md)

[`.`](guides/map.md#core) · [`./projections`](guides/map.md#projections) · [`./geodesy`](guides/map.md#geodesy) · [`./geodesy/triaxial`](guides/map.md#geodesy-triaxial) · [`./geodesy/locate`](guides/map.md#geodesy-locate) · [`./geodesy/bodies`](guides/map.md#geodesy-bodies) · [`./guides`](guides/map.md#guides) · [独立投影模块](guides/map.md#独立投影模块)

[`./projections/catalog`](guides/map.md#projections-catalog) · [`./geodesy/obliquity`](guides/map.md#geodesy-obliquity)

### [视口、矢量绘制与标注](guides/interaction.md)

[`./view`](guides/interaction.md#view) · [`./view/interact`](guides/interaction.md#view-interact) · [`./canvas`](guides/interaction.md#canvas) · [`./overlays`](guides/interaction.md#overlays) · [`./overlays/pick`](guides/interaction.md#overlays-pick) · [`./overlays/cloud`](guides/interaction.md#overlays-cloud) · [`./labels`](guides/interaction.md#labels) · [`./adapters`](guides/interaction.md#adapters)

### [内容、出处与检索](guides/content.md)

[`./content`](guides/content.md#content) · [`./content/model`](guides/content.md#content-model) · [`./content/days`](guides/content.md#content-days) · [`./content/frames`](guides/content.md#content-frames) · [`./content/placing`](guides/content.md#content-placing) · [`./content/evidence-chunks`](guides/content.md#content-evidence-chunks) · [`./content/search-facets`](guides/content.md#content-search-facets)

### [区域拓扑与离散网格](guides/geometry.md)

[`./content/hex`](guides/geometry.md#content-hex) · [`./content/seeds`](guides/geometry.md#content-seeds) · [`./content/seed-distance`](guides/geometry.md#content-seed-distance) · [`./content/antimeridian`](guides/geometry.md#content-antimeridian) · [`./content/nearest`](guides/geometry.md#content-nearest) · [`./content/transform`](guides/geometry.md#content-transform) · [`./content/repair`](guides/geometry.md#content-repair) · [`./content/union`](guides/geometry.md#content-union) · [`./content/levels`](guides/geometry.md#content-levels) · [`./content/sphere-surface`](guides/geometry.md#content-sphere-surface)

[`./geometry/planar`](guides/geometry.md#geometry-planar) · [`./geometry/simplify`](guides/geometry.md#geometry-simplify)

### [地理格式与瓦片](guides/formats.md)

[`./data`](guides/formats.md#data) · [`./data/geotiff`](guides/formats.md#data-geotiff) · [`./data/pmtiles`](guides/formats.md#data-pmtiles) · [`./data/xyz`](guides/formats.md#data-xyz) · [`./data/mvt`](guides/formats.md#data-mvt) · [`./data/topojson`](guides/formats.md#data-topojson) · [`./data/terrain-tiles`](guides/formats.md#data-terrain-tiles) · [`./data/points`](guides/formats.md#data-points) · [`./data/shapefile`](guides/formats.md#data-shapefile) · [`./data/contours`](guides/formats.md#data-contours)

### [加载、缓存与并发](guides/loading.md)

[`./data/bytes`](guides/loading.md#data-bytes) · [`./data/stream`](guides/loading.md#data-stream) · [`./data/cache`](guides/loading.md#data-cache) · [`./data/persistent`](guides/loading.md#data-persistent) · [`./data/verified`](guides/loading.md#data-verified) · [`./data/concurrency`](guides/loading.md#data-concurrency) · [`./data/shards`](guides/loading.md#data-shards) · [`./server`](guides/loading.md#server)

[`./data/bytes/standalone`](guides/loading.md#data-bytes-standalone)

### [地形与异步栅格](guides/terrain.md)

[`./terrain/grid`](guides/terrain.md#terrain-grid) · [`./terrain/martini`](guides/terrain.md#terrain-martini) · [`./terrain`](guides/terrain.md#terrain) · [`./render/worker`](guides/terrain.md#render-worker) · [`./raster`](guides/terrain.md#raster) · [`./raster/worker`](guides/terrain.md#raster-worker) · [`./raster/regions`](guides/terrain.md#raster-regions)

[`./terrain/shade`](guides/terrain.md#terrain-shade) · [`./terrain/value-noise`](guides/terrain.md#terrain-value-noise) · [`./native`](guides/terrain.md#native)

### [Three 场景与外部引擎](guides/scene.md)

[`./three`](guides/scene.md#three) · [`./three/planet`](guides/scene.md#three-planet) · [`./three/stellar`](guides/scene.md#three-stellar) · [`./three/geometry`](guides/scene.md#three-geometry) · [`./three/atmosphere`](guides/scene.md#three-atmosphere) · [`./three/react`](guides/scene.md#three-react) · [`./integrations`](guides/scene.md#integrations) · [`./integrations/engines`](guides/scene.md#integrations-engines) · [`./integrations/maplibre`](guides/scene.md#integrations-maplibre) · [`./integrations/cesium`](guides/scene.md#integrations-cesium) · [`./integrations/openglobus`](guides/scene.md#integrations-openglobus) · [`./integrations/itowns`](guides/scene.md#integrations-itowns) · [`./integrations/procedural`](guides/scene.md#integrations-procedural) · [`./integrations/three-globe`](guides/scene.md#integrations-three-globe) · [`./integrations/tiles`](guides/scene.md#integrations-tiles)

### [React 与图谱](guides/ui.md)

[`./react`](guides/ui.md#react) · [`./react/hooks`](guides/ui.md#react-hooks) · [`./react/content`](guides/ui.md#react-content) · [`./react/model`](guides/ui.md#react-model) · [`./react/popup`](guides/ui.md#react-popup) · [`./react/editor`](guides/ui.md#react-editor) · [`./react/camera`](guides/ui.md#react-camera) · [`./graph`](guides/ui.md#graph) · [`./graph/kernel`](guides/ui.md#graph-kernel)

[`./react/ui`](guides/ui.md#react-ui) · [`./react/shell`](guides/ui.md#react-shell) · [`./react/map-ui`](guides/ui.md#react-map-ui) · [`./react/graph`](guides/ui.md#react-graph) · [`./themes`](guides/ui.md#themes)

### [编辑、世界包与模拟](guides/world.md)

[`./editor`](guides/world.md#editor) · [`./editor/check`](guides/world.md#editor-check) · [`./simulation`](guides/world.md#simulation) · [`./simulation/worker`](guides/world.md#simulation-worker) · [`./worlds`](guides/world.md#worlds) · [`./procedural`](guides/world.md#procedural)

[`./simulation/solvers`](guides/world.md#simulation-solvers) · [`./physics`](guides/world.md#physics)

### [GPU 投影](guides/gpu.md)

[`./gpu`](guides/gpu.md#gpu) · [独立逆解模块](guides/gpu.md#独立逆解模块)

### [构建、站点与测量](guides/tools.md)

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site) · [`./perf`](guides/tools.md#perf) · [`./perf/steps`](guides/tools.md#perf-steps)

核对导出清单时，先运行 `rtk bun run build:lib`，再用 `rtk proxy node tools/check-guides.ts` 校验固定入口的运行时名称和类型声明。使用 Node 24 与本仓库的开发依赖。独立投影与 CSS 通配入口另由包测试核验。

## 专题索引

专题页先给出操作和验收方法，展开页末可查原始资料。历史测量只适用于各自的样本和环境。设计草案中的设想以已发布接口为准。

### 坐标、投影与测地专题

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
- [分区拓扑验收](topology-0200.md)

### 地理格式与瓦片专题

- [选择格式适配器](adapters.md)
- [点数据导出与辅助图层](misc-apis.md)
- [点格式与三轴参数](writers-triaxial-0155.md)

### 加载、缓存与并发专题

- [数据读入、修复与定位](data-0160.md)

### Three 场景与外部引擎专题

- [如何评估外部渲染方案](research.md)

### React 与图谱专题

- [选用图谱视口或内核](graph.md)
- [筛选结果与详情联动](ui-0180.md)

### 编辑、世界包与模拟专题

- [手势与编辑会话](edit-0180.md)
- [区分工具按下与文字命中](edit-labels-0155.md)
- [矢量编辑与保存](editing.md)
- [编辑器如何连接投影](editor-api.md)
- [复现气态行星外观](gas-giants.md)
- [如何解释模拟结果](simulation.md)
- [类别预览与素材边界](stellaris.md)
- [设定站点的数据边界](worlds-0160.md)
- [在多个世界间共享组件](worlds2-0160.md)

### GPU 投影专题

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
