# 渲染路径精度清单：历史降精度优化与离线最优精度 / 实时性能路径

核查基点：分支 `next`，工作区快照 2026-12-21，HEAD 为 `f8ddad18`。所有提交号均用 `git show` / `git cat-file` 在本仓库核实存在。
范围：`src/{render,raster,terrain,view,geometry,projections,labels,three,gpu}`，以及 `src/production`、`src/universe`、`src/overlays/regions.ts` 中与渲染精度直接相关的部分，和 `native/{compute,cuda,wgpu}`。

本文只记录读到的代码、提交信息和注释里写明的事实。没有在本次核查中重新运行的测量，一律标成「引自提交说明」。没有找到证据的地方，写成「未知」或「缺口」。

## 0. 分类约定

| 标记 | 含义 |
| --- | --- |
| 无损 | 输出与参考实现逐位相同，或有逐位相同的测试。 |
| 有界 | 输出与参考实现有差别，代码或提交说明给出了数值界。 |
| 有损·无界 | 降了精度，仓库里没有找到误差界。 |
| 示意 | 行为只用于交互预览，静止后回到源数据。 |

默认路径指不加任何选项的行为。

## 1. 历史降精度优化总表

| # | 优化 | 提交 | 源码位置 | 控制项 | 默认 | 分类 | 误差 / 界 | 离线最优路径 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 交互期几何简化（Douglas–Peucker） | 创建于 `15e68724`（2026-11-25）。改成球面测距的是 `740d3e41`（2026-12-17）。 | `src/geometry/mapDisplayDetail.ts`、`src/geometry/simplify.ts`，调用点 `src/render/geometry.ts:104`、`src/render/vectors.ts:50` | `paintMapGeometry` / `drawVectors` 的 `previewZoom` 参数：`null` 画源几何，数字则取 `mapDisplayDetail(geometry, zoom)`。 | 由调用方传入。库内没有调用方把它设成非 null（见 §5） | 有界·示意 | 容差 `360/(256·2^ceil(zoom))` 度（源码）。包围盒小于容差的小多边形会整块丢掉。环的球面面积类别被简化翻转时，保留源环。 | 传 `previewZoom: null`。注释写明「full source detail returns when interaction ends」。源数据不被改（缓存在 WeakMap，返回新对象）。 |
| 2 | 区域层多级细节 | 文件创建于 `968c234b`（2026-12-07，Release 0.12.0）。逐级细节机制的演变未逐提交核对。 | `src/overlays/regions.ts:298-303, 523, 703, 765`，`src/content/detailRank.ts` | `detail`（排名或容差表）、`pixelTolerance`（设备像素，默认 0.5） | 没传 `detail` 时每个缩放级都画源几何；传了则 `pixelTolerance=0.5` | 有界 | 每级最多多出 `pixelTolerance` 个设备像素的误差（接口注释，`regions.ts:303`）。级 0 等于源几何：`detailRank.ts:241` 把 `tolerances` 构造成 `[0, ...正数]`，`rankTopologyWith` 拒绝非正容差（`detailRank.ts:61`），`walk` 在 `level` 为 0 时 `rank = null`，不丢点（`regions.ts:564`）。 | 不传 `detail`（`levelFor` 直接返回 0，不触发排名计算），或 `pixelTolerance: 0`。两者输出相同，核对见 §3.1。`pixelTolerance` 为负数会抛 `RangeError`（`regions.ts:524`）。 |
| 3 | d3 投影重采样精度 | `52f30a90`（2026-12-19，0.35）只把已有手工设置收进库；默认值来自 `src/core/projection.ts:159` | `src/core/precision.ts`，`src/view/mapCameras.ts:17-48`，`src/view/projectionCameras.ts:25-82`，`src/core/projection.ts:159` | `createProjection` 固定 `.precision(.5)`。`mapCameras(kind,{precision})`、`projectionCameras({precision})` 可改。`withPrecision(projection, p, draw)` 用于单次绘制。 | 0.5 像素 | 有界 | d3 的含义：线段偏离真曲线超过该像素距离时才细分。0 关闭重采样。库内没有测量把精度和像素误差关联起来。 | `precision` 设 0 或更小值。未知：没有找到「精度越小越贴近真球面」的库内测试，这一条出自 d3 的定义。 |
| 4 | 近似像素逆变换 `inverse: 'fast'` | `6ce793ef`（2026-12-20，0.40）。拆成独立模块是 `dc977bd5`（0.41）。 | `src/terrain/fastInverse.ts`，`src/terrain/projectedPixels.ts:37-61`，`src/terrain/projectedRows.ts`，`src/terrain/render.ts` 的 `TerrainFrame.inverse` | `inverse: 'exact' \| 'fast' \| PixelInverseMethod`。`'fast'` 需要先 `registerFastInverse(fastInverse)`，否则按 exact 画，并在开发模式警告一次（`projectedPixels.ts:54-57`）。 | `'exact'`，与 `projection.invert` 逐位一致（`projectedPixels.ts` 注释） | 有界 | 提交说明：在精确逆变换 1e-9 度、1e-8 像素以内，实测 4.4e-11 度、7e-10 像素。`fastInverse.ts` 注释：自带 atan2 表在 2e-15 rad 内，抽样 4·10⁶ 个参数。切成瓣的地图在 `dc977bd5` 中给出与精确逆变换相同的 double，误差界为 0。 | 不传 `inverse`，或传 `'exact'`。 |
| 5 | 行式逆变换（row-wise inverse） | `09806b9c`（0.30）、`1e7951a4`（0.31）、`b48844a6`（0.49） | `src/terrain/projectedRows.ts`，`src/projections/rowInverse.ts`，`src/projections/builtInViews.ts` | 自动选用；没有对外的开关（本次没有找到） | 在可用时启用 | 无损（按提交说明） | `09806b9c`：bytes unchanged。`1e7951a4`：Mollweide 行逆变换 byte-identical，每行用 1e-3 像素的前向检查决定是否退回通用路径。`b48844a6` 的 24 个行方案没有给出逐位或误差说明，未知。 | 任何路径都不会因它降精度，无需切换。 |
| 6 | 标签增量布局 | `ff697087`（2026-12-11，lib-labels-0190）；`038bb29f` 加 markers 和统一帧 | `src/labels/cache.ts`，`src/labels/layout.ts` | `createLabelLayoutCache` 的 `interaction.mode`：`full`、`incremental`、`sticky`；`skip`、`every` | 缓存默认 `incremental`。`layoutLabels` 本身等于 full | 示意（静止时为 full） | 缓存文档：静止时 = `layoutLabels`；平移中只重排变化或新增的请求，沿用上次的候选。`sticky` 沿用候选下标。没有量化标签位置偏差的数值，未知。 | 静止状态下的 `full`。 |
| 7 | 栅格 Worker 平移预览 | `a2dde6b8`（Worker 栅格） | `src/raster/index.ts:137-153`（`paint`） | `paint(ctx, camera)` 对平面相机把旧位图按 `2^Δzoom` 缩放平移 | 由调用方选用 | 有损·无界·示意 | 把旧位图缩放，没有重采样。没有找到误差界。 | 调用 `render(request)` 重新栅格。 |
| 8 | GLSL 逆投影（float32） | `3d270a70`（2026-12-11） | `src/gpu/shader.ts`，`src/gpu/by-id/*`，`docs/glsl-0158.md` | 按投影 id 按需加载 `loadGlslInverse` | 按需 | 有界 | 提交说明：Chromium + SwiftShader（float32）对 d3 逐像素，最大误差 0.13–0.96 像素（缩放 0..14，Mercator 85° 处 0.96，其余 ≤0.52）。Equal Earth 4 步 Newton，Natural Earth 6 步，在 double 下误差 ≤4.4e-16 与 4.8e-11。 | CPU 路径：`mapPixelGrid`（`src/gpu/mapGrid.ts`）。它在 9² 格点上与 `projection.invert` 比较，超过 `GRID_TOLERANCE_DEGREES = 1e-9`（`mapGrid.ts:49`）就退回逐像素 `projection.invert`，并把原因写进 `fallback`。 |
| 9 | 紧凑顶点（snorm16 + 八面体法线 + uint16 索引） | `f265b2fc`（2026-12-15）。文件创建于 `d41c778c` | `src/production/gpuVertices.ts` | `createGpuRenderer(canvas, scene, {vertices: 'compact' | 'float'})`（`src/production/gpu.ts:72`）。只有浏览器 WebGL2 路径有此选项；WebGPU（`webgpu.ts`）、CUDA、wgpu 不用 `gpuVertices.ts`（`rg gpuVertices` 只命中 `gpu.ts` 与 `tests/unit/gpu-light-0230.spec.ts`）。`native/` 下没有紧凑顶点实现。 | 关闭，保持 float（提交说明：packing 的上传时间比省下的多） | 有界 | 提交说明与 `docs/gpu-0230.md:61` 一致，并有单测：位置 ≤ extent/65534 + 1e-6（`gpu-light-0230.spec.ts:66`），法线 <0.005°（2 万方向，同文件 `:55`）。显存减 21.6–45.1%。像素：浏览器测试把 `float` 与 `compact` 两种布局都对 CPU 帧比较，`overFraction ≤ 0.001`（`tests/browser/production.spec.ts:48,89`）。 | `vertices: 'float'`（默认）。源 surface 不被修改（`gpuVertices.ts:6`，单测 `gpu-light-0230.spec.ts:68` 比对）。注意 `gpuVertices.ts` 首行注释写「shared by WebGL2 and WebGPU」，与实际引用不符：WebGPU 走 `webgpuShaders.ts` 的 `surfaceInputs`。 |
| 10 | 宇宙尺度相机的 float32 处理 | `c51b06cd`（2026-12-20，0.51） | `src/universe/precision.ts`，`src/universe/camera.ts`，`src/three/universe.ts`，`src/gpu/universe/*` | 浮动原点；float64 位置拆成 high/low 两个 float32，着色器里相对眼点相减 | 随 `./universe` 子路径启用 | 有界 | `precision.ts` 注释：保留约 2⁻⁴⁸ 的相对精度，1 au 处约 0.5 mm。着色器端的实测未在本次核查中找到。 | 距离眼点近的物体保持高精度，远处按 2⁻⁴⁸·距离衰减。没有「全 float64 渲染」的路径。 |
| 11 | 立方球 LOD | `c51b06cd` | `src/terrain/cubeSphere.ts`，`src/terrain/lod.ts:11`（`selectCubeLod`） | `selectCubeLod(camera, viewportHeight, maxLevel=6, maxChunks=96, targetPixels=190)` | `maxLevel` 6、`maxChunks` 96、`targetPixels` 190 | 有损·无界 | `selectCubeLod` 的默认上限是硬性块数预算。`cubeSphere.ts` 用屏幕空间误差细分（注释），裙边防裂缝。没有给出高度误差的数值界，未知。 | 把 `maxLevel`、`maxChunks` 调大。上限是否足以逼近源数据，未知。 |
| 12 | 流式地形屏幕误差 LOD | `36d5bbd5`（2026-12-20，0.49）；`6f9a147e` 加每数据集几何误差 | `src/terrain/streaming.ts:103-232` | `maxScreenError`（默认 2）、`maxTiles`（默认 256）、`horizonCulling`（默认 true）、`geometricError`、`minLevel`、`maxLevel`（默认 18） | 如左 | 有界·受预算限制 | 返回值带 `budgetLimited`，说明 `maxTiles` 是否挡住了本该有的细分（`streaming.ts:137, 227`）。屏幕误差 ρ 以像素计。 | 提高 `maxTiles`，降低 `maxScreenError`。上限由 `maxLevel` 和数据本身的最细级决定。 |
| 13 | RTIN 自适应网格 | 三段历史，均由 `git log --follow` 核实：`15e68724`（2026-11-25）创建，调用 `@mapbox/martini` 的 `createTile(values).getMesh(maxErrorM)`；`6f375d38`（2026-12-14）改为 Rust/WASM（`native/compute/mesh.rs`）；`3c13304d`（2026-12-20，0.43）改为 TypeScript 移植，提交说明写明体积 13.9 kB → 0.7 kB gzip，输出与 Rust 内核相同 | `src/terrain/martini.ts:8` | `adaptiveTerrainMesh(values, gridSize, maxErrorM)` | `maxErrorM ?? 0` | `maxErrorM=0` 时无简化（`limit = maxErrorM ?? 0`，`martini.ts:10`；分裂条件 `errors > limit`，误差为 0 的中点不分裂，所以等于 0 时只在平坦处合并，不是逐样本全分辨率）；大于 0 有界 | 误差以高度采样的单位计；中点误差按 f32 取整（`Math.fround`，`martini.ts:17`），与 `native/compute/mesh.rs` 一致。`tests/unit/perf-0430.spec.ts:198` 对随机与特殊高度比对 Rust 内核。注意：这是 RTIN 对 Mapbox 原算法的移植，历史上没有与 `@mapbox/martini` 当年的输出做过本仓库内的逐位对照（未知）。 | `maxErrorM = 0`；若要保留每个采样点，不要用 `adaptiveTerrainMesh`，直接用规则网格（见 §3.1）。 |
| 14 | 光栅 hillshade 的 float32 | `a303d9bb`（2026-12-20，0.45） | `src/terrain/hillshadeGridF32.ts`，`src/terrain/shade.ts:11`，`native/compute/hillshade.rs` | 无开关 | 总是 float32 | 无损（对 Rust 参考）；对 float64 参考是有损·未量化 | 提交说明：TS 端口与 Rust 内核逐位相同（bit-exact）。输出本身是 Float32Array（`shade.ts:10-14`）。与 float64 的差别没有找到测量，未知。 | 无。没有 float64 hillshade 路径。 |
| 15 | WASM SIMD 表面合成 | `09806b9c`（0.30） | `native/build.ts`，`src/terrain/surface.ts:104-105` | 没有 SIMD 时自动退回 TypeScript 流式画家 | SIMD 可用时启用 | 无损（按提交说明） | 提交说明：与 0.29 内核和 TS 画家逐位相同，已做 fuzz，Chromium 中也测过。 | 退回的 TS 画家。 |
| 16 | 终端 CPU hillshade 与 WASM 的一致性 | 注释出自 `src/terrain/render.ts:30-33` | `tests/unit/raster-contract.spec.ts:116-143`（Rust 与 TS hillshade 差 ≤1 字节） | `backend: 'auto' \| 'wasm' \| 'ts'` | 有 WebAssembly 时用 WASM | 有界 | 注释写明「equal within one byte」，单测断言 `toBeLessThanOrEqual(1)`。 | 水下 hillshade 总是走 TS，指定 `'wasm'` 会抛错（`src/terrain/render.ts` 的 `terrainShader`）。 |
| 17 | GPU 光照与 CPU/WebGL2/WebGPU 对照 | `f265b2fc` | `src/production/light.ts`，`src/production/gpu.ts`，`src/production/webgpu.ts` | 后端选择 | 见 §3 | 有界 | 提交说明：CPU、WebGL2、WebGPU 帧在 2/255 内（无 MSAA；行星像素超过 2/255 的比例为 0%；整帧背景之外 1 个边缘像素）。 | CPU 路径。 |
| 18 | 物理程序按特征编译 | `5d4ee6e8`（2026-12-20） | `src/gpu/realism/*`，`src/gpu/programGate.ts` | `realismPrograms: 'single'` 恢复 0.49 的程序，逐字节相同 | 按特征（air、ocean、night、clouds）掩码编译 | 无损（按提交说明） | 提交说明：D3D11 和 SwiftShader 在六个场景下像素哈希相同。 | `realismPrograms: 'single'`。 |
| 19 | 帧预算 | `5d4ee6e8` | `src/render/canvas.ts`、`src/render/frameScheduler.ts` | `drawPlanetsCanvas` 与 `planetFallbackSamples` 共用帧预算；`rasterPlanetDisc`、`planPlanetRaster` 公开；`ImageData` 池 8 MB 上限 | 如左 | 有损·未量化 | 提交说明没有给回退采样密度与全精度之间的误差，未知。 | 直接调用 `rasterPlanetDisc`，采样数量按需要给足。预算上限的行为本次没有核对。 |

