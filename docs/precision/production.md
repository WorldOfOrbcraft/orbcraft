# 制作与代理路径精度清单：SVG、PDF、印刷、栅格、GLB、高程、CUDA、WebGPU、编码与动画

核查基点：分支 `next`，工作区快照 2026-12-21，HEAD 为 `f8ddad18`。范围是 `src/production`（含 `svg/`）与 `src/agent`，以及它们调用的 `native/{cuda,wgpu}` 入口。
本文只记录读到的源码、测试和提交说明。没有重新运行测量，也没有构建。引自提交说明的数字标「提交说明」；由代码常量推算的数字标「推算」；找不到依据的写「未知」。
同目录的 `render.md` 已覆盖 `src/render`、`src/gpu` 等渲染路径，这里不重复，只在交界处引用。

## 0. 工作区状态（先看这个）

`src/agent/{map,planet,session,spec}.ts` 有未提交修改，`src/agent/profile.ts` 与 `src/core/executionProfile.ts` 是未跟踪新文件。
它们引入 `profile: 'offline' | 'realtime'`，**缺省为 `offline`**。此前已提交的代理默认值是 `segments: 64, width: 512, height: 512`（`git diff` 里被删掉的 `agentDefaults`）。
所以对代理来说「默认」在工作区和 HEAD 之间不同。下文凡写「代理默认」均指工作区行为，并标出 HEAD 行为。这部分还没提交，不能当作已发布契约。

## 1. 约定

| 标记 | 含义 |
| --- | --- |
| 离线最高 | 在公开选项范围内能取到的最细输出。不等于源数据无损，见 §3。 |
| 实时 | 为交互或快速出图选的默认或选项，会降精度或限预算。 |
| 不可恢复 | 写出文件后无法用文件内容还原的信息。 |

## 2. 离线最高与实时路径对照（按输出类型）

### 2.1 网格、高程与几何底座（所有输出共用）

| 项 | 真实选项与取值范围 | 默认 | 离线最高 | 位置 |
| --- | --- | --- | --- | --- |
| 网格分辨率 | `Recipe.segments`：偶数整数，12 到 768 | 256 | 768 | `src/production/recipe.ts:range('segments', 12, 768, true)`，默认值在 `defaults` |
| 帧尺寸 | `width`、`height`：偶数，32 到 4096 | 1280×720 | 4096×4096 | 同上 |
| 帧率与时长 | `fps` 1 到 60，`seconds` 0.1 到 300 | 30，8 | 60，300 | 同上 |
| 位置、法线 | `Surface.positions/normals` 是 `Float32Array`，`colors` 是 `Uint8Array`，`indices` 是 `Uint32Array` | 无开关 | 无 | `src/production/scene.ts` |
| 原始高程 | `Production.elevations` 是 `Float64Array`（米，相对输入基准面），NaN 表示缺测 | 有网格或采样器时保留 | 保留 | `src/production/scene.ts`、`kernel.ts` |
| CPU 栅格容量 | 顶点浮点数 ≤ 900000，索引 ≤ 1800000 | 无 | 768 段正好落在上限内（推算：顶点 294146，浮点数 882438，索引 1764864） | `src/production/render.ts` `makeRenderer` |
| 网格采样 | 源数据只在 `n × n/2` 的经纬网点上被采样一次（`sampleElevation(terrain, lon, lat)` 或自定义 `sample`） | 同 `segments` | 768 段 | `src/production/scene.ts` `prepare` |

网格点间距（推算）：768 段是 0.46875°，行星半径 3200 km（默认 `radiusM`）时约 26.2 km，地球半径时约 52 km。默认 256 段是 1.40625°，同样两种半径下约 78.5 km 与约 156 km。
所有下游输出（海报、地图 PDF、GLB、高程图）的细节上限都是这张网格，除了 `reliefSvg`（它吃用户给的区域网格，见 §2.3）。

浮点位置的舍入（推算）：`radiusM` 默认 3.2e6 m，落在 float32 的 [2²¹, 2²²) 区间，间隔 0.25 m，舍入误差最大 0.125 m。半径取地球量级（[2²², 2²³)）时间隔 0.5 m，最大误差 0.25 m。
`elevations` 保持 float64，所以 GLB、STL、OBJ 里的位置比原始高程粗，而 `heightmap` 与 `gltfDisplacement` 的高度纹理从 `elevations` 取值，不经过 float32 位置。

### 2.2 栅格画面与视频

