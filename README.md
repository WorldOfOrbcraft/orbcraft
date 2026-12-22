# Orbcraft

用同一套天体坐标在 Canvas 上画地图、在 Three 中放置地表对象，或独立处理高程、区域和内容包。宿主决定天体、数据、相机和渲染方式。核心可脱离 React 使用。

[全库手册](docs/README.md) · [集成契约](docs/integration-contract.md) · [版本记录](docs/releases.md) · [素材与第三方声明](NOTICE.md)

## 直接给代理使用

源码提供[无头模式](docs/headless-agent.md)、[多天体视频与交互式 3D 示例](docs/examples/agent-system.jsonl)和[开发版指南](docs/next.md)。从已安装开发依赖的源码目录运行

```sh
rtk bun run build:agent
rtk proxy node artifacts/agent/scripts/agent.mjs spec
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-session.jsonl
```

`artifacts/orbcraft-agent.tgz` 可单独解压使用，只需 Node 或 Bun。用 `eval` 建立或修改场景，`inspect` 查数值和预览，
`tx` 保存或恢复检查点，`export` 导出带校验值的资产。支持行星、矢量地图和六角格。MP4 另需 FFmpeg。
下方 0.27.0 发布包沿用原接口，以上新入口随开发分支构建。

## 从源码开发

1. 在仓库根目录运行 `bun run deps:full`，再运行 `bun run build:lib`。开发服务器使用 `bun run dev`。
2. 手写脚本、测试和工具使用 TypeScript。Node 命令和静态页面模块在 `runtime/` 下维护，`bun run build:runtime` 会按目录结构生成 `scripts/` 和 `public/packs/` 中的 JavaScript。修改这些入口后重新构建，生成文件无需提交。
3. `bun run check` 严格检查库、示例、构建脚本、运行时入口、全部工具和测试。`tsconfig.tests.json` 包含单测、类型用例和测试夹具，`tsconfig.browser.json` 另行检查浏览器环境。运行 `bun run test:unit` 前先构建库，或用 `bun run test` 一次完成构建和测试。

## 精简安装与独立核心

仅使用物理、轨道、地形算法和原始投影时，在源码目录运行 `bun update --latest --no-save`，再运行 `bun run build:core`。在应用目录用 `bun add /path/to/artifacts/orbcraft-core.tgz` 安装生成的独立包。它没有第三方运行时依赖，入口清单见生成的 `artifacts/core/package.json`。

```ts
import {executionProfile, wrapLongitude} from '@dajiaohuang/orbcraft-core'
import {mollweideRaw} from '@dajiaohuang/orbcraft-core/projections/raw'

const profile = executionProfile('offline')
const xy = mollweideRaw()(wrapLongitude(190) * Math.PI / 180, 0)
```

原始投影以弧度为输入，输出无量纲平面坐标。完整地图、交互和浏览器适配器使用主包。需要完整类型检查、示例、打包或全量测试时运行 `bun run deps:full`。已有精简开发环境也可只运行 `bun run deps:engines` 补装外部引擎。

## 安装 0.50.0

在应用目录下载预构建包。只使用投影、几何或六角网格时无需安装渲染引擎。

```sh
gh release download v0.50.0 --repo WorldOfOrbcraft/orbcraft --pattern '*.tgz'
bun add ./dajiaohuang-orbcraft-0.50.0.tgz
```

## 把经纬度放到画布上

下面的代码不需要 DOM。把它保存为 `map.ts`，运行 `bun map.ts`。视口中心应为 `[480, 270]`，背面点不会得到可绘制的位置。

```ts
import { createProjection, fitZoom, visiblePointProjector } from '@dajiaohuang/orbcraft'

const viewport = { width: 960, height: 540 }
const camera = { longitude: 0, latitude: 0, zoom: fitZoom('orthographic', viewport, 16) }
const projection = createProjection('orthographic', camera, viewport)
const project = visiblePointProjector(projection)
console.log(project([0, 0]), project([180, 0]))
```

点坐标按 `[经度, 纬度]` 排列，东经、北纬为正。移动相机或改变视口后重新构造投影，并用同一帧的投影完成绘制和拾取。

## 选择任务