## 2. 实时路径（交互）

以下是在交互里降精度换速度的路径，分三类。

### 2.1 保持输出不变的加速（无损）

- 行式逆变换、`exactRun` 与瓣逆变换：见表中 #4、#5。`dc977bd5` 说明对按瓣切开的地图，每个像素给出与精确逆变换相同的 double。
- WASM SIMD 合成：#15。
- hillshade 与 diffuse 的 TS 端口：`a303d9bb`，对 Rust 内核逐位相同。
- 标签缓存在静止帧等于 `layoutLabels`：#6。
- 图形程序按特征编译：#18。

### 2.2 有数值界的降精度

- `inverse: 'fast'`：#4，1e-9 度。
- GLSL 逆投影：#8，最大 0.96 像素。
- 紧凑顶点：#9，位置在 extent/65534 内。
- 相机的 high/low：#10。
- 流式 LOD：#12，受 `maxScreenError` 控制。

### 2.3 无界或未量化的降精度

- 立方球 LOD 的块数上限：#11。
- Worker 平移预览的位图缩放：#7。
- 标签增量布局的位置偏差：#6。
- 帧预算的回退采样：#19。

## 3. 离线最优精度路径

| 路径 | 提交 | 位置 | 精度事实 | 局限 |
| --- | --- | --- | --- | --- |
| Rust/WASM CPU 生产路径 | 历史较早，见 `src/production/kernel.ts` | `src/production/render.ts`、`kernel.ts`、`native/compute` | 内核输出 Float32Array（`kernel.ts:42-43`、`render.ts:33-34`）。它是 CUDA 的比对基准（`1d7c30c3`）。 | 顶点位置是 float32，不是 float64。 |
| CUDA + NVENC | `1d7c30c3`（2026-12-15） | `src/production/cuda.ts`、`cudaContract.ts`、`native/cuda` | 提交说明：surface、位置、法线、颜色、索引、圆盘像素对 `prepare()`/`createRenderer()` 逐位相同。PTX 编译带 `--fmad=false`，SHA-256 记录在 `native/cuda/ptx.sha256`。 | 只在有 NVIDIA 驱动时可用。回退到 Rust CPU 路径，并给出原因。 |
| WebGPU 计算后端 | `f265b2fc` | `src/production/webgpu.ts`、`webgpuShaders.ts` | 提交说明：网格对 `prepare()` 索引相同；法线差 1.4e-5，高度差 0.067 m。 | 不是逐位相同。 |
| 原生 wgpu CLI | `f265b2fc` | `native/wgpu`、`src/production/wgpu.ts` | 提交说明与 GLSL/WGSL 光照同源（`src/production/light.ts`）。逐像素误差界与表 #17 同级（2/255），仓库内未单独给出 wgpu 的数据。 | 本次没有运行。 |
| 位图转视频 | `f265b2fc` | `src/production/webcodecs.ts`、`encoders.ts` | 编码有损（H.264、AV1、VP9）。 | 编码不属于渲染精度，但它是最终输出的精度上限。 |
| LOD 链（精确抽样） | 本次未取到提交号 | `src/production/lod.ts` | 注释：第 k 级每隔 2^k 个节点取一个，粗顶点携带最细级的高程和颜色不变，不重采样。 | 这是降采样而不是离线精化。第 1 级是输入场景。 |
| SVG / PDF / 打印 | — | `src/production/svg/*`、`pdf.ts`、`print.ts`、`reliefSvg.ts` | 本次没有逐一核对这些文件的精度控制。 | 未知。 |

