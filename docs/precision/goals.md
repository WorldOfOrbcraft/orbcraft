# Orbcraft 历史目标盘点：实现、测试、剩余与无证据项

核对日期：2026-12-21。分支 `next`，HEAD `f8ddad18`，`package.json` 版本字段 0.50.0，仓库共 634 个提交（`git rev-list --count HEAD`，最早 `6f257161`，2026-11-25）。
范围：本仓库的 `AGENTS.md`、`docs/`、`src/`、`tests/`、`native/`、`tools/`、`git log`，以及 `D:\repo` 下 `solar`、`doomsday`、`evo`、`homo` 的目录与最近提交（只读，未改动）。

## 0. 方法与可信度

- 本次**没有**运行 `bun run check`、单测、浏览器测试、基准或构建，也没有提交或派发任务。“测试”一栏只表示**仓库里存在**对应测试文件或文档记录的结果，不表示本次通过。
- 引用的数字都是文档或提交说明里已有的数字，注明出处；没有在本次复测。
- 没有“100 倍”这类总体加速声明的证据：对 `docs`、`src`、`tools`、`tests` 搜索 `100x`、`100倍`、`100×`，唯一命中是 `docs/shared-content-design.md:311` 里与此无关的像素比例。**本文不写任何 100 倍结论。**
- 依据仓库范围、提交和文档核对。当前实现与复测结果见 [集成说明](README.md)。
- 工作区有大量未提交内容（见 §13）。它们存在于磁盘，不等于已交付。

### 证据等级

| 标记 | 含义 |
| --- | --- |
| 已实现 | 源码或工具存在并被提交 |
| 有测试 | `tests/` 下存在对应文件；是否通过本次未验证 |
| 剩余 | 文档、注释或本文核对时明确写出的缺口 |
| 无证据 | 本仓库、相邻仓库、提交中都找不到，不推断 |

## 1. 总览

| 目标领域 | 实现 | 测试文件 | 剩余或缺口 | 无证据项 |
| --- | --- | --- | --- | --- |
| 模块化架构与分发 | 是（`exports` 子路径、可选依赖、站点套件） | 有 | 未跟踪与未提交工作区；`docs/precision` 提到缺统一精度模式 | 无 |
| 渲染后端 | 是 | 有 | 多项为有损·无界的显示路径，见 `render.md` | 无 |
| 地形 | 是 | 有 | 立方球细节层次误差无数值界 | 无 |
| 测地、投影 | 是 | 有 | 行逆变换 24 个方案没有逐位说明 | 无 |
| 数据与数据包 | 是 | 有 | 古地理与太阳系数据包仍为未跟踪 | 无 |
| 代理与无头 | 是 | 有 | 未在本次实跑 | 无 |
| 编辑 | 是 | 有 | 无 | 无 |
| 撞击真实度 | 是，持续推进 | 有 | 大规模实测、CUDA 路径未提交 | 无 |
| 气候 | 是（通用实验室，未跟踪） | 有（未跟踪） | 化学、三维环流、盐度均未解 | 无 |
| 行星与恒星范围 | 是 | 有 | `universe` 的银河与恒星系均为示意 | 无 |
| Solar 沙盒与参考系 | 部分（库侧） | 有 | Solar 站点本身在另一仓库，有未提交修改 | 沙盒产品形态无仓库证据 |
| Evo、Homo、Doomsday | 站点在相邻仓库 | 本仓库只有契约与升级提交 | 各站点状态需读各自仓库 | 无 |
| Steam 与移动 | 仅 Solar、Doomsday、Evo 仓库有外壳 | 见 §10 | 本库没有外壳 | **本库无 Steam 证据** |
| UI 与 Skydive | UI 套件有 | 有 | 无 | **“Skydive”任何位置均无证据** |
| 测试与性能 | 是 | 540 个单测文件、40 个浏览器规格 | 部分基线未复测 | 无 |

## 2. 模块化与可组合架构

**目标出处**：`AGENTS.md`“Keep core independent of React, application databases and Earth datasets”；“模块化、可组合渲染后端”。