| 输出 | 选项与默认 | 实时 | 离线最高 | 说明 |
| --- | --- | --- | --- | --- |
| CPU 参考帧 | `createRenderer(scene, width, height)`，Rust/WASM 栅格，无抗锯齿 | 同一路径 | 同一路径 | 其他后端以它为参照（`f265b2fc` 提交说明：无 MSAA 时三者在 2/255 内） |
| WebGL2 | `createGpuRenderer(canvas, scene, {vertices, antialias, preserveDrawingBuffer})`：`vertices` 默认 `'float'`；`antialias` 默认 `true`；`preserveDrawingBuffer` 默认 `false` | `vertices: 'compact'` 省显存，位置误差 ≤ extent/65534 | `vertices: 'float'`；要与 CPU 帧逐像素比较时 `antialias: false` | `src/production/gpu.ts`。紧凑顶点细节见 `render.md` 第 9 项 |
| WebGPU | `createWebGpuRenderer(recipe, {elevations, colors, canvas, samples, device})`：`samples` 默认 4 | `samples: 4` | `samples: 1` 与 CPU 帧可比；仍不是 CPU 参考 | `src/production/webgpu.ts`。几何在 GPU 上以 float32 生成，`WebGpuMesh.elevations` 是 `Float32Array` |
| 原生 wgpu | `NativeGpuOptions.samples` 默认 4，透明背景时 1；`encodeNative` 在 `yuv420p` 时需宽度能被 8 整除、高度偶数 | 4 倍 MSAA | `samples: 1` | `src/production/wgpu.ts`。没有二进制或硬件适配器时返回 `false`，回落 CPU |
| CUDA | `prepareCuda`、`createCudaRenderer`、`selectRenderer({backend: 'auto' \| 'cuda' \| 'cpu'})`，`encodeCudaVideo`：`quality` 0 到 51 默认 19，`preset` 1 到 7 默认 4，`bframes` 默认 `false`，`codec` 默认 `'h264'`，`mode` 默认 `'nvenc'` | 无 | 与 CPU 位对位（提交说明） | `src/production/cuda.ts`、`cudaContract.ts`。无驱动或设备时 `prepareCuda` 退回 `prepare` 并标 `backend: 'cpu'` |

CUDA 与 CPU 的位对位只写在提交说明里（`1d7c30c3`：表面、位置、法线、颜色、索引和圆盘像素逐位相同，背景与 `spacePixel` 逐位相同）。本次没有重新运行，测试在 `tests/unit/production-cuda.spec.ts`。
该测试文件里的断言多是 `backend`、`extentM`、`missing`、`source` 这类相等，位对位像素断言我没有逐条核对到，列为「提交说明为准」。

CUDA 的自定义材质限制：`prepareCuda` 对非内置调色板且没有 `options.color` 或 `options.palette`（`PaletteTable`，2 到 64 个色标，色标严格递增）的情况直接抛错（`0c9e0309`）。所以 CUDA 路径不是对所有 `Recipe.palette` 都成立。

视频：

| 路径 | 编码参数（源码） | 位置 |
| --- | --- | --- |
| 内置 `mp4` 导出器 | `libx264 -crf 17 -pix_fmt yuv420p`，`+faststart`。`EncoderOptions.video` 为 `'libx264'`（默认）、`'h264_nvenc'`、`'hevc_nvenc'`、`'av1_nvenc'` 或 `'auto'`（`auto` 只在 `h264_nvenc` 探测成功时选它） | `src/production/ffmpeg.ts`、`videoCodec.ts`、`encoders.ts` |
| NVENC（FFmpeg） | `h264_nvenc`：`-preset p5 -tune hq -rc vbr -cq 19`；`hevc_nvenc`：`-cq 21`；`av1_nvenc`：`-cq 28`，均 `yuv420p` | `src/production/videoCodec.ts` |
| 内置 `webm` | `libvpx-vp9 -crf 28 -b:v 0 -pix_fmt yuv420p` | 同上 |
| `webm-alpha`、`prores`、`webp` | `webm-alpha`：`yuva420p`，crf 28；`prores`：`prores_ks` 4444，`yuva444p10le`，`-alpha_bits 16`；`webp`：单帧 `-lossless 1` | `src/production/encoders.ts` |
| `frames` | 逐帧 PNG（8 位 RGBA），写 `frames.json`；`EncoderOptions.threads` 默认「核数减 1，最多 8」 | `encoders.ts`、`frames.ts`、`sequence.ts` |
| 浏览器 WebCodecs | `EncodeOptions.codecs` 默认 `['avc','vp9','av1']`；`bitrate` 默认 `round(width·height·fps·0.12)`；`keyInterval` 默认 `fps·2`；`hardware` 默认 `'no-preference'`；`VideoFrame` 用 `alpha: 'discard'` | `src/production/webcodecs.ts`、`recipeVideo.ts` |