「离线最优」在代码里并没有一个叫这个名字的开关。把各项按 §3.1 的代码选项手工设置，是现有的做法；串成一个入口的配置没有找到。

### 3.1 离线 vs 实时：精确的代码选项

以下选项名均已在源码中核实（括号为位置）。没有列出的项，本次没有找到对应开关。

| 项 | 离线（最高精度） | 实时（交互） | 位置 |
| --- | --- | --- | --- |
| 几何简化 | `previewZoom: null` | `previewZoom: zoom`（数值） | `src/render/geometry.ts:59,104`，`src/render/vectors.ts:28,50` |
| 区域细节 | 不传 `detail`；或 `pixelTolerance: 0`（输出相同，但传 `detail` 数组时 `levelFor` 仍会触发 `rankingOf`，白算一次排名，所以首选不传） | `detail: DetailLevels`（预先排名）+ `pixelTolerance: 0.5`（默认） | `src/overlays/regions.ts:302-304,523,556` |
| 像素逆变换 | `inverse: 'exact'`（默认） | `inverse: 'fast'`，先 `registerFastInverse(fastInverse)` | `src/view/mapCameras.ts:27`，`src/terrain/projectedPixels.ts:37-61` |
| d3 重采样 | `precision: 0` 关闭重采样；默认 0.5 | 默认 0.5，或更大 | `src/view/mapCameras.ts:17-23`，`src/core/projection.ts:159` |
| 地形网格 | `maxErrorM = 0` 或规则网格 | `maxErrorM > 0` | `src/terrain/martini.ts:8` |
| 地形着色后端 | `backend: 'ts'` 或 `'auto'`（有 SIMD 时 WASM，逐位相同）；水下 hillshade 只能 `ts` | `'auto'` | `src/terrain/render.ts:37-42,99` |
| GPU 顶点 | `vertices: 'float'`（默认） | `vertices: 'compact'` | `src/production/gpu.ts:72` |
| GPU 光照程序 | `realismPrograms: 'single'`（与 0.49 逐字节相同） | 默认 `'per-feature'` | `src/gpu/planetDiscs.ts:245,312` |
| MSAA | 关闭对 CPU 做像素对照；产出图可开 | `antialias: true`（默认） | `src/production/gpu.ts:74,104` |