**已实现**
- `src/` 按领域分层：`core`、`geodesy`、`geometry`、`projections`、`view`、`labels`、`overlays`、`render`、`raster`、`three`、`gpu`、`native`、`terrain`、`data`、`adapters`、`integrations`、`server`、`editor`、`worlds`、`content`、`graph`、`physics`、`simulation`、`procedural`、`react`、`styles`、`guides`、`site`、`production`、`agent`、`bundler`、`perf`、`solar`、`universe`、`paleo`。
- 公共入口以 `package.json` `exports` 子路径提供，例如 `./data/source-link`、`./paleo/atlas`、`./terrain/epochs`、`./universe/*`。0.51 说明称新增 11 个子路径且已有文件“一个字节都没有改动”（`docs/release-notes/0.51-universe.md`）。
- 0.47–0.48 提交围绕模块图与摇树：`per-export rolldown scan`（`c13cd94e`）、`every documented extension point can be undone, and each has a test`（`2b713b51`）。
- 0.50 把 `WorkerRpc` 下沉到 `core`，让数据与地形能在 Worker 运行（`101f2238`）。

**有测试**：`modularity-0370`、`modularity-0380`、`module-graph-0350`、`modules`、`package-layout`、`consumer-duplicates`、`extending-0480`、`bundler-*`、各 `shaking-*`（按版本与领域命名）。

**剩余**
- 精度与路径开关没有统一的“实时/离线”模式（`docs/precision/simulation.md` 结论 4、`waves.md` 缺口 3）。
- 工作区里新增的 `src/simulation/*Climate*.ts`、`*Precise.ts` 尚无公共入口。`package.json` 有未提交修改，是否已为其添加导出，本次**未核对**。

## 3. 渲染（全部后端）

**已实现**
- 多后端：CPU 栅格（`src/raster`）、Canvas、SVG（`planetSvg.ts`、`orbitSvg.ts`、`reliefSvg.ts`）、WebGL2（`src/gpu`）、WebGPU（`webgpu.ts`）、three.js（`src/three`）、Rust/WASM 内核（`native/compute`）、CUDA（`native/cuda`）、wgpu（`native/wgpu`）。
- 写实着色：0.49 的 `./gpu/realism`，按特性拆分编译（`5d4ee6e8`），`realismPrograms: 'single'` 恢复旧程序。
- 精度清单见 `docs/precision/render.md`，其中 18 项降精度优化各有控制项与默认值；CPU、WebGL2、WebGPU 光照帧在 2/255 内（引自提交说明，非本次复测）。

**有测试**：`render-0290`、`render-0300`、`render-0490`、`render-0500`、`render-realism`、`gpu-*`、`disc-*-webgl`（多个）、`production-wgpu-0230`、`production-cuda`；浏览器规格 `render-0490.spec.ts`、`terrain-gpu.spec.ts`；`tests/realism/` 下 `audit*.ts`、`canvas-0500.ts`、`link-0500.ts`。

**剩余**
- `render.md` 标为“有损·无界”的项：栅格 Worker 平移预览（第 7 项）、立方球细节层次（第 11 项）。
- WebGPU、CUDA、wgpu 不使用紧凑顶点；`gpuVertices.ts` 首行注释与实际引用不符（`render.md` 第 9 项）。
- 本次未验证真机性能。

## 4. 地形

**已实现**：`src/terrain`（流式地形、屏幕误差 LOD、RTIN、立方球、hillshade 的 TS 与 WASM 版本、量化网格解码、地形 RGBA 编码）、`./terrain/*` 子路径、`./universe` 的行星细节层次（`c51b06cd`）。

**有测试**：`cell-window`、`cell-bathymetry`、`contours-0400`、`hydrology-0440`、`martini.d.ts` 相关、`perf-0430`；浏览器 `terrain-streaming-0490.spec.ts`、`terrain-style-028.spec.ts`。

**剩余**
- 立方球细节层次的高度误差无数值界；块数上限是硬预算（`render.md` 第 11 项）。
- 面片只有高程和单一反照率，**没有分块影像**；大气只用单次散射（`0.51-universe.md` 限制）。
- hillshade 已有 [f64 分带与误差测试](hillshade.md)，原生和 GPU 内核仍为 f32。

## 5. 测地与投影

**已实现**：`src/geodesy`（含三轴椭球 `geodesy-triaxial-*`）、`src/projections`（0.49 称 31 种投影、可分行逆变换，`b48844a6`）、椭球多边形、恒向线、Krüger TM/UTM、Tissot 指示线与变形网格（`e0f349a2`、`3610d9b3`）、行星半径显式（`AGENTS.md`）。

**有测试**：`geodesy`、`geodesy-0490`、`geodesy-locate-0160`、`geodesy-triaxial-0158/0159`、`proj-*`、`projections`、`projected-rows`、`raster-inverse-0400/0410`、`distortion-0490`、`frame-*`。