内置 `mp4`、`webm` 导出器的 `gpu` 选项默认 `'auto'`：本机装有原生 wgpu 二进制并找到硬件适配器时，帧由 GPU 以 4 倍 MSAA 渲染，否则用 CPU（`encoders.ts` `pipeFrames`）。
也就是说**同一个 `mp4` 导出器在不同机器上的像素不一样**（2/255 以内，提交说明）。想要与 CPU 参考一致，用 `gpu: 'cpu'`。

`orbcraft-run/1` 的视频路径不同：`run.ts` 的 `mp4`、`webm` 只走 `encodeCpuFrames`（CPU 帧），不经过 wgpu 和 CUDA。`mp4` 的 `encoder` 选项在 `runRecipe.ts` 校验为 `'libx264' | 'h264_nvenc' | 'auto'`，
但 `run.ts` 只在值恰好是 `'h264_nvenc'` 时选 NVENC，**`'auto'` 会静默当作 `libx264`**。这是一处选项与行为的不一致，来自读码，没有测试覆盖（`tests/unit/production-run-0490.spec.ts` 里没有找到对 `auto` 的断言）。
run 的视频还加了 `-fflags +bitexact -flags:v +bitexact -map_metadata -1`，用于可复现输出。

### 2.3 SVG 与 PDF

三个 SVG 写手、一个 PDF 写手，选项互不相同：

| 写手 | 精度相关选项（默认） | 离线最高取法 | 位置 |
| --- | --- | --- | --- |
| `planetSvg(scene, options)` | `precision` 小数位（1）；`tolerancePx` 道格拉斯–普克容差（0.25）；`minAreaPx` 丢弃面积小于它的近侧环（0.5）；`minCellPx`（1.5）；`step` 网格间隔（自动）；`maxBytes`（8e6）；`shading.levels`（7）；`bandSteps`（3）；`bands`（16） | `precision: 3, tolerancePx: 0, minAreaPx: 0`，并显式传 `step: 1`（若 `validSteps(n)` 含 1，即所有合法 `segments`）与很大的 `maxBytes` | `src/production/planetSvg.ts` |
| `reliefSvg(input, options)` | `precision` 0 到 3（2）；`tolerancePx`（0.2）；`maxBytes`（8e6）；`width` 320 到 16384（1600）；`lakeMaxFraction`（0.04）；输入 ≤ 64e6 个格 | `precision: 3, tolerancePx: 0`，大 `maxBytes` | `src/production/reliefSvg.ts` |
| `orbitSvg` | 内部 `num(value, digits = 2)`；本次没有核对它的精度选项与降级 | 未知 | `src/production/orbitSvg.ts` |
| `vectorSvg` / `vectorPdf`（地图页） | 坐标统一经 `formatNumber` 四舍五入到 0.01 pt，没有选项 | 无 | `src/production/vector.ts:fmt` |

`planetSvg` 与 `reliefSvg` 在超出 `maxBytes` 时会自动降级，并把步骤写进 `details.degraded`、把 `overBudget` 写进结果：

- `planetSvg`：网格步长变粗、阴影层数减半、去掉等高线、去掉星点、去掉阴影。
- `reliefSvg`：容差抬到 0.5、1、2、4 px，坐标位数降到 1 再到 0，色带每 2 个或每 4 个取一个，等高线与标注可能整体去掉（`reliefSvg.ts` 约 362 到 374 行）。

所以「把容差设成 0」不足以得到离线最高，必须同时放宽 `maxBytes`，并检查返回的 `degraded` 是否为空。`tests/unit/planet-svg.spec.ts:132` 断言紧的 `maxBytes` 确实产生降级。
`planetSvg` 的 `minArea` 对 `reliefSvg` 有地板：`Math.max(0.05, tolerance² · 0.5)`（`reliefSvg.ts:217`），所以 `tolerancePx: 0` 时仍会丢掉小于 0.05 平方像素的环（`planetSvg` 的 `minAreaPx: 0` 才是不丢，但我没有逐行核对它的内部地板，列为未知）。

**地图页 `mapDocument`（SVG 与 PDF 共用）**