示例（离线，Canvas 路径，只使用上表已核实的参数）：

```ts
// 矢量：画源几何，不简化
drawVectors(ctx, projection, viewport, ratio, layers, style, /* previewZoom */ null, selected)
// 区域：不传 detail，逐级都是源几何
createRegionPainter(source, {/* 不要写 detail */ pixelTolerance: 0})
// 相机：精确逆变换，d3 默认 0.5 像素重采样可改为 0
mapCameras(kind, {inverse: 'exact', precision: 0})
```

实时示例：

```ts
drawVectors(ctx, projection, viewport, ratio, layers, style, camera.zoom, selected)
registerFastInverse(fastInverse)           // 先注册，'fast' 才生效
mapCameras(kind, {inverse: 'fast'})        // 1e-9° 内（raster-inverse-0400.spec.ts:62）
createGpuRenderer(canvas, scene, {vertices: 'compact'})
```

`createRegionPainter(source, options)` 的签名见 `src/overlays/regions.ts:517`；`drawVectors` 的参数顺序见 `src/render/vectors.ts:28`。

**无损优化可以直接保留**（不会改变任何一位，见 §2.1）：`realismPrograms` 默认按特征编译、WASM SIMD 合成、行式逆变换、`mapPixelGrid` 的 9² 格点检验加逐像素回退、`backend: 'auto'`、静止帧的标签完整布局、`inverse: 'exact'` 下的瓣逆变换。离线路径只需要关掉 §2.2、§2.3 中的有损项。