| 我想做什么 | 从这里开始 |
| --- | --- |
| [坐标、投影与测地](docs/guides/map.md) | `.` · `./projections` · `./projections/catalog` · `./geodesy` · `./geodesy/obliquity` |
| [视口、矢量绘制与标注](docs/guides/interaction.md) | `./view` · `./view/interact` · `./canvas` |
| [内容、出处与检索](docs/guides/content.md) | `./content` · `./content/model` · `./content/days` |
| [区域拓扑与离散网格](docs/guides/geometry.md) | `./content/hex` · `./content/seeds` · `./content/seed-distance` |
| [地理格式与瓦片](docs/guides/formats.md) | `./data` · `./data/geotiff` · `./data/pmtiles` |
| [加载、缓存与并发](docs/guides/loading.md) | `./data/bytes` · `./data/stream` · `./data/cache` |
| [地形与异步栅格](docs/guides/terrain.md) | `./terrain/grid` · `./terrain/martini` · `./terrain` |
| [Three 场景与外部引擎](docs/guides/scene.md) | `./three` · `./three/planet` · `./three/stellar` |
| [React 与图谱](docs/guides/ui.md) | `./react` · `./react/hooks` · `./react/content` |
| [样式、主题与界面组件](docs/styles-0270.md) | `./styles/*` · `./themes` · `./react/ui` · `./react/shell` · `./react/map-ui` |
| [编辑、世界包与模拟](docs/guides/world.md) | `./editor` · `./editor/check` · `./simulation` |
| [刚体、结构与材料](docs/physics-0240.md) | `./physics` |
| [GPU 投影](docs/guides/gpu.md) | `./gpu` · `./native` |
| [星球资产输出](docs/production.md) | `./production` · `./production/node` · `./production/cuda` |
| [构建、站点与测量](docs/guides/tools.md) | `./bundler` · `./site` · `./perf` |

## 从 0.30 升级

0.31.0 新增步进器整段推进与周期存档、按速度的碎裂分布、平衡潮、裂口火球、关系图按词换行和潮汐圆盘点选等选项，默认关闭；设了精度的投影和莫尔韦德也走逐行逆投影，平移更快。详见[版本记录](docs/releases.md)。

## 从 0.29 升级

0.30.0 新增 `./simulation/coastal-wave`，碰撞求解、碎片冷却、两端撕裂、潮汐圆盘、火球光照、日食天光、逐对象色调映射和关系图标签字号下限等新选项默认关闭；ochre 这类自带缓存的调用方平移更快。详见[版本记录](docs/releases.md)。

## 从 0.28 升级

0.29.0 新增 `./terrain/cell-bathymetry` 和 `./data/cell-overlap`，碰撞求解、撞击声音、大气日食阴影、色调映射等新选项默认关闭。弃用的 `createStellarisGeometry` 等三个旧名已移除，改用 `createLocalModel`、`LocalModelRecipe`、`StellarObjectRecipe`。详见[版本记录](docs/releases.md)。

## 从 0.27 升级

0.28.0 新增古地球、太阳系、模拟、无头操作等 40 个入口，地震、碰撞和星球画面更接近物理，栅格平移与内核加载更快。`shake` 改为真实量级，需要可见时改用对数着色；宿主的色调映射会作用到星球材质上。详见[版本记录](docs/releases.md)。

## 从 0.26 升级

0.27.0 把各站重复写的样式和显示组件收进库：`./styles/*`（令牌、页面基础样式、组件外观、五个预设，都在 `@layer oc.*` 中）、`./themes`（地图主题与五个预设）、`./react/ui`、`./react/shell`、`./react/map-ui`、`./react/graph`。作品自己的数据离开库，回到各自站点。下列行为有变化，细节见[版本记录](docs/releases.md)。

- 组件的颜色、边框和间距改为 `oc-*` 类，需要导入 `@dajiaohuang/orbcraft/styles/tokens.css` 和 `components.css` 才有默认外观；类名末尾不再带空格。被翻转的细小环按球面判断缠绕方向；`fromLegacyView` 读取 `bearing`。
- `./worlds/stellaris`、`./worlds/fantasy`、库里托管的 Warcraft、Warhammer、Stellaris 包和 Stellaris 演示已移除。`createStellarisGeometry` 改名 `createLocalModel`，旧名保留到 0.28。

## 从 0.25 升级

0.26.0 新增 `./geodesy/obliquity`（IAU 1976 与 IAU 2006 黄赤交角及黄道、赤道互转）。标注可直接用于 SVG 和无画笔对象的区域，相机可写进 URL，`mountCameraView` 补齐了 `mountMapView` 的回调，站点工具新增 Lighthouse 评分和分步冒烟检查。新选项默认关闭，下列行为有变化，旧行为的开关见[版本记录](docs/releases.md)。

- `projectionReady` 不再带出全部投影的加载器，只列出的投影进入构建。`mountMapView` 的 `onCameraChange` 在输入结束后给的 `inputTime` 是 undefined。手势入口类型放宽为 `Element`。
- 本地服务器随机取端口时避开浏览器禁用端口和 Windows 保留端口段。来源记录有 `short` 时，`formatSourcePointer`、`NameCard`、`EvidenceList` 显示短名。

## 从 0.24 升级

0.25.0 去掉了库测试和工具里所有字节与毫秒上限，`./site` 的体积和性能预算改为只报告（`overBudget: 'error'` 恢复失败）。新入口 `./projections/catalog` 提供 79 个投影的选择表，`./labels` 的 `createMapLabels` 把区域名、点标签和经纬线标签合成一次排版。下列行为有变化，旧行为的开关见[版本记录](docs/releases.md)。

- 手势在指针移动超过 `captureAfter`（默认 5 px）或出现第二个指针时才捕获，单击能到达下层元素，`captureAfter: 0` 恢复旧行为。分瓣投影（Peirce、Berghaus、Gringorten 及断裂投影）不再把碰到极点的区域填成补集。
- `checkNamesOnly` 等 names-only 检查还报告事件、谱系树、句子和属性对象，`allow` 逐项放行。`NameCard` 有 `cites` 时显示出处，`Datings` 默认标记年代冲突。`orbcraft-phone-perf` 的 `precompressedCopy` 已删除，改用 `./bundler` 的 `findPrecompressed`。