| 项 | 取值（默认） | 位置 |
| --- | --- | --- |
| 页面 | `paper` 为 `a0` 到 `a5`、`letter`、`tabloid`；或 `widthMm`、`heightMm`（缺省 297×210）；`landscape` 对命名纸张默认 `true`；`marginMm` 默认 10；总尺寸 ≤ 5000 mm | `mapDocument.ts`、`paper.ts` |
| 投影与视图 | `projection` 默认 `'equal-earth'`；`zoom` 缺省按 `fitZoom` | `mapDocument.ts` |
| 浮雕图层 | `reliefDpi` 36 到 1200，有场景时默认 150，`false` 即纯矢量；图像为 8 位 RGBA | `mapDocument.ts` |
| 经纬网 | `graticule` 默认 30°（0 到 90），内部 `graticule({step, precision: 2})` | `mapDocument.ts` |
| 海岸线 | 取 `decimate(segments, 1)`（整张网格）上海平面 0 的等值线，来自 `scene.elevations` | `mapDocument.ts`、`svg/terrain.ts` |
| 缓存 | `meshKey` 缺省时场景图层不缓存 | `mapDocument.ts` |
| 文字 | `fontSize` 默认 9；标签宽度用 `estimateTextWidth` 估算，不是字体实测 | `mapDocument.ts` |

`mapDocument` **没有投影重采样精度选项**。路径经 `createProjection(...)`，它固定 `.precision(.5)`（`render.md` 第 3 项，`src/core/projection.ts:159`），单位是投影空间的像素，也就是 1 pt 的一半，不随纸张或 dpi 变化。
小页面时 `k = 2^ceil(-zoom)`，在放大后的视口里投影再缩回，重采样容差随之按 `1/k` 缩小，这是代码里已有的行为（测试 `tests/unit/production-vector-0490.spec.ts:93`）。

**PDF（`vectorPdf`）**

| 项 | 取值（默认） |
| --- | --- |
| 文件 | 一页，PDF 1.7，无日期和随机 ID，相同输入得到相同字节 |
| 压缩 | 调用方传 `deflate`；`run.ts` 用 `deflateSync(b, {level: 9})` |
| 字体 | 缺省 Helvetica（WinAnsi，Latin-1 之外写成 `?`）；`font` 可嵌入 TrueType 轮廓（不支持 CFF OpenType），按用到的字形做子集，写 `ToUnicode` |
| 标签光晕 | `halos` 默认 `true`；光晕标为 Artifact，MuPDF 仍会重复抽取文本 |
| 颜色 | `colour: 'print-safe'` 时映射颜色、图像标 ICCBased sRGB，并写 `GTS_PDFA1` 输出意图。注释说明它是 sRGB 标记，不是机台特性文件 |
| 返回 | `textRuns`、`missingGlyphs`、`font` |

`orbcraft-run/1` 的 `map-pdf` 通过 `font: 'name'` 引用宿主注册的字体，缺省为 Helvetica。`missingGlyphs` 大于 0 表示有字被写成了 `?` 或 0 号字形，调用方必须检查。

### 2.4 海报、印刷与 PNG

| 项 | 取值（默认） | 位置 |
| --- | --- | --- |
| 版面 | `PosterSize`：`paper`（`a0`…`a5`、`letter`、`tabloid`）或 `widthMm`、`heightMm`；`dpi` 36 到 2400（300）；`bleedMm` 0 到 50（0）；尺寸 ≤ 10000 mm；像素 = `round((mm + 2·bleed)/25.4·dpi)` | `src/production/projected.ts` `posterLayout` |
| 栅格 | `projectedRaster` 单边 ≤ 200000 像素；`zoom` ≤ 14；`margin` 0 到 0.5（0.03）；`relief` 0 到 4（1）；`reliefExaggeration` 0 到 10000（默认取配方 `exaggeration`，即 14）；`background` 默认 `#ffffff`，`'transparent'` 为 RGBA | `projected.ts` |
| 逐带 | `writePoster` 的 `band` 默认 256 行（1 到 4096），内存只放一带；`writePosterTiles` 的 `tile` 默认 4096（256 到 16384），`overlap` 默认 0（小于 `tile/2`） | `src/production/poster.ts` |
| 图像编码 | 流式 PNG：Sub 滤波，`createDeflate({level: 6})`，固定 1 MiB IDAT 块与 256 KiB 输入块，使字节与带高无关；元数据 `pHYs`（dpi）、`sRGB` + `gAMA` + `cHRM`（`colour: 'srgb'`）或 `iCCP`（`'print-safe'`）、`tEXt` | `src/production/pngStream.ts` |
| 内存 PNG | `png()`：RGBA8 或灰度 16 位，单边 ≤ 4096，Sub 滤波，`level: 4` | `src/production/png.ts` |