### 3.2 ElevationGrid 与精度选择

- `ElevationGrid.values` 的类型是 `Float32Array`（`src/core/types.ts:60`）。读入的视图 `ElevationGridView.values` 是 `ArrayLike<number>`（`types.ts:54`），允许 `Int16Array` 等整数科学格网；`decodeInt16Grid` 返回 `Int16Array`（`src/core/elevationGrid.ts:120`）。`src/terrain/grid.ts` 只是 `export *` 到 `core/elevationGrid`（`grid.ts:4`）。
- 采样在 JS 里用 double 计算（`bilinearAt`，`elevationGrid.ts:39-45`），读出的是 float32 样本值。Rust 采样器 `native/compute/sample.rs` 用 `f64` 坐标，`T: Into<f64>`，契约一致（`elevationGrid.ts:22-25`，`raster-contract.spec.ts`）。
- 于是整条链路在高度存储上都是 float32 或更窄的整数；仓库里没有 float64 高度存储。`martini.ts` 与 `hillshadeGridF32.ts` 按 float32 读取，RTIN 中点误差再取整到 f32。离线要保留 float64 原值，需要上游不经过 `ElevationGrid`，本仓库没有这样的路径（缺口）。
- 源数据不被改：显示简化（`mapDisplayDetail`、`compactSurface`、`adaptiveTerrainMesh`）都返回新对象。

