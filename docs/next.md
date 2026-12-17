# Orbcraft 开发版指南

本页对应 `next` 分支的 0.28 开发工作。当前包的版本字段仍为 0.27.0。使用以下能力时，请从这个分支构建并保留提交号。[已发布版本](releases.md)和[各模块手册](README.md)分别记录版本历史和使用方式。

## 从任务开始

1. **让代理直接产出文件**。按[无头版快速开始](headless-agent.md)运行一条 JSON 请求，或重放[连续操作](agent-recipes.md)。协议只提供 `eval`、`inspect`、`tx`、`export`。当前后端为行星、矢量地图和六角网格。[实测](agent-028-perf.md)区分进程启动、网格复用、检查和写出。
2. **减少地图拖动时的工作**。先检查[球面简化和裁剪](geometry-028.md)，在 `PlanetCanvas` 上显式传入 `vectorView={viewGeometry}`。用[真实组件基准](planet-vector-028.md)核对大图层、局部缩放和点选。[跨日界线的路线](routes-028-lines.md)另提供 GeoJSON 采样和分段。
3. **把图层送到合适的后端**。二维 RGBA 栅格可用[独占 WebGL 2 画布](gpu-0280.md)。球面位置和遮挡用[三维表面投影](planet-028-surface.md)。CPU 端见[地形着色](terrain-0280.md)、[纯 TypeScript 入口](shade-028-typescript.md)及[材质与海底明暗](terrain-style-028.md)。
4. **加载可复用的地理数据**。按[可选格式适配](data-028-optional.md)选入口，按[对齐的范围缓存](data-028-aligned-ranges.md)配置分块与版本。星表可[逐级解码](catalog-028-stream.md)并使用[屏幕空间索引](cloud-028-index.md)。三维瓦片的装载、预算和退出流程见[3D Tiles](tiles-028.md)。
5. **组合交互与生产流程**。后台计算先读[请求取消和异常](worker-0280-lifecycle.md)、[增量场景](worker-028-scenes.md)及[视频帧缓冲复用](production-028-frame-pool.md)。同步模拟可单独导入 `./simulation/solvers`。[多次散射](simulation-0280.md)列出了实际近似、内存和性能范围。

## 专项入口

| 需要 | 可以组合的功能 |
| --- | --- |
| 区域、点与线 | [多部件顺序](seeds-028-order.md) · [区域标注回退](area-028-anchors.md) · [经纬度分边标注](graticule-028-shared-edges.md) |
| 六角格与历法 | [单目标最短路](hex-0280.md) · [预算内的可达格与路径](hex-reach-028.md) · [历法边界](days-028-boundaries.md) |
| 页面与地图 | [页头、导航和检索](react-028-shell.md) · [地图控件与信息卡](mapcontrols-028.md) · [缩放层级下限](zoom-028-floor.md) |
| 编辑和标注 | [笔刷](editor-028-brush.md) · [关系图标注](graph-0280.md) |

## 升级前检查

- 通过 `./data` 拿到的是通用类型。需要完整的 GeoTIFF 或 PMTiles 类型时，从对应的专用入口导入，并安装相应依赖。使用 `./integrations` 的 3D Tiles 适配器时，处理异步加载失败。
- `./react/popup` 和 `./simulation/solvers` 适合只需要弹窗或同步计算的页面。使用聚合入口时，部分构建器会额外生成未引用的 Worker 文件。
- Worker 默认请求顶层的 `id` 与 `cancel` 留给协议。业务数据可放在 `payload`。增量场景与对应解码器按顺序配对，重启必须重发快照。
- 更新后的历法会拒绝无效槽、超出安全整数范围的日数以及与年份冲突的纪元。球面简化在长弧、高纬度和日界线附近可能保留不同的顶点。请对本地数据核对显示结果。
- 示例中的程序化地形和性能用合成数据只用于演示。真实站点仍需记录来源、单位、空间精度和可用范围。