不可恢复的点（§3 详述）：海报每个像素的颜色来自网格上的双线性插值，浮雕阴影也来自同一网格（见下）。**海报 dpi 提高只增加像素数，不增加地形信息**。

浮雕阴影（`shadeGrid`）：以网格点上的中心差分求坡度，光源固定在西北 45°（方位 315°，高度 45°），`strength` 乘进因子并把结果夹在 [0.25, 1.6]；负高程在阴影里按 0 处理（`Math.max(0, v)`）；高程乘 `reliefExaggeration`。
`print-safe` 是 CIELAB 色度压缩加黑点抬升，默认 `blackL 10`、`chromaKnee 55`、`chromaMax 85`；白色不变。它是授权设置，不是色彩管理转换，也不是测量得来的表征数据（`color.ts` 头注释）。

### 2.5 GLB、高程与其他模型

| 输出 | 精度要点 | 位置 |
| --- | --- | --- |
| `glb(scene)` | 位置、法线 float32；顶点色转线性 RGBA8（`COLOR_0`，归一化）；`roughnessFactor 0.84`；`extras` 记 `source`、`radiusM`、`missingSamples` | `src/production/models.ts` |
| `gltfPbr(scene, {encode, mimeType, lods, coverage, occlusionStrength})` | 三张 8 位贴图（基色、法线、ORM）；UV 在纹素中心；`lods` 用 `MSFT_lod`；遮蔽是「示意的凹度估计」 | `src/production/gltf.ts` |
| `gltfDisplacement(scene, {encode, encodeHeight, mode})` | `mode` 为 `'mesh'`（默认）或 `'texture'`；16 位高度图；`extras.displacement` 写明 `biasM`、`scaleM`、`noData: 0` | `src/production/gltfDisplacement.ts` |
| `heightmap(scene)` | 无符号 16 位：0 为缺测，码值 1 到 65535，`m = minM + (code − 1)·stepM`，`stepM = (maxM − minM)/65534` | `src/production/maps.ts` |
| `lodChain(scene, levels)` | 精确抽取（每 2^k 个节点），不重采样；`levels` 1 到 8，`segments` 不低于 12；需要 `elevations` | `src/production/lod.ts` |
| `stl` | 位置乘 `unitsPerMetre` 后写 float32；法线用叉积重算 | `src/production/stl.ts` |
| `animatedGlb` | 旋转与缩放轨道为 float32；相邻关键帧经纬度变化大于 60° 时插入中间采样 | `src/production/animatedGlb.ts` |
| `snapshotGlb` | 位置先相对原点并除以 `unitM` 再转 float32；`detail` 0 到 4，默认 2（162 顶点）；`data` 类别（科学、授权、示意）随文件写入 | `src/production/snapshot.ts` |
| `ktx2`、`threeMF`、`usdz`、`cubemap` | 贴图为 8 位 `R8G8B8A8_SRGB`，`supercompression: none`；`equirect` 与立方体贴图的尺寸上限在 `encoders.ts` 里按 `segments` 推出（等距图宽 `min(4096, 4·segments)`，KTX2 `min(4096, …)`，立方体 `min(2048, …)`） | `src/production/containers.ts`、`textures.ts`、`encoders.ts` |

`heightmap` 的码步长（推算）：高程范围约 19.8 km（例如 −10994 到 8848 m）时 `stepM` 约 0.30 m。范围越大步长越粗，而且是整场景一个 min/max，没有分块。
`gltfDisplacement` 的注释写明 `mesh` 模式下「生产网格不会降低海底」（`clampBelowM: 0`），所以海底起伏进不了网格，只进 16 位高度纹理，且纹理里 `biasM`、`scaleM` 已乘 `exaggeration`。
`heights()` 在没有 `elevations` 时只能从顶点半径倒推（`svg/terrain.ts`），那时只知道高于海平面的陆地。

### 2.6 动画与相机