**剩余**
- 近似逆变换 `inverse: 'fast'` 默认关闭，误差界来自提交说明（实测 4.4e-11 度），未在本次复测。
- `b48844a6` 的 24 个行方案没有逐位或误差说明（`render.md` 第 5 项）。
- d3 重采样精度默认 0.5 像素，库内没有把它与像素误差关联的测量。

## 6. 数据、数据包与内容

**已实现**：`src/data`（GeoTIFF、PMTiles、MVT、Shapefile、TopoJSON、3D Tiles、COG、quantized-mesh 解码、星表流式解码）、`src/content`（区域拓扑简化、二进制编码、检索）、`src/solar` 与 `src/paleo`（数据归一）、`tools/packs`、`tools/paleo`。精度清单见 `docs/precision/data.md`。

**有测试**：`data-*` 系列（`data-028-optional`、`data-mvt`、`data-shapefile-0160`、`data-terrain-tiles`、`data-0500`）、`content-*`、`paleo-*`、`sbdb-identity`、`provenance-0490`、`record-encoding-0159`。

**剩余**
- `public/packs/paleo/*`、`public/packs/solar/{small-bodies,states,surfaces,moon-elements}` 和 `sbdb/identity.*` 在 `git status` 中为**未跟踪**。生成它们的 `tools/paleo/*` 已提交（`d41c778c`）。
- `data.md` 未检查 `src/integrations`、`src/server`、`src/adapters` 的降精度点，并写明 `native/graph` 只确认没有 `f32`。
- 数据包不入包：`AGENTS.md` 要求共享库不存作品专有内容；本次不核对各站点包的许可。

## 7. 代理、无头与生产管线

**已实现**：`src/agent`（21 个文件：`session`、`spec`、`cli`、`mcp`、`unity`、`unreal`、`video`、`storyboard` 等）、`src/production`（相机、序列、海报、SVG/PDF 地图、glTF、位移、视频编码、`orbcraft-run/1` 批处理，`848dbaf7`、`5321c668`）、`bun run build:agent`。`AGENTS.md` 写明五个操作与 `batch`。

**注意**：`docs/next.md` 仍写“协议只提供 `eval`、`inspect`、`tx`、`export`”，而 `AGENTS.md` 写“五个操作”。这是文档间不一致，本次**未核对 `spec.ts` 的实际操作数**。

**有测试**：`agent-*` 系列 20 余个、`production-*`、`capture-webm`。

**剩余**：Unity、Unreal 导出（`agent-unity`、`agent-unreal`）的真实引擎导入无证据；实机视频编码依赖外部 ffmpeg（`src/production/ffmpeg.ts`），本次未验证。

## 8. 编辑

**已实现**：`src/editor`（模型、历史、笔刷、区域编辑、包差异与合并 `pack-diff`、验证、投影与球面平面编辑；0.49 `837cfd80`）。

**有测试**：`editing`、`editing-plane`、`editor-history`、`editor-model-0490`、`region-edits-0490`、`pack-diff-0490`、`pack-diff-cli-0490`；浏览器 `editing.spec.ts`。

**剩余**：无已记录缺口。保存回读、撤销与证据保留的覆盖范围未逐项核对。

## 9. 撞击真实度、气候与物理

### 撞击

**已实现**：`src/physics/impact/` 约 30 个模块（状态方程、塑性、断裂记忆、孔隙、相变、辐射扩散、SPH 三维、四面体力学、树引力、残骸分析、离线键合粒子），最近提交为 `1161ac9e`、`b20f126e`、`f8ddad18`。0.50 把撞击海洋、地震、气溶胶、三箱气候从 Doomsday 搬入库（`487b0165`），说明称与游戏原结果在同输入下相差小于 7.1×10⁻¹⁵。

**有测试**：`impact-*` 约 50 个文件（含 `impact-sph3`、`impact-tetra`、`impact-treeGravity`、`offline-impact`、`impact-replay-core`）。`tests/unit/sph3-perf.test.ts` 为未跟踪。浏览器 `impact-runtime.spec.ts`。

