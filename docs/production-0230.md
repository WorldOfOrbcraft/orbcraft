# lib-production-0230：资产套件（非 GPU 部分）

本线处理审计第 10 组的 CPU 侧，把生产管线整理为插件注册表，增加 12 种输出，并优化 CPU 渲染和编码流水线。GPU 部分（`gpu.ts`、`light.ts`、WebGPU、WebCodecs）归 gpu 线，CUDA 归 cuda 线，本线未改动。

## 第 10 组：CPU 与 WebGL2 的共用契约

| 概念 | 之前 | 现在 |
| --- | --- | --- |
| 光照常数（太阳、环境光、边缘光、高光） | `raster.rs` 与 `gpu.ts` 各写一份字面量，`raster.rs` 内部再散落在表达式里 | `raster.rs` 只有一张 `LIGHT` 表（26 项，含天空常数），着色代码全部引用它，WASM 导出 `light()`/`light_len()`。单测读回整表，与 `gpu.ts` 现值比对 |
| 星空背景 | CPU 用逐像素 LCG，GPU 用整数哈希，同一种子画出两片星空 | CPU 改用 GPU 着色器的整数哈希 `seed ^ (x + y·w)` 加两轮混合。单测用独立的 JS 版 GLSL 哈希逐点比对，再逐像素比对背景，允许误差 1/255（光晕的 float/double 取整） |
| 网格拓扑 | `production.rs` 的 `connect` 与 `topology.ts` 的 `visitFaces` 两份，漂移时 `inspect` 静默退回通用审计 | 单测在 12、14、48、96、256、768 分段下逐项比对两者。`inspect` 报告新增 `topology: 'canonical' | 'audited'`，生产器对新准备的场景要求 `canonical`，否则报错，不再静默退回 |

`light.ts` 还不存在：测试里先写了期望值（取自 `gpu.ts`）。gpu 线合并后，把 `tests/unit/production-light.spec.ts` 里的 `expected` 换成从 `light.ts` 导入即可。`production.rs` 的噪声哈希与星空哈希用同一组混合常数，但两者用途不同（审计已注明），各自是独立的 WASM 模块，`native/compute.ts` 不归本线，因此没有抽成共享文件。

## 同一概念的统一

| 概念 | 之前 | 现在 | 行数 |
| --- | --- | --- | --- |
| 调色板与 `paint` | `materials.ts` | 并入 `plugins.ts`，内置调色板即三个 `material` 插件，`prepare` 对内置调色板仍走原来的直写快路径 | 删除 `materials.ts`（16 行） |
| 镜头 | `shotAt` 内联转台和关键帧两套逻辑 | `timeline.ts` 的 `turntableShot`、`pathShot` 是唯一实现，注册表的 `turntable`、`path` 插件直接引用它们 | 0（搬移） |
| `frameCount` | `timeline.ts` | 仍在 `timeline.ts`，注册表重导出 | 0 |
| GLB 容器 | `glb()` 内联打包 | `models.ts` 的 `packGlb` 是唯一的 GLB 写入器，`glb()` 和 `gltfPbr()` 共用 | `glb()` 减 15 行 |
| 导出器接口 `Exporter`/`ExportContext` | `encoders.ts`（仅 Node） | `plugins.ts`，`encoders.ts`、`node.ts` 重导出（别名，长期保留，不计划移除） | 0 |
| CRC-32 | 仅 Node 的 `zlib.crc32` | `containers.ts` 的纯 TS 版本为可移植实现，Node 导出器传入原生 `zlib.crc32`。有意的双后端，单测比对两者 | +12 行 |

防回归：`tests/unit/production-light.spec.ts` 的最后一项检查 `src/production` 与两份 Rust 内核，`frameCount`、镜头函数、调色板、`paint`、GLB 魔数、CRC 表只能出现在规定的模块里，旧的 LCG 常数不得再出现。`bun run check` 的脚本行是各线共用的，本线没有改它，检查放在 `test:unit` 里。