时间线：`frameCount(settings)` 来自 `fps × seconds`。路径、环绕、飞越、跟随与缓动在 `camera.ts`、`timeline.ts`（`c4c64e7c`，`0.49`）。`rig` 缺省时片长取 `min(300, rigSeconds(rig))`。
这些都是逐帧确定性计算，没有实时与离线两档。`animatedGlb` 的 60° 分段是唯一的显式采样降级（见 §2.5）。
浏览器 `encodeRecipeVideo` 的帧像素与 `renderFrames` 相同，编码字节取决于浏览器编码器（`recipeVideo.ts` 头注释）。

### 2.7 代理（`src/agent`）：`profile`

`executionProfile(mode)` 的取值（`src/core/executionProfile.ts`，未跟踪）：

| 字段 | `offline` | `realtime` |
| --- | --- | --- |
| `planet` | `segments 768`、`width 2048`、`height 2048` | `64`、`512`、`512` |
| `svg`（传给 `planetSvg`） | `precision 3`、`tolerancePx 0`、`minAreaPx 0` | `1`、`0.25`、`0.5`（等于 `planetSvg` 默认） |
| `map` | `maxStepDeg 0.05`、`decimals 8` | `1`、`3` |
| `gravity` | `theta 0`、`order 2`、`method 'probe'` | `theta 0.5` |
| `cuda` | `exact: true` | `exact: false` |
| `climate` | 144×72、巨行星 96×48、`levels 32`、`frame 1024` | 72×36、48×24、16、560 |

实际生效处（`rg` 核实）：

- 行星配方默认值：`src/agent/planet.ts` `validate`，用户显式给出的 `segments`、`width`、`height` 优先；切换 `profile` 时 `session.ts` 删除没有被本次补丁显式指定的 `width`、`height`、`segments`，使其重取新档默认。
- `svg` 导出：`encode` 的 `'svg'` 分支把 `profile.svg` 传给 `planetSvg`。
- 地图：`src/agent/map.ts` 在 `offline` 时 `projection.precision(.05)`，路径 `geoPath(...).digits(profile.map.decimals)`，大圆线的采样步长下限用 `profile.map.maxStepDeg`。`realtime` 不改投影精度，保持 `createProjection` 的 0.5。
- 气候：`src/agent/climate.ts` 用 `profile.climate`。
- 轨道：`inspect` 的 `orbit` 在 `offline` 调 `solveEccentricAnomalyPrecise`，否则 `eccentricAnomaly`（`src/simulation/kepler.ts`，同样有未提交修改）。

**`cuda.exact` 与 `gravity` 字段在 `src/agent` 里没有消费者**（`rg 'profile\.(cuda|gravity)'` 无命中；`gravity` 只出现在 `executionProfile.ts` 的定义里，以及 `tests/unit/agent-profile.test.ts` 对 `theta` 的断言）。它们是声明，不能当作已接通的行为。
代理的 `png`、`mp4`、`webm`、`glb`、`pbr`、`height` 等导出走 `scene.settings`，`profile` 只通过 `segments`、`width`、`height` 间接影响它们，不改编码参数、不选 CUDA 或 GPU。

`orbcraft-run/1`（`run`）：`planetRecipe` 把 `profile` 写回规范化场景，所以没有显式 `profile` 的配方现在默认按 `offline` 规范化为 768 段、2048×2048（`tests/unit/agent-cli-028.spec.ts` 已改为断言 `segments: 768, profile: 'offline'`）。这会改变既有批处理的重放结果与 `recipeHash`，已有的 `run.json` 不再与新输出相等。
**这点是未提交工作的后果，需要在提交前确认是否有意**。

集成后，离线行星 SVG 显式传 step=1 和 maxBytes=Number.MAX_SAFE_INTEGER，实时继续使用自动步长和 8 MB 预算。

## 3. 不可恢复精度的位置

按输出类型列出写出之后无法还原的信息：