**剩余**
- `tests/unit/offline-impact.test.ts`、`src/physics/impact/{offline,sph3,treeGravity}.ts` 有未提交修改。
- `native/impact-cuda` 为未跟踪，**历史里没有它**（`simulation.md` 结论 4）。`tools/benchmark-sph3.ts` 同为未跟踪。
- 本次未运行任何撞击基准，因此没有速度提升数字可引用。
- Doomsday 仓库 HEAD `879bced` 称“Carry directional impact damage through collisions…”。它是另一仓库的工作，本库无法证明其与此处实现的对应程度。

### 气候

**已实现（均为未跟踪）**：`src/simulation/{planetClimate,climateSystem,climateChemistry,climateScenarios,climateTransport,climateGlobe,giantClimate,stellarClimate}.ts`；文档 `docs/climate/{README,chemistry,globe,scenarios,stars}.md`；`tools/build-climate-lab.ts`、`tools/climate-lab.js`；`native/climate-batch`。此前已提交的是 `native/compute/climate.rs`（`6f375d38`）、0.50 的三箱气候与 `impact-climate`。

**有测试（均为未跟踪）**：`climate-chemistry`、`climate-globe`、`climate-scenarios`、`climate-system`、`giant-climate`、`planet-climate`、`stellar-climate`、`tests/browser/climate-lab.spec.ts`。`planet-climate` 一条在已跟踪文件中已存在于清单，但内容本次未读。

**剩余**
- 文档自述：无三维动量、盐度环流与湍流；单一挥发物没有甲烷乙烷混合相图；旋转星斑不含磁流体发电机；实验室内的恒星与巨星是简化模型，不等于三维内部演化（`docs/climate/README.md`“证据边界”）。
- 古代冰期成因、动物与化石分布“不能凭情景输出判断”（同文件）。
- `docs/climate/giants.md` 在 README 中被链接，但 `docs/climate/` 下只有 5 个文件，**没有 `giants.md`**。

### 精度分层

`docs/precision/{data,render,simulation,waves}.md` 把“降精度优化”列为清单，目标是保留离线最高精度路径并让差别可查。`shallowWaterPrecise.ts`、`seismicPrecise.ts`（未跟踪）是 Float64 离线路径，`precision-waves.test.ts` 是对应测试（未跟踪，本次未运行）。

## 10. 行星与恒星范围、Solar 沙盒、参考系

**已实现（库侧）**
- 行星与小天体：`src/solar`（目录、历元表 2020–2031、密切根数 `d0a79788`、环、表面）、`src/simulation`（`kepler`、`orbits`、`orbitalFrame` 等）、`src/worlds`。
- 参考系：`docs` 有 `frames-0154`、`frames-core-0155`、`frames-more-0155`；`tests/unit` 有 `frame-*`、`orbital-frame`；`src/universe/frames.ts` 含 ICRS 与银道坐标换算（`0.51-universe.md`）。
- 恒星与宇宙尺度：`src/universe`（`camera`、`photometry`、`catalog`、`galaxy`、`systems`、`tiers`、`precision`），0.51 的帧时间只在 RTX 5070 Ti（D3D11）与 SwiftShader 上测过。
- 气候的恒星结构：`stellarClimate.ts`、`docs/climate/stars.md`（未跟踪）。

**有测试**：`tests/universe/measure-0510.ts`，`tests/unit/` 的 `orbits`、`orbital-*`、`bodies-*`、`polar-coverage`、`earth-lighting`。浏览器 `orbits.spec.ts`。

**剩余**
- 银河、恒星系与行星抽样均为**示意**，返回对象带 `illustrative: true`；库中无附带星表，测试用的三个小星表是合成数据。
- Gaia 的 BP−RP 到 B−V 不内置。
- “Solar 沙盒”：`D:\repo\solar` 的 `ROADMAP.md` 描述的是 Go 后端加 Web/Android/iOS 三端的太阳系图册，提到 N 体积分“outside scope”。**未找到“沙盒”形态的目标文件。**本文不推断 Solar 与沙盒的关系，只记录：库侧有轨道、历元、参考系与宇宙尺度相机；产品侧见 Solar 仓库。
- Solar 仓库 `main`，HEAD `676f69b`（2026-11-29），工作区有多个已修改文件。**本次未读其内容**，其升级到最新 Orbcraft 的状态无证据。

## 11. Evo、Homo、Doomsday

`AGENTS.md` 规定：“Changes to Homo/Evo/Solar require reconciling their active writer and work first”。本次**未改动**这些仓库。