## 4. 与 Earth 数据、科学计算的边界

- 本文清单只覆盖显示。`mapDisplayDetail` 的缓存只存显示几何，源数据不被修改。这与 `AGENTS.md` 的「display simplification must not mutate inputs」一致。
- 地形 `ElevationGrid` 的存储类型是 `Float32Array`（`src/core/types.ts:60`），见 §3.2。`martini.ts` 注释的「f64 of the Float32 samples」是指把 float32 样本按 double 做算术，不是 float64 存储。

## 5. 缺口

1. **没有统一的「质量档」。** 交互与离线之间靠调用方手工设 `previewZoom`、`inverse`、`precision`、`pixelTolerance`、`maxScreenError`。没有找到一个把它们成套切换并记录的入口。
2. **`previewZoom` 在库内没有调用方设成非 null。** 本次 `src/render/geometry.ts`、`vectors.ts` 里只有定义和使用点，调用方在站点仓库。是否每个站点都在静止后回到 `null`，库内无法验证。
3. **立方球 LOD 与屏幕误差 LOD 缺高度误差界。** #11、#12 的上限只有预算，没有给出「最差高度误差」。
4. **GLSL 逆投影的 float32 误差只在 SwiftShader 上测。** `tests/unit/gpu-inverse-0158.spec.ts:6` 注释写明 WebGL 2 on SwiftShader，32 位浮点，断言 `pixelError ≤ accuracy.pixels`。真实 GPU 上的逆投影误差本次没有找到数据。生产渲染路径（`production.spec.ts:5`）是另一回事：它启用硬件 GPU（Windows 用 ANGLE D3D11），但测试在没有 WebGL2 设备时直接返回，没有保存数值，本次也没有运行。
5. **`inverse: 'fast'` 的 1e-9 度界对所有投影是否成立，本次没有核实。** 提交说明只给出一组实测值，没有按投影列出。`b48844a6` 说 31 个新增投影中 24 个注册了行方案，其余走通用路径，这些路径的误差没有找到说明。
6. **Worker 平移预览（#7）没有误差界，也没有限制偏移量。**
7. **标签增量布局（#6）没有量化偏差。**
8. **wgpu 原生渲染器没有独立的数值对照。** 只引用了与 GLSL/WGSL 同源的结论。
9. **SVG、PDF 等矢量输出路径（`src/production/svg/*`）的精度控制没有核对。**
10. **`native/` 下没有紧凑顶点或 `snorm16` 实现**（`rg` 无命中），所以 CUDA 与 wgpu 离线渲染总是全精度顶点。
11. **`native/cuda` 与 `native/wgpu` 的 README 或文档中没有找到容差说明。** 数值取自提交说明。
12. **float32 hillshade 对 float64 参考的误差没有测量（#14）。**

## 6. 复现与核对命令

```
rtk git show -s <commit>
rtk rg -n "previewZoom|mapDisplayDetail" src
rtk rg -n "GRID_TOLERANCE_DEGREES" src/gpu/mapGrid.ts
rtk rg -n "maxScreenError|maxTiles|budgetLimited" src/terrain/streaming.ts
```

没有重跑任何测量。以下测试文件已确认存在（本次只读了其中的断言，没有运行，是否通过未知）：

- `tests/unit/raster-inverse-0400.spec.ts:62`：`fast` 对 `exact` 在 1e-9° 与 1e-8 像素内。`raster-inverse-0410.spec.ts` 同目录存在。
- `tests/unit/gpu-inverse-0158.spec.ts`（本文旧版写成 `.spec.mjs`，已更正）：GLSL 逆投影对 d3，SwiftShader。
- `tests/unit/raster-contract.spec.ts`：采样器、hillshade 契约。
- `tests/unit/perf-0430.spec.ts:198`：`adaptiveTerrainMesh` 对 `mesh.rs`。
- `tests/unit/gpu-light-0230.spec.ts:44-71`：紧凑顶点界。
- `tests/browser/production.spec.ts`：CPU、WebGL2（float 与 compact）、WebGPU 的像素与网格对照。