| 位置 | 丢掉了什么 | 能否绕开 |
| --- | --- | --- |
| 进入 `prepare` 时 | 源数据（`ElevationGrid` 或 `sample`）被采样到 `segments` 网格；网格之间的细节没有进入 `Production`。`elevations` 保留的是网格点值，不是原始栅格 | 否。要更细只能提高 `segments`，上限 768；超过需要另走 `reliefSvg` 的区域网格路径或自备栅格 |
| `positions/normals` float32 | 位置约 0.125 m 到 0.25 m 级舍入（推算，见 §2.1） | `elevations` 为 float64，可在需要时重算位置 |
| `colors` | 调色板已烘焙成 8 位 sRGB，高度到颜色的映射不可逆；缺测点是固定灰 98 | 否 |
| 海报、地图浮雕 | 网格双线性插值后四舍五入到 8 位；`print-safe` 进一步压缩色度并抬黑点，映射不可逆，白色保留 | 用 `colour: 'srgb'`；PDF 上 `print-safe` 已改为仅在编码时应用，见 §4 |
| 8 位输出（PNG、贴图、KTX2） | 每通道 256 级 | 只有高度图用 16 位（`png()` 灰度 16 位、`gltfDisplacement`） |
| `heightmap` 与 `gltfDisplacement` 的高度纹理 | 量化到 65534 级；整张图共用一个 min 与 max | 否。码到米的映射写在 `extras`，可复原到 `stepM` 精度，不能更细 |
| 地图矢量坐标 | 0.01 pt（约 0.0035 mm） | 否（`formatNumber` 无选项） |
| `planetSvg` 默认 | 1 位小数、0.25 px 容差、0.5 平方像素以下的环被丢弃；超 8 MB 时进一步降级 | 传 §2.3 的离线值 |
| 地图重采样 | `precision(.5)` 把曲线折成线段 | 否（`mapDocument` 无选项） |
| 地图标签 | 放不下的标签被丢掉，结果只有 `labels.dropped` 计数；宽度是估算 | 调大纸张或减小 `fontSize`；检查 `dropped` |
| PDF 文字 | 不嵌入字体时 Latin-1 以外变成 `?`；CFF 字体不支持 | 嵌入 TrueType，并检查 `missingGlyphs` |
| 视频 | 8 位、4:2:0（`yuv420p`），有损编码，crf 17（libx264）、28（vp9）、cq 19/21/28（NVENC） | 想保留像素用 `frames`（PNG 序列）或 `prores`（`yuva444p10le`）；`webp` 单帧可无损 |
| WebCodecs | `alpha: 'discard'`，没有透明通道；码率与关键帧间隔取默认值 | 透明视频走 FFmpeg 的 `prores` 或 `webm-alpha` |
| GPU 渲染 | WebGL2 与 WebGPU 默认带 MSAA，与 CPU 参考相差在 2/255 内；WebGPU 网格高度误差 < 0.5 m、位置 < 4 m（`tests/browser/production.spec.ts`） | 以 CPU 或 CUDA 为准 |
| `animatedGlb` | 轨道关键帧 float32，大角度才插点 | 否 |

## 4. 读码发现的问题（需要处理或确认）

1. 集成时已修复 PDF 浮雕底图二次印刷色彩映射。mapDocument 接收原始 sRGB，vectorPdf 统一处理图像和矢量。
2. **`map-svg` 的 `colour: 'print-safe'` 只影响浮雕图。** 矢量图层的线与填充颜色（`mapDocument` 里的 `style` 常量）不被映射，`vectorSvg` 也不写 ICC。PDF 路径则映射矢量颜色。两者的 `print-safe` 含义不同。
3. **`run` 的 `mp4.encoder: 'auto'` 被当作 `libx264`**（§2.2）。
4. **`profile` 的 `cuda.exact` 与 `gravity` 没有消费者**（§2.7）。
5. **`offline` 变成代理缺省会改变既有配方的重放结果**（§2.7），且 `planetSvg` 的 `maxBytes` 仍可能使「离线」SVG 降级。
6. **`mapDocument` 没有暴露重采样精度和坐标位数**，离线最高的矢量地图精度被固定在 0.01 pt 与 0.5 的重采样容差。
7. **`png()` 单边 ≤ 4096，`createPngWriter` 不支持 16 位**，海报只能是 8 位 RGB 或 RGBA。

## 5. 历史变更（提交均已用 `git log` 核实）

