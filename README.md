# Orbcraft

模块化星球画布、GPU 地形、地图投影与世界编辑基础库。

## 安装

安装预构建的版本包：

```sh
gh release download v0.4.1 --repo dajiaohuang/orbcraft --pattern '*.tgz'
npm install ./dajiaohuang-orbcraft-0.4.1.tgz
```

核心投影、地形计算、编辑和模拟可直接使用。以下功能需要在宿主一并安装对应依赖。

| 导入路径（省略包名前缀） | 宿主依赖 |
| --- | --- |
| `/view`、`/canvas`、`/overlays` | 无额外依赖。分别提供视口与手势、矢量绘制、点聚合及气泡拾取、标签避让和浮窗定位。 |
| `/react` | `react` |
| `/three` | `three`、`react`。使用 TypeScript 时加装 `@types/three`、`@types/react`。 |
| `/three/planet`、`/three/stellar`、`/three/geometry`、`/three/atmosphere` | 仅需 `three`。React 组件另有 `/three/react` 入口。 |
| `/data/geotiff`、`/data/pmtiles`、`/data/xyz` | 分别加载对应解码器；XYZ 和高程像素解码无需额外依赖。 |
| `/data` | GeoTIFF/COG 使用 `geotiff`，PMTiles 使用 `pmtiles`。普通 XYZ 无需额外依赖。 |
| `/procedural`、`/integrations/procedural` | `three`、`procedural-planets@0.5.1` |
| `/integrations/maplibre` | `maplibre-gl` |
| `/integrations/cesium` | `cesium` |
| `/integrations/openglobus` | `@openglobus/og` |
| `/integrations/itowns` | `itowns@2.46.0`、`three`。宿主 npm 配置使用 `"overrides": {"itowns": {"three": "$three"}}` 复用同一 Three 实例。 |
| `/integrations/three-globe` | `three-globe`、`three` |
| `/integrations/tiles` | `3d-tiles-renderer`、`three` |

按上表选择单独的外部引擎入口可隔离打包依赖。`/integrations` 继续提供全部桥接及同步 3D Tiles API，`/integrations/engines` 汇总外部引擎挂载函数。

iTowns 由宿主显式安装。它声明的 Three 版本与 Orbcraft 不同，作为可选对等依赖也会使 npm 在安装核心包时提前解析并遇到冲突。

## 本地开发

首次检出运行 `npm ci`；运行浏览器测试前使用 `npx playwright install chromium` 安装浏览器。

运行：`rtk proxy powershell -NoProfile -File scripts/dev.ps1`。
运行 `npm run verify` 验证构建和交互，`npm run test:perf` 单独采集性能数据。Windows 长 PATH 环境可用 `scripts/verify.ps1`。

Studio 位于 `/studio.html`，外部引擎 `/engines.html`，气态巨星
`/gas.html`，群星天体图鉴 `/stellaris.html`，宿主组合 `/host.html`，性能夹具 `/perf.html`。

Canvas/D3 提供五种投影与 Worker 精绘；Three 提供球面位移、四叉树
LOD、批量点与可嵌入 PlanetObject。相机、地形、矢量与图层由宿主控制。
性能、均衡、高画质三档及自定义预算控制像素倍率、细分、LOD、标签和精绘。
调整显示画质不改变源数据分辨率。

数据入口支持 GeoTIFF/COG、PMTiles、XYZ、Terrain-RGB/Terrarium。
编辑器支持地点、路线、区域、地形笔刷、撤销重做及 JSON 保存。
大陆漂移是欧拉极刚性运动学；扩散是地形平滑，不是地幔或气候求解器。
外部引擎按自身能力桥接，不能假定所有后端能力相同。

公开接口和单位见 [集成契约](docs/integration-contract.md)，
气态模块见 [气态巨星](docs/gas-giants.md)，
来源见 [迁移记录](docs/migration.md) 与 [抽取哈希](docs/extraction.json)。
魔兽和战锤各有四块原创示意陆地、地点与可编辑地形。[世设包来源](docs/fantasy-worlds.md)
群星图鉴覆盖 Stellaris 4.5.2 的 67 类天体，包含 14 个恒星类条目。[类别清单](docs/stellaris.md)

性能报告记录 RTX 5070 Ti 的 GPU 绘制耗时、交互延迟、Worker 精绘与笔刷传输量，并保留 SwiftShader 对照。[验证方法](docs/validation.md) · [性能报告](artifacts/perf/)

专题图 `/thematic.html` 可切换分级设色、航线与流场。OrbisEarth 图层类型和 23 个开源参考项目的实现范围见[调研记录](docs/research.md)。