## 插件注册表

`src/production/plugins.ts` 提供 `ProductionRegistry`、`createRegistry()` 和只读的 `builtinPlugins`。六种插件共用一个接口（`kind` + `id`）：

- `source`：`sampler(recipe)` 返回 `(lon, lat) => 米 | null`，并声明 `data: 'scientific' | 'authored' | 'illustrative'`。场景记录 `sourceId` 与 `data`。
- `material`：`color(height, lon, lat)` 返回 0xRRGGBB，可选 `roughness(height)` 供 ORM 烘焙。
- `camera`：`shot(recipe, frame, count)`。
- `check`：`check(scene)` 返回问题列表，`inspect()` 的 `issues` 汇总，非空则 `valid: false`。
- `preset`：任务的 `preset` 字段合并在 `settings` 之下。
- `exporter`：与原 `Exporter` 相同，加 `kind`、`id`。

`recipe` 新增可选字段 `camera`、`source`。示例见 `docs/examples/production-plugins.ts`（每种一个，已在本机用源码跑通）。

## 新增输出（全部有回读测试）

| 格式 | 文件 | 回读验证 |
| --- | --- | --- |
| `pbr` | `planet-pbr.glb` | 解析 GLB：`MSFT_lod` 节点、三层网格的顶点与索引数、VEC4 切线、三张贴图的 PNG 签名与 4 字节对齐、UV 范围 [0, 1] |
| `normal` | `normal.png` | 正球体的法线贴图为 (128, 128, 255)±6；经线山脊东侧的法线偏东 |
| `orm` | `orm.png` | 遮蔽不低于 0.25，金属度为 0；遮蔽标注为示意 |
| `equirect` | `color-equirect.png` | 常色场景重采样后为同色；尺寸为 4 × 分段数 |
| `albedo-ktx2` | `albedo.ktx2` | 读回 vkFormat 43、mip 层数、第 0 层字节与输入一致 |
| `cubemap` | `cubemap.ktx2` | 6 面；+Y 面中心对应北极颜色；第 0 层各面字节与输入一致 |
| `3mf` | `planet.3mf` | 解压并校验 CRC，顶点、三角形、颜色数与网格一致 |
| `usdz` | `planet.usdz` | 数据偏移 64 字节对齐，`metersPerUnit = 1`，点数一致 |
| `atmosphere` | `planet-atmosphere.png` | 清单 `illustrative` 列出示意图层 |
| `frames` | `frames/*.png` + `frames.json` | 帧数、PNG 宽度和解压后字节数 |
| `prores` | `planet.mov` | ffprobe 像素格式为 `yuva444p*` |
| `webm-alpha` | `planet-alpha.webm` | ffprobe `alpha_mode = 1` |

另有 API：`lodChain`（精确抽稀，粗层每个顶点的高程和颜色与细层相同，有测试）、`compose`（多星球排布）、`cubemap`、`equirect`、`mipChain`、`ktx2`/`readKtx2`、`zip`/`unzip`、`threeMF`、`usdz`、`readGlb`、`starfield`。都在新入口 `@dajiaohuang/orbcraft/production/formats`。

批量：`expandGrid` 展开参数网格；`createProducer(extra, {resume: true})` 按缓存键复用已完成的目录、续跑中断的目录；命令行加 `--resume`。同一生产器内几何相同的相邻任务共用一次 `prepare`。

视频：`probeVideoEncoders()` 先看是否列出，再实际编码一帧。本机（RTX 5070 Ti，FFmpeg 列出三种 NVENC）`h264_nvenc`、`hevc_nvenc`、`av1_nvenc` 都试编码成功。默认仍为 libx264；`auto` 在 NVENC H.264 可用时选它。

## 行为变化