| 提交 | 日期 | 与精度或质量相关的内容 |
| --- | --- | --- |
| `90a9c164` | 2026-12-14 | 首次产出行星静帧、转台与检查过的 3D 资源 |
| `883bdac0` | 2026-12-14 | 拆为 Rust/WASM 内核、WebGL2 预览与类型化导出器 |
| `3839a581` | 2026-12-15 | CPU 与 WebGL2 共享光照契约，注册制作插件，并行帧编码 |
| `1d7c30c3`、`76cac3d3` | 2026-12-15 | 可选 CUDA + NVENC：PTX 随仓库提交，`--fmad=false`，与 CPU 位对位（提交说明），1080p 转台 8.75 s 比 0.95 s（提交说明，RTX 5070 Ti） |
| `0c9e0309` | 2026-12-15 | CUDA 只画内置调色板，其他材质明确报错 |
| `f265b2fc` | 2026-12-15 | 光照单一来源，WebGPU 计算后端，原生 wgpu，WebCodecs，紧凑顶点（默认关闭），`preserveDrawingBuffer` 默认关 |
| `305f7db7` | 2026-12-17 | worker 请求与场景增量恢复，视频帧缓冲复用 |
| `ac46e3e4` | 2026-12-17 | 便携四操作代理 |
| `d41c778c` | 2026-12-18 | 0.28 预览检查点，含代理与 GPU、原生内核 |
| `2305bb28`、`c13cd94e` | 2026-12-19、12-20 | 模块边界与首载体积，导出按模块扫描；光照模块加纯标记 |
| `c4c64e7c` | 2026-12-20 | 相机装置（环绕、飞越、跟随、缓动） |
| `5321c668` | 2026-12-20 | 序列、海报、SVG/PDF 地图、glTF 位移、快照；流式 PNG 与 ICC；`print-safe` |
| `848dbaf7`、`94c1dbe0` | 2026-12-20 | `orbcraft-run/1` 批处理（库、代理、CLI、MCP）与合并 |

未提交（工作区）：`profile` 机制与代理缺省改为 `offline`（§0、§2.7）。

## 6. 测试路径

单元（`tests/unit/`）：

- 制作核心：`production.spec.ts`、`production-suite.spec.ts`、`production-formats.spec.ts`、`production-light.spec.ts`、`production-028-frames.spec.ts`
- 印刷与矢量：`production-print-0490.spec.ts`（版面、分带一致、流式与内存 PNG、ICC、`print-safe`、海报与图块复用）、`production-vector-0490.spec.ts`（路径记录、标签文本、小页面、Helvetica 与嵌入字体、文档校验）
- 模型：`production-models-0490.spec.ts`（位移 glTF、快照）、`agent-animated-glb.spec.ts`、`agent-model-assets.spec.ts`、`agent-pbr-uv.spec.ts`、`agent-model-scale.spec.ts`、`terrain-formats-0490.spec.ts`
- SVG：`planet-svg.spec.ts`、`relief-svg.spec.ts`、`orbit-svg.spec.ts`
- 相机、视频与批处理：`production-camera-0490.spec.ts`、`production-recipe-video-0490.spec.ts`、`production-run-0490.spec.ts`、`webcodecs-mux-0230.spec.ts`、`agent-video-028.spec.ts`、`agent-video-codec.spec.ts`
- GPU 与 CUDA：`production-cuda.spec.ts`、`production-wgpu-0230.spec.ts`、`gpu-light-0230.spec.ts`
- 代理：`agent-planet-028.spec.ts`、`agent-cli-028.spec.ts`、`agent-session-028.spec.ts`、`agent-spec-028.spec.ts`、`agent-run-0490.spec.ts`、`agent-profile.test.ts`（未跟踪）、`agent-map-028.spec.ts`、`agent-media-028.spec.ts`

浏览器（`tests/browser/`）：`production.spec.ts`（WebGL2 与 WebGPU 对 CPU 帧，`overFraction ≤ 0.001`，网格误差界，视频时长 < 0.1 s 偏差）、`package.spec.ts`（有修改）。

**测试覆盖缺口**：集成后已增加 Agent 离线 SVG 步长和 PDF 单次颜色转换回归。未找到 `run` 的 `encoder: 'auto'` 的断言；`production-cuda.spec.ts` 的位对位像素断言未逐条核对。

## 7. 本次没有核对的部分

- `orbitSvg` 的精度选项与降级行为。
- `reliefSvg` 全部选项取值范围与 `docs/relief-svg.md` 的一致性（只读了入口与降级阶梯）。
- `containers.ts`（`ktx2`、`threeMF`、`usdz`）和 `textures.ts`（法线与 ORM 的量化）的逐项精度。
- `src/agent/{unity,unreal,video,storyboard,hex}.ts` 与 `modelAssets.ts` 的细节；`src/production/capture.ts`（`CanvasWebM` 录制，选项有 `maxWidth`、`maxHeight`、`maxBytes`、`videoBitsPerSecond`，默认值未读）。
- `native/cuda` 与 `native/wgpu` 的内核实现；CUDA 与 CPU 位对位、1080p 加速比只引自提交说明。
- 实机 FFmpeg、NVENC、WebCodecs 的输出质量（PSNR 或 SSIM）：仓库里没有找到测量。