| 仓库 | 当前分支与 HEAD（只读） | 工作区 | 与本库关系 |
| --- | --- | --- | --- |
| `homo` | `64e28c3`（2026-12-20）“Upgrade orbcraft to 0.50.0” | 4 个条目 | 已追到 0.50.0 |
| `evo` | `main` `a521e67bce22`（2026-11-25） | `git status -s` 行数 528478，来源未查（可能为未跟踪的大目录） | 提交停在 11-25，**未见升级到当前库版本的证据** |
| `doomsday` | `main` `879bced`（2026-12-20） | 11 个条目 | 有 `desktop/`、`mobile/`、`release/`；其 `AGENTS.md` 要求不打包调试凭据与 Steam 账号信息 |
| `solar` | `main` `676f69b`（2026-11-29） | 25 个条目 | 见 §10 |



## 12. Steam、移动与 UI（含 Skydive）

**Steam 与移动**
- 本库：0.51 说明写“Solar 正在做成可以从地面一直飞到河外的探索器，目标是手机和 Steam 桌面”，并提供四档设备预设 `src/universe/tiers.ts`。`phone` 档数字“是在台式机上跑手机预设，不代表真实手机”。**本库没有 Steam、Capacitor、Tauri、Electron 外壳**（`git grep` 无命中）。
- Solar 仓库：`android/` 工程存在，`MOBILE.md` 说明 Android 与 iOS 是独立原生项目、不用 Capacitor，当前只做“当前状态瓦片”这一垂直切片。物理真机与签名发布均未验证。
- Doomsday 仓库：`desktop/`、`mobile/{android,ios}`、`release/Doomsday-0.1.0-win-x64-*.zip` 存在。zip 是否经过 Steam 流程，**无证据**。
- Evo 仓库：`android/`、`ios/` 与 `capacitor.config.ts` 存在，本次未读其状态。
- Solar 有原生工程。本次未验证 Steam 分发。

**UI**
- 已实现：`src/react`、`src/styles`、`src/site`、`src/guides`；0.49 的“accessible shared UI kit, a11y audit and site-kit checks”（`39162dff`）。
- 有测试：`a11y-0490x`、`a11y-tokens-0490`、`shaking-*-ui`、`ui-0270.spec.ts`、`ui-0490.spec.ts`、`tests/perf/{site-a11y-0490,ui-sizes-0490}.ts`。
- Skydive 桌面验收尚未复测。

## 13. 测试与性能

**已实现**
- `bun run check` 串联类型检查（五个 tsconfig）、`check-duplicates`、`lint/planar`（`package.json`）。
- 540 个单测文件（`tests/unit`）、40 个浏览器规格（`tests/browser`），另有 `tests/{bench,perf,realism,universe,fixtures}`。
- 性能文档：`docs/perf-0270.md`、`perf-0280.md`、`terrain-perf-0290/0300.md`、`agent-028-perf.md`；基准工具 `tools/benchmark-*.ts`（`benchmark-sph3.ts`、`benchmark-sun.ts` 未跟踪）。
- `AGENTS.md` 要求性能结论附同输入基线与校验，并分开说明模拟、软件光栅、实机和未测路径。

**剩余与限制**
- 本次一次也没跑，所以没有“当前通过”的声明。
- 实机性能证据仅有 RTX 5070 Ti（D3D11）与 SwiftShader（0.51 说明）。手机与 Steam Deck 等无。
- 性能回归规则见 docs/nobudget-0250.md。
- 没有总体 100 倍加速的任何仓库证据，见 §0。

## 14. 未提交与未跟踪的工作（来自本次 `git status` 快照）

已修改：`.gitignore`、`package.json`、`src/physics/impact/{offline,sph3,treeGravity}.ts`、`tests/browser/package.spec.ts`、`tests/unit/offline-impact.test.ts`。

未跟踪：`docs/climate/`、`docs/precision/`、`native/climate-batch/`、`native/impact-cuda/`、`public/packs/paleo/*`、`public/packs/solar/{moon-elements,small-bodies,states,surfaces}`、`public/packs/solar/sbdb/identity.{json,py}` 与 `__pycache__`、`src/simulation/{climate*,giantClimate,planetClimate,seismicPrecise,shallowWaterPrecise,stellarClimate}.ts`、对应单测、`tests/browser/climate-lab.spec.ts`、`tools/{benchmark-sph3,benchmark-sun,build-climate-lab}.ts`、`tools/climate-lab.js`。

这些在提交前不应被当作已交付。`public/packs/solar/sbdb/__pycache__/` 看起来是生成缓存，是否应加入忽略规则本次**未判断**。