## 从 0.23 升级

0.24.0 新增 `./physics`（刚体、关节、连接图分体、结构载荷、材料与稳定场注册表、疲劳、热与能源，Rust/WASM 内核加 TS 回退）和不经构建可直接引用的 `./data/bytes/standalone`。下列行为有变化，旧行为的开关见[版本记录](docs/releases.md)。

- 本地服务器（`serveSite`、`serveVercel`、`serveStatic`）只在确实发送压缩副本时声明 `Content-Encoding`，`encoding: 'declared'` 恢复旧行为。`routePreload` 找不到数据路径时在构建时警告。
- `NameList` 默认显示名称的核对状态，`showVerification={false}` 恢复旧输出。`detailPixels` 在缺测邻点处改用单侧差分，并遵守 `slope: 'east-west'`。已在对跖经线切好的多边形不再重切。

## 从 0.22 升级

0.23.0 把同一概念在不同模块里的多份实现合并为一份，并加上检查防止再分叉。新入口 `./geometry/planar`、`./geometry/simplify`、`./native`、`./terrain/value-noise` 和 `./production/*`。下列行为有变化，旧行为的开关见[版本记录](docs/releases.md)。

- `wrapLongitude` 在主入口和 `./geodesy` 中含义一致。大圆插值在短弧和近对跖点不再退化，绕极多边形在编辑器和标注中取对一侧。
- Canvas 晕渲同时使用东西和南北两个方向的坡度，`slope: 'east-west'` 恢复旧效果。`detailPixels` 需要传入 `radiusM`。Three 球体的地形默认色与 Canvas 一致，都是 `relief`。
- `isGzip` 要求至少 18 字节且以 `1f 8b 08` 开头。`readShapefile` 丢弃面积为零的环。GPU 渲染器默认不保留绘图缓冲，事后截图需传 `preserveDrawingBuffer: true`。

## 从 0.21 升级

- 大量点位用 [`createPointCloud`](docs/guides/interaction.md) 一次更新绘制和命中坐标。源索引保持稳定，隐藏点坐标为 NaN。
- 区域标注用 [`labelAnchors`](docs/guides/interaction.md) 复用完整拓扑上的候选点。改变选址策略时传入新函数。
- 平面六角地图用 [`hexLattice` 与 `hexPartition`](docs/guides/geometry.md)。先约定行列偏移、纵轴和种子顺序，再计算归属。

## 本地开发

**开发版 · 日食观测台**　启动开发服务器后打开 `/orbits.html`。点击「零时刻」，把观测纬度从赤道移到北纬 15°，观察全食转为偏食。点击「近黄昏」，切换球面追踪和分层散射，再从表层切到 200–300 米，比较同一时刻的流向和垂直速度。用 J 反向播放，K 和 L 改变速度。详见[轨道、海洋与天空](docs/guides/orbits.md)。

运行 `bun run deps:latest` 可同时刷新 Bun、Rust 和 Go 的外部依赖并重建 Graph WASM。需要本机已安装 Bun、Rust stable 和 Go。Cargo 锁文件记录原生产物的构建输入，Go 模块文件记录解析结果。

使用最新版 Bun。完整发布包测试还需要 Node 24、Chromium 和 npm registry 访问。

```sh
bun run deps:full
bun run check
bun run dev
```

打开 `/studio.html` 编辑[内容包](https://github.com/WorldOfOrbcraft/orbcraft/blob/eb55853ecfbfb62182e83d5ff930cb84632f3307/public/packs/README.md)，用 `/host.html` 查看宿主组合。外部后端和气态行星分别位于 `/engines.html` 和 `/gas.html`。作品专用的[类别预览已迁回站点](docs/stellaris.md)。

[星球资产输出](docs/production.md)支持在 Studio 预览静帧、录制转台和下载网格。用 `orbcraft-produce` 运行[关键帧示例](docs/examples/production-orbit.json)，一次生成图片、视频、GLB、OBJ、STL、底色贴图和 16 位高程图。

| 要验证的内容 | 命令 |
| --- | --- |
| 首次准备测试浏览器 | `bun run --bun playwright install chromium --only-shell` |
| 构建后运行完整测试 | `bun run test` |
| 已有当前构建 | `bun run test:built`，或单独用 `test:unit`、`test:browser` |
| 修改 Rust 内核 | 地形、模拟与[批处理内核](docs/simulation.md)用 `bun run build:kernels`，图谱用 `bun run build:graph`。同步提交源码、WASM 与摘要。 |

若安装时报 `failed applying patch file`，先用 `bun tools/bun-cache.ts` 检查硬链接缓存。确认损坏后用 `bun tools/bun-cache.ts --fix` 清理受影响副本，再安装。外部宿主另按[兼容步骤](docs/integration-contract.md)处理 iTowns。