- **CPU 星空换了哈希**：同一种子的星点位置改变，`render()` 的静帧哈希随之改变（`tools/perf/production.ts` 中 384 分段 1080p 的三帧哈希从 `69457a44…` 变为 `8b80af5c…`）。旧星空无开关；需要旧画面请固定使用 0.22 的构建。现在 CPU 与 WebGL2 的星空一致。
- **`palette` 校验后移**：`recipe()` 现在接受任何合法 id（`/^[a-z][a-z0-9_-]{0,63}$/`），未注册的名称在 `prepare()` 中报 `Unknown material`。生产器在任务校验阶段就检查，命令行的报错时机不变。
- **`inspect()` 报告多两个字段** `topology` 与 `issues`；生产器遇到 `audited` 拓扑会报错。
- **生产器写文件先写 `.partial-` 临时名再改名**，清单新增 `key` 字段。自定义导出器收到的 `path` 是临时路径，文件名前缀不同。
- **`shotAt(r, frame, plugins?)`** 多一个可选参数；镜头返回的值会被校验。
- **GLB JSON 键顺序**：`buffers`/`bufferViews` 移到末尾，内容不变。
- **光栅化**：改用逐行精确跨度与平面方程插值，数学上等价。基准中的三组参考帧与只换星空哈希、未改光栅化时的输出字节一致。

## 剖析与基准

硬件：Intel i9-14900KF（32 线程）、RTX 5070 Ti，Windows 10，Node 24.14.1。机器上同时有其他代理运行测试，下面每组数字是交替测三轮（基线、新版轮流）后的中位数；单项取预热后七组的中位数。基线为 `883bdac` 的构建。

剖析方法：把两个 Rust 内核去掉 `no_mangle` 后编译成原生基准程序，分阶段计时，并用计数器统计三角形、行和像素。1920 × 1080、384 分段一帧中：投影约 0.8 毫秒；光栅化约 17 毫秒，其中三角形准备 1.5 毫秒，按行处理约 4 毫秒，逐像素约 11 毫秒。每帧 14.7 万个三角形，7.2 万个正面，测试 130 万像素，其中 58 万被覆盖。

| 热路径 | 目标 | 基线 | 现在 | 做法 |
| --- | --- | --- | --- | --- |
| 1080p MP4 作业，120 帧 | ≥ 3× | 4.71 s（25.5 fps） | 1.21 s（99 fps） | worker 线程并行渲染，帧缓冲转移不复制，管道背压，缓冲池复用 |
| 1080p PNG 序列，120 帧 | ≥ 4× | 9.94 s（新版单线程） | 1.81 s | 渲染和 PNG 压缩都放在 worker 上 |
| 720p 单帧（WASM，Node） | −20% | 10.08 ms | 7.52 ms | 精确行跨度、平面方程插值、内层去掉越界检查、只清空星球所在方块的深度缓冲 |
| 1080p 单帧（WASM，Node） | −20% | 23.59 ms | 21.60 ms | 同上；原生基准中光栅化从约 17 ms 降到约 12–13 ms（三轮中两轮；第三轮受并发干扰为 19 ms） |
| 场景准备，384 分段 | 不退化 | 19.12 ms | 17.49 ms | 未改（噪声范围内） |
| 检查，384 分段 | 不退化 | 2.47 ms | 2.43 ms | 未改 |
| GLB，384 分段 | 不退化 | 2.68 ms | 3.02 ms | 只换了容器写法，差异在噪声范围内 |
| PNG 编码，1080p | — | 70.0 ms | 61.2 ms | 未改，差异是噪声；通过并行到 worker 获益 |

复测：`rtk node tools/perf/production.ts <旧版 production.js> --pipeline`。

未做或收益不足的项：

- **WASM SIMD128**：要在 `native/compute.ts` 的编译参数里加 `+simd128`，该文件不归本线。逐像素循环的主要开销是三次 `f64.nearest` 与饱和转换，标量平面方程已去掉大部分乘法，剩余收益待 gpu/cuda 线统一编译参数时再测。
- **WASM 多线程（SharedArrayBuffer）**：视频已在帧级用 worker 并行，单帧内再分块的收益只对单张静帧有意义，暂不做。
- **天空只拷贝圆盘外区域**：估计约 1 毫秒（1080p 的 4%），低于 5% 阈值，不做。
- **libvpx 线程**：试了 `-tile-columns 2 -threads 8`，1080p 四秒片段 4.5–5.0 s，与默认无差别，不改。WebM 作业的瓶颈是 libvpx 本身。
- **示意噪声 `generate`**：只在准备场景时运行一次（原生约 9 毫秒），不在逐帧路径上，未改。
- **NVENC 默认化**：NVENC 每次启动约 0.5 秒，120 帧的短片反而不比多线程 libx264 快（本机 1.8–2.3 s 对 1.2–1.6 s），所以默认仍为 libx264。

## 入口体积

`tools/perf/entry-sizes` 增加三个探针。单位为字节（压缩前 / gzip）。

| 入口或探针 | 基线 | 现在 | 原因 |
| --- | --- | --- | --- |
| `./production` | 78853 / 34236 | 83926 / 36513 | 注册表（约 2.4 kB）、raster WASM 多了契约导出和新光栅化（base64 后 +1.6 kB） |
| `/production prepare, render` | 73582 / 31675 | 77663 / 33549 | 同上 |
| `/production prepare, inspect, glb` | 41210 / 18339 | 43999 / 19513 | `prepare` 解析材质要用注册表 |
| `./production/gpu` | 4426 / 2119 | 4852 / 2294 | `shotAt` 增加镜头结果校验；内置镜头不加载注册表 |
| `./production/formats` | — | 95327 / 41344 | 新入口 |
| `/production/formats gltfPbr, lodChain` | — | 46882 / 20601 | 新探针 |

新格式全在 `production/formats` 与 Node 入口，`production` 入口不含它们。

## 扩展点

- `createRegistry([...plugins])`：来源、材质、镜头、检查、预设、导出器。
- `prepare(settings, terrain, {plugins})`、`createProducer(extra, {plugins, encoders, resume})`。
- `gltfPbr(scene, {encode})` 的图片编码器可替换（浏览器可传 canvas 编码）。
- `zip(entries, {crc})` 可注入原生 CRC。
- `renderFrames(scene, count, {threads, encode, manualRelease})` 供宿主自建编码管道。

## 上游贡献

本轮剖析没有发现依赖的 bug 或瓶颈：瓶颈在本库的光栅化和 libvpx/libx264 自身的编码速度，没有提交上游 issue 或 PR。

## 未做的项

- **KTX2 的 Basis Universal 超压缩**：需要 Basis 编码器（C++ 库或 `basisu` 命令行），本线只输出未压缩 RGBA8 的 KTX2，`supercompression` 为 0。能力声明照实写为 `none`。
- **CPU 与 WebGL2 的逐像素对照浏览器测试**（审计建议的 2/255 阈值）：需要改 `tests/browser/production.spec.ts` 与 `gpu.ts`，归 gpu 线。本线已用 JS 实现的 GLSL 天空公式在单测里逐像素对照 CPU 背景。
- **Studio 面板接入新格式**：`demo/production-export.ts` 不在本线范围，`demo/production.tsx` 不需要改动即可编译。新格式先通过命令行和 API 提供。
- **WebGL2 预览接入自定义镜头**：`gpu.ts` 归 gpu 线，它调用 `shotAt` 时可传 `scene.plugins`。

## 站点可删的代码

各站点没有生产管线的站内实现，本线没有可删的站点代码。

## 合并说明

- `tests/browser/package.spec.ts` 的入口表原本缺 `production`、`production/node`、`production/gpu` 三项（`883bdac` 加入口时没有登记），本线连同新入口 `production/formats`、`production/worker` 一起补上。
- `src/native/rasterBinary.ts` 已在本分支重建并通过 `native/compute.ts check`。
