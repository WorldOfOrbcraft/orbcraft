# 数据、内容、编辑、生产与包管线：降精度优化与保留的离线/实时选择

核对日期 2026-12-21，分支 `next`，当前历史共 634 个提交（2026-12-11 的历史改写之后，下文提交号均为现行 SHA）。
范围是非渲染、非物理的模块：`src/{data,content,editor,worlds,agent,production,graph}`、`native/graph`、
`tools/{paleo,packs,pack-pages,solar}`。不含 `src/{render,three,gpu,physics,simulation}`。

## 方法与可信度

- 提交号来自 `git log --follow --diff-filter=A`（文件首次加入）和 `git log -S<标识符> --reverse`（标识符首次出现）。
  它们说明“这条控制最早在哪个提交可见”，不等于设计决定的提交。很多控制先出现在 `d41c778c` 这类阶段性检查点里。
- 控制、默认值和损失都是读当前源码得到的，没有运行任何测试或工具。表里的“实测”只引用仓库文档已写的数字，并标明出处。
- 工作区未提交的内容（`git status`）不算已交付：`public/packs/paleo/*` 和 `public/packs/solar/{small-bodies,states,surfaces,moon-elements}` 都是未跟踪文件。
  生成它们的 `tools/paleo/*` 是已跟踪的（`d41c778c`）。
- 2026-12-21 补查：`src/{server,integrations,adapters}`、`src/data` 的流式/缓存/持久化/点位读写、差异与合并、`native/graph`、
  `tools/solar` 与 `public/packs/solar/*` 的取整，见第八至十二节。所有提交号已用 `git log -1` 逐个核对存在（共 634 个提交，`git rev-list --count HEAD`）。
- 仍未检查的范围列在第十三节。

## 总表

| 区域 | 降精度或有损的步骤 | 控制 | 默认 | 精确路径 | 首见提交 |
| --- | --- | --- | --- | --- | --- |
| 区域分区 | Douglas–Peucker 显示简化，只删点不移点 | `rankRegionTopology(tolerances)`、`topologyAtLevel`、`simplifyRegionTopology/Layers` | 无，必须给容差 | `level 0` 返回源拓扑本身 | `336579ad`（2026-12-08） |
| 区域二进制 | 坐标按 `digits` 位小数取整 | `EncodeOptions.digits`、`verify: roundingGuard` | 不给 `digits`：逐位还原 | 默认路径，`Object.is` 级别相等 | `336579ad`；`roundingGuard` 首见 `9436a3f1` |
| 记录二进制 | 同上，但不删点 | `encodeRecords(records,{digits})` | 逐位还原 | 同上 | `73258666` |
| 高程图块 | 米换成 8 位像素的阶梯 | `encodeTerrainRgba`，`terrarium` / `terrain-rgb` | 取最近阶梯，无选项 | 解码方向无损 | `dc495b0f`（2026-12-10） |
| 高程单位 | 解码成 `Float32Array` | `toMetres`（`units.ts`） | 总是 Float32 | 无 | `36d5bbd5`（2026-12-20） |
| quantized-mesh | u/v/高程量化到 0..32767 | `decodeQuantizedMesh`、`quantizedMeshVertices` | 解码器保留量化数组 | 量化数组原样保留 | `36d5bbd5` |
| 编辑画笔 | 每次笔刷只在写回时取 float32 | `brushHeight` 的 `Math.fround` | 固定 | 无 | `90a9c164`（2026-12-14） |
| LOD 链 | 每 2^k 个节点取一个 | `lodChain(scene, levels)` | 4 级，1..8 | 每级顶点高程与颜色不重采样 | `3839a581`（2026-12-15） |
| 代理接口 | 输入范围上限 | `src/agent/spec.ts` 的 `limits` / 字段范围 | 见下 | 原始顶点留在 manifest | `ac46e3e4`（2026-12-17） |
| 古地理包 | DP 简化、去小块、填洞、坐标取整 | `tools/paleo/*` 里的常量 | 见下 | `juye` 不简化 | `d41c778c`（2026-12-18） |

## 一、`src/content`：简化与编码

### 显示简化（`336579ad`）

- 文件：`src/content/simplify.ts`、`detailRank.ts`、`topology.ts`。
- 机制：每条弧用 Douglas–Peucker 变薄一次，共享边界的区域、层级和时间片共用这条弧，所以边界保持共享。
  源码注释写明“只删点不移点，边界离源不超过容差”；会造成交叉、相切或穿过别的顶点的点会被保留，每一级仍是合法分区。
- 距离是框架单位下的平面距离，不是球面距离（`simplify.ts` 头注释）。
- 输入保持不变：`topologyAtLevel` 新建 `Float64Array`，`level === 0` 直接返回原拓扑。
- 标记：结果层带 `simplification: {method:'douglas-peucker', tolerance, source, nature:'display'}`，
  后续使用者能分辨这是显示用的简化，不是科学数据。
- 容差排序自 `1abe2d2e`（0.38，2026-12-20）起由 TS 的 `arcSignificance`（`significance.ts`）计算，不再依赖 regions WASM；`36cb4dd0`（0.41）收为一份 significance。
  这是同一计算的移植，我没有核对两条路径是否逐位一致（0.38 的提交说明未读）。

### 编码取整（`336579ad`，`roundingGuard` 首见 `9436a3f1`）

- `EncodeOptions.digits`：不给时找“能复现每个坐标的最少小数位”，没有这样的位数就写 64 位数。
  给了就是有损，且区域形式会丢掉取整后与前一点重合的点（`docs/content-0159.md` 的“Precision”一节）。
- `verify`：给了 `digits` 时调用；`roundingGuard`（`/content/repair`）解码、跑 `checkRegionTopology`，有问题就 `repairRegionLayer` 后重新编码，
  修不好就抛 `EncodingCheckError`（`.found` 含层号与级别）。不给 `digits` 的精确编码不检查。
- `LIMIT = 2 ** 50`：整数步长保持精确的上界（`encode.ts`）。
- 版本：`REGION_ENCODING_FORMAT` v1 全量写；v2（`32b27be9`，2026-12-08）把相同记录和形状只存一次，时间片多的地图自动选 v2。这是无损的去重。
- 取整后修复的实测，来自 `docs/data-0160.md`（新英格兰镇区 1602 个区域，`tests/unit/content-repair-0160.spec.ts`）：
  取整到 5/4/3/2 位后，自相交、重叠、T 形接点各有数个到数百个，修复后 5/4/3 位剩 0，2 位剩 1。每次修复约 150–480 ms。
  文档里的 `~110 m` 是 3 位小数在赤道的量级。
- 记录二进制（`73258666`）：取整时每个坐标离输入不超过 0.5·10^−digits，并且不丢任何位置（几何的点数不变），与区域形式不同。

## 二、`src/data`：地形与栅格

- `terrainTiles.ts`（`dc495b0f`）：`terrarium` 步长 1/256 m，`terrain-rgb` 步长 0.1 m，编码时 `Math.round`（半数向上）；
  `NaN` 与非有限值写成透明像素，解码回 `NaN`。这是格式本身的量化，不可选。
- `rgbDem.ts`（`36d5bbd5`）：注释明确“JPEG 与有损 WebP 不保留高度，不应存放编码 DEM”。库没有强制检查，只在文档里警告。
  浏览器路径经 `createImageBitmap` + 画布，设置了 `premultiplyAlpha:'none'`、`colorSpaceConversion:'none'`；PNG 不需要画布。
- `units.ts`（`36d5bbd5`）：`toMetres` 总是输出 `Float32Array`。存值是 Float32 时，缺测值也用 `Math.fround(nodata)` 比较（`nodata32`），
  避免因 float32 舍入把缺测当成数据。Float32 在 8848 m 附近的间隔约 1 mm，在 1 m 精度的 DEM 上不是主要损失，但超过 2^24 个整米单位的量就会丢整数。
  `ElevationGrid` 本身是 `Float32Array`（`src/editor/project.ts` 与 `terrainTiles.ts` 的 `defineElevationGrid` 都用它），所以所有进入网格的 DEM 都被降为 float32。
- `quantizedMesh.ts`（`36d5bbd5`）：解码器按 Cesium quantized-mesh-1.0 保留 `Uint16Array` 的 u/v/height；
  只有 `quantizedMeshVertices` 和 `rasterizeQuantizedMesh` 才换成经纬度和米。头部的地心笛卡尔坐标原样携带，不重新解释。
  高程分辨率是 `(maximumHeight − minimumHeight) / 32767`，由数据提供方决定。
- `reliefWindow.ts`（`d41c778c`）：`values` 为 `Float32Array`，`sourceIndex` 为 `Uint8Array`，对 COG 层组合出“exact-sample”窗口；
  读取小于 `65536` 字节的块共享对齐缓存，更长的读取精确取，缓存块不外送（返回拷贝）。
- `imageWindowRows.ts`（`d41c778c`）：覆盖面积权重保持双精度，注释说明四邻居顺序与最终取整对半透明边缘有影响。
- `cog.ts`（`36d5bbd5`）：采样类型按源文件的 `bits` 与 `format` 选 `Float32Array`、`Float64Array`、`Int16Array` 等，不强转；`Float64` 栅格保留双精度直到 `toMetres`。

## 三、`src/editor`、`src/worlds`

- `brushHeight.ts`（`90a9c164`）：二次衰减的增量用 double 计算，结果只在写回时 `Math.fround` 一次（“rounded once per brush application”）。
  网格是 float32，所以反复多次的小笔刷每次都会累积 float32 舍入。没有测量这个累积量。
- `project.ts`：`encodeProject` 把非有限值写成 `null`，`decodeProject` 读回 `NaN`；其余值经 JSON 文本，float32 值先转 double 再写，读回 `Float32Array.from`，往返无损。
  `version: 1`；只检查有限值和经纬度范围，不检查网格量化。
- `session.ts`：会话日志“Full precision”：`-0`、`NaN`、`±Infinity` 和类型数组写成 `$num` / `$typed` / `$esc` 标记对象，读回逐位相同。
  有限数用 JSON 的最短往返文本。这是明确保留的无损选择。
- 拓扑编辑（`sharedTopology`，`7e44ae08`，2026-12-11）：共享顶点只按“完全重合”判定，没有容差拓扑；
  `docs/edit-0180.md:272` 写明容差拓扑需宿主自己实现 `EditTopology`。
  `837cfd80`（0.49）加入 `src/editor/regionEdits.ts`、`src/worlds/diff.ts`、`tools/packs/diff.ts`，比较精度见第九节：它们是逐位比较，没有数值容差。

## 四、`src/production`、`src/agent`

- `lodChain`（`3839a581`）：“exact grid decimation”：第 k 级取最细网格每 2^k 个节点，顶点带最细的高程和颜色，不重采样。
  停止条件：`segments` 小于 12 或为奇数，或 `n % s !== 0`；级数限 1..8，默认 4。缺 `elevations` 时抛错。
  损失是几何分辨率（丢节点），不是数值；高频特征（窄谷、小岛）可能整体消失，没有误差界。
- `gltf.ts`、`stl.ts`、`unreal.ts`：位置、法线、UV 为 `Float32Array`；STL 用 `setFloat32`。文件格式规定了 float32，不可选。
  `unreal.ts` 用 `shortestEdge` 检查退化边（只读到函数声明，没读阈值）。
- `src/agent/spec.ts`（`ac46e3e4`）列出的上限与量程，都是拒绝而不是静默截断：
  `segments` 为偶数 12..768（默认 64）；图像宽高偶数 32..4096；地图 512 个点、256 条线、20000 个线顶点；
  `maxVisited` 1..5000，达到后未确定的格子返回 `unknown`；视频 `fps` 1..60、`seconds` 0.1..300。
- 代理在地图上“GeoJSON 采样并在接缝处拆线；原始顶点留在 `manifest.scene`”（`spec.ts` 的 `map` 一节），即显示采样有损、输入保留。
- `src/agent/hex.ts`：SVG 里坐标 `toFixed(2)`，代价标签 `toPrecision(4)`。只影响显示，内部 `cost` 不变。
- 产物写入只进宿主指定根目录下的新子目录（`AGENTS.md` “无头操作”；`output.ts` 校验目录名）。

## 五、`tools/paleo` 古地理包管线

这些是离线、一次性的数据生产脚本（`d41c778c` 首见）。对应的 `public/packs/paleo/*` 目前未提交。

| 包 | 降精度动作 | 数值 | 来源 |
| --- | --- | --- | --- |
| `aral` | DP 简化（`preserve_topology=True`） | `simplifyDeg = 0.0004°`，约 1.6 个像素，≤ 45 m | `tools/paleo/aral/stages.json`、`build.py:277` |
| `aral` | 丢弃小斑块 | `minComponentKm2 = 1.0` | `stages.json` |
| `aral` | 填洞 | `holeFillKm2 = 0.25`；1989 年约 23 万个斑点缝隙、686 km² | `build.py:286` |
| `aral` | 坐标取整 | `precisionDeg = 1e-5`；`verify.py:132` 检查不超过 5 位 | `stages.json`、`verify.py` |
| `bonneville` | DP 简化 | `HIGHSTAND_TOL_M = 10`（原始 UGRC 多边形 120 万顶点）；注释称“为适应 4 MB 文件上限” | `extract.py:5,38`，`MAX_BYTES = 4 * 1024 * 1024` |
| `bonneville` | 坐标取整 | `digits=5` | `common.py:92` |
| `paratethys` | 轮廓 `approxPolyDP` | `SIMPLIFY_PX = 0.25` 个源像素（约 0.8 km），先 `UPSAMPLE` | `extract.py:34,177` |
| `paratethys` | 坐标取整 | `np.round(..., 5)` | `extract.py:189` |
| `megachad` | 坐标取整 | `Math.round(v * 1e6) / 1e6` | `build.ts:115` |
| `agassiz` | 坐标取整 | `round(v, 6)` | `extract.py:64` |
| `messinian` | 追踪后简化 | `simplifyKm = 4`（写在 `meta.json` 的不确定度里，未核对代码里的对应变量） | `meta.json:78` |
| `juye` | 不简化、不去小块、不填洞 | 每层“烧回”源像素掩膜 | `build.py:22,99` |
| `reference.ts` | 参考灰度图降采样并量化到 8 位 | 步长 `ceil(max(cols,rows)/2048)`，块平均，gzip | `tools/paleo/reference.ts:24-44` |

保留的复核机制：`aral`、`agassiz`、`paratethys` 的 `verify.py` 都计算精度/召回、面积相对差；`reference.ts` 同时写 `sha256` 与 `decodedSha256`；
`aral` 的 `build.py:286` 声明“每项损失都按阶段列在索引和 `verification.json` 中，源栅格不变”。

## 六、已确认的缺口与矛盾

1. **注释与数值不符**：`tools/paleo/aral/build.py:8` 写“simplifyDeg（under one pixel）”，而 `stages.json` 的 0.0004° 比像素 `STEP = 0.00025°` 大 1.6 倍，
   同文件第 277 行已写成“1.6 pixels”。第 8 行的注释应改。
2. **大小上限驱动精度**：`bonneville/extract.py` 的 DP 简化容差是为适应 4 MB 上限而定。
   保留原始轮廓供离线重建。
3. **区域取整没有默认守卫**：`digits` 有损，`verify: roundingGuard` 是可选。只给 `digits` 不会自动检查拓扑。
4. **网格一律 float32**：`ElevationGrid`、`toMetres`、`reliefWindow`、编辑器项目都是 float32；COG 的 float64 源在进入网格时降精度，没有选项保留 double。
   没有任何文档给出累计误差界。
5. **编辑累积误差未测**：`brushHeight` 每次笔刷 `fround`，没有测试或文档量化多次笔刷后的漂移。
6. **LOD 无误差界**：`lodChain` 没有输出每一级相对最细级的最大高程差。
7. **简化容差单位**：`simplifyRegionTopology` 用平面框架单位；对高纬度或跨日界线的分区，一个容差对应的球面距离随位置变化，文档没有给换算。
8. **DEM 编码的有损检查缺失**：`rgbDem.ts` 只在注释里警告 JPEG/有损 WebP，不检测。
9. **`messinian` 的 `simplifyKm: 4`** 只出现在 `meta.json`，我没有找到使用它的代码，不能确认它实际生效。

## 七、第一轮遗留问题的状态

第六节第 1–9 条在本轮没有被改动或推翻；第 9 条（`messinian` 的 `simplifyKm`）和第 2 条（4 MB 上限）仍需所有者决定。
第 3 条的补充：`src/editor/regionEdits.ts` 的编辑在前后都调用 `checkRegionTopology`，默认 `policy: 'reject'`，所以编辑路径有默认守卫，
没有守卫的只是 `encode` 的 `digits`。

## 八、服务端、集成与适配器（本轮补查）

整体结论：这三处都不做坐标取整或量化，没有降精度步骤。有损只发生在“显示映射”和“缓存/传输”上。

| 模块 | 读到的内容 | 精度与有损点 | 离线/实时控制 |
| --- | --- | --- | --- |
| `src/server/http.ts`（`86a7cab8`，2026-12-05） | 只读 JSON 端点辅助：`cacheControl/cacheHeaders`、`sendJson`、`sendCached`（ETag、304、gzip/br 直通）、`parseOffsetPage`、`parseBbox`、`parseByteRange`、`readOnlyHandler`、`abortOnClose`、`relayValidator`。不碰数据库，文件头注释写明存储由应用负责 | `sendJson` 用 `JSON.stringify`，数字取最短往返文本，不丢位；`parseOffsetPage` 的 `limit` 会被截到 `max`，游标限 9 位十进制 | 三个缓存预设：`NO_STORE`、`IMMUTABLE_RELEASE`（浏览器 5 分钟，CDN 1 天，过期可用 7 天）、`MUTABLE_CONTENT`（60 秒/5 分钟/1 天）；`stale-while-revalidate`、`stale-if-error` 可单独设；客户端断开用 `abortOnClose` 取消 |
| `src/integrations/cesium.ts`（`15e68724`，2026-11-25） | `mountCesium` 把 `Camera` 的 `zoom` 换成高度 `半径×4/2^(zoom−1)`，固定俯视 | 视角换算是近似：只设位置，没有倾角、方位和视场换算，所以 Cesium 里的“同一 zoom”与 Orbcraft 的画面范围不保证一致；`Polygon` 的洞保留，`perPositionHeight` 仅在有第三维时开启 | `requestRenderMode: true`、`maximumRenderTimeChange: Infinity`：只在需要时渲染；`resolutionScale` 取 `min(devicePixelRatio, quality.pixelRatio)`；Cesium 资源基址由宿主给，只能设一个 |
| `src/integrations/itowns.ts` | 平面模式把纬度夹在 ±85.0511°，投影到 EPSG:3857 | 夹值把极地要素改动位置（高于 85.0511° 的点被拉回），不是误差界内的取整；球面范围 `6378137×4/2^(zoom−1)`，半径写死为 WGS84 | 无独立缓存控制 |
| `src/integrations/three-globe.ts` | 多种几何拆成点/路径/多边形交给 three-globe | 点半径固定 0.4；没有数值降采样 | `visibilitychange` 时暂停绘制；`animateIn` 与过渡时长全部置 0 |
| `src/integrations/tileLayer.ts`（`7e53cd1d`，2026-12-17） | 3D Tiles 通过 `3d-tiles-renderer` 接入 | `errorTarget` 默认 12 像素（屏幕空间误差，越大越粗）；`maxBytes` 默认 128 MiB，LRU，超出后卸载 | 这是实时 LOD 的唯一控制。`onError` 回调失败只写 `console.error`，不影响渲染 |
| `src/integrations/{maplibre,openglobus,engines,backend,bridges,tiles,procedural,visual}.ts` | 都在 2–22 行，是类型和转发 | 未发现取整 | 无 |
| `src/adapters/index.ts`、`thematic.ts`（`15e68724`） | `fromLegacyView/toLegacyView`（`[纬度, 经度]` ↔ `{经度, 纬度}`，`bearing` 双向携带）；`choroplethLayer`、`greatCircleArcLayer`、`flowLayer`、`gridFlowField` | `choroplethLayer` 走 `sphericalMapCollection`，是“显示用较小球面解释”，洞保留；`greatCircleArcLayer` 的 `stepDegrees` 取 0.1–180，默认 3°，弧段数 `ceil(角距/step)`，是线性插值的折线，不是曲线；对径点抛错；`flowLayer` 是显式的步进积分（欧拉型，每步用当前位置的速度），`steps` 为正整数，每步角度 ≥ π 抛错 | 步数与步长由调用方给，没有自适应；缺测或静风格子终止轨迹 |

我没有运行这些适配器，也没有核对 Cesium/iTowns/three-globe 的内部取整；这些引擎是可选依赖，按 `AGENTS.md` 的要求，
“可选适配器存在”不等于“集成已验证”。

## 九、差异、合并与编辑的比较精度

- `src/content/docPath.ts` 的 `sameDocValue`：`===` 为真即相同；`NaN` 与 `NaN` 视为相同；类型化数组要求同一构造函数、同长度，逐元素 `!==`
  （`NaN` 对 `NaN` 算同）。没有容差，`-0` 与 `0` 在 `===` 下相同，所以不区分正负零。
- `src/content/packDiff.ts`：`diffDocuments` 的头注释保证 `applyDocOps(a, diffDocuments(a,b))` 等于 `b`；合并中 `o === t` 即无冲突，否则按 `prefer`
  （`ours`/`theirs`/`base`/`provenance`）取一边，或报告 `add-add`、`delete-change`、`both-changed` 冲突。没有数值近似合并，不会对两边的浮点做平均。
- `src/worlds/diff.ts`（`837cfd80`）：世界项目的图层和要素按 `id` 对齐，地形网格 `terrain` 规则为 `null`，即整块当作一个值比较（`Float32Array` 逐元素比较）。
  所以高程网格上任何一格不同都会让整个地形字段“已改变”，没有按格的差异，也没有容差。
- `tools/packs/diff.ts`：命令行入口。退出码 0 无差异/干净合并，1 有差异/冲突/新问题，2 用法或读取错误；`--out` 写入前要 `--force` 才能覆盖已有文件，
  默认不写盘。合并包后重新校验 `validateContentPack`，只报告合并新增的问题。世界项目合并结果用 `encodeProject`，往返无损（见第三节）。
- `src/editor/regionEdits.ts`：`snap` 默认 0（精确重合），非 0 才吸附；吸附单位是坐标单位（度或平面单位），不是米。编辑前后用 `checkRegionTopology` 对比，
  新增问题则 `reject`（抛 `RegionEditError`）或 `report`（返回）。没有精度损失，但有“是否拒绝”的行为控制。

## 十、流式、缓存、持久化与点位读写（`src/data`）

### 精度

- `shapefile.ts` 按 `getFloat64` 读 x/y/z，双精度；`mvt.ts` 属性可是 `float`（32 位，`getFloat32`）或 `double`，按文件声明保留，
  但 MVT 的几何本身是图块内整数坐标（`extent` 取自图层），解码后换成经纬度，量化由数据提供方决定。
- `topojson.ts` 的头注释：量化拓扑（有 `transform`）的弧是差分编码、绝对位置量化，输入不被修改；量化步长来自文件的 `transform.scale`。
- `pointWriters.ts`：写出时数字用 `String(value)`（最短往返文本），`-0` 写成 0（坐标）或保留 `-0`（属性）；写不出能被读回的值时抛错，而不是丢弃或改变（文件头注释）；
  非有限数抛 `RangeError`。所以导出点位文件是无损的，除非目标格式本身限制。
- `shards.ts`：`hashShardPrefix`（SHA-256 前缀）、`prefixShardKey`、范围分片；分片范围必须有序且不重叠，否则抛错，不会返回错的记录。

### 实时与离线控制

| 控制 | 默认值 | 位置 | 限制 |
| --- | --- | --- | --- |
| 字节上限 | 调用方必须给 `maximumBytes` | `readStreamArtifact`、`readBoundedStream`（`d6d45c91`，2026-11-26） | 超出抛 `ByteLimitError`；`gzip.maximumEncodedBytes` 可独立限制编码体；已知长度时只分配一次 |
| 超时与取消 | `timeoutMs` 与 `AbortSignal` 可选 | `StreamArtifactOptions` | 取消时关闭 reader，不留半个缓冲 |
| 重试 | 总尝试 2 次，重试 408、429、5xx 与网络错误；等待默认 100 ms；`Retry-After` 上限 30 s | `fetchWithRetry`（`86a7cab8`） | `retryNetworkErrors` 默认 true，重放可能重复服务端工作；`wait` 可挂到“等到上线”上 |
| 退避 | `baseMs` 250、`factor` 2、`maxMs` 15 000、满抖动 | `backoffDelay`（`network.ts`，`36d5bbd5`） | 可传种子随机源以复现 |
| 联网状态 | `navigator.onLine`，否则 true | `NetworkStatus`、`watchOnline` | 状态为 `idle/loading/retrying/degraded/offline`；连续失败 3 次为 `degraded`。`onLine` 只表示有网卡连接，不保证能到达服务器 |
| 哈希校验 | 给了 `sha256` 才校验 | `fetchVerified`、`VerifiedFile` | 校验的是传输字节，`sourceSha256` 校验解码后字节；字节数也检查，但仅在 gzip 体到达时检查编码体大小 |
| 内存缓存 | 无默认预算，必须给 `maxBytes` | `ByteCache`（`d6d45c91`） | LRU 或 FIFO；`maxAgeMs` 过期；在飞的加载对调用者生效，但删除/清空后不写入；大于预算的值不存 |
| 条件请求 | 有强 ETag 才保留 | `cache.ts` 的轮询资源与范围读取 | 用 `If-None-Match`/`If-Match`；范围响应必须带强 ETag，或调用方给 `version`，否则拒绝保留 |
| 瓦片队列 | 并发 6 | `tileQueue.ts` | 高优先级先启动；同键共享一次加载；每帧 `retain(keys)` 取消离开视野的加载 |
| 瓦片内存缓存 | 软预算 | `TileCache`（`tileStore.ts`） | 当前帧固定的瓦片不被逐出，单帧可超预算，视图移开后收缩 |
| 持久层 | IndexedDB，`maxBytes` 256 MiB，配额占比 0.25，剩余配额 < 16 MiB 时跳过写入，操作超时 1500 ms | `PersistentByteStore`（`0eb942dc`，2026-12-06） | 失败即放行（未命中或跳过写入），不阻塞网络；Node/Bun/worker 无 IndexedDB 时用有界内存存储，会话间不保留 |
| 离线副本 | Cache Storage | `cacheVerified`、`networkFirst`、`pruneCacheStorage` | `cacheVerified` 先校验已存副本，失败则删除重下，下载校验通过才写入；`networkFirst` 网络 2xx 才用，否则回退到已存副本，都没有则抛错；浏览器可能在存储紧张时自行清掉 |
| 分辨率预算 | 调用方给 `budget` | `residency.ts` | 每个绘制项保留最低级（可超预算），其余按“每字节增益”分配 |

`pmtiles.ts` 仅 4 行：`pmtilesSource` 动态加载 `pmtiles` 并返回 `read(z,x,y)` 与 `header()`，没有自带缓存或重试，也不检查哈希。
离线使用需要宿主在前面放持久层，这不是自动的。

局限：我没有跑这些缓存与网络路径，上表的默认值全部来自源码；`points.ts` 的 KML 不支持 `NetworkLink`、`GroundOverlay`、`PhotoOverlay`、
`ScreenOverlay`、`Model`、`Track`、`MultiTrack`（`UNSUPPORTED_KML`），遇到这些元素会走“不支持”路径（具体是跳过还是抛错没有读）。

## 十一、`native/graph`

- `native/graph/src/{lib.rs,view.rs}`（`534d6672`，2026-11-29）：`lib.rs` 只在 `wasm32` 目标下引入 `view` 模块；`view.rs` 的坐标、缩放和范围全部是 `f64`，节点 id、颜色与选中标记是 `u32`。
  没有 `f32`。
- `view.rs` 只有视图操作（`pan`、`zoom`、`fit`、`focus`、`pick`、`label_density`、`draw`）和“树状布局”：节点 `x = depth × 240`。
  我没有发现迭代式力导向布局，所以不存在收敛容差或随机种子；布局是确定性的，由深度和遍历顺序决定。
- `native/graph/graph.sha256` 存在，用于核对构建产物；我没有重新计算或比对。
- 另有 `src/bin/catalogue.rs`，没有读。

## 十二、`tools/solar` 与 `public/packs/solar/*` 的量化

这些都是离线、一次性或可复现的生产脚本（`d41c778c`，2026-12-18 首见），输出目录里 `small-bodies`、`states`、`surfaces`、`moon-elements` 是未跟踪文件，
`sbdb` 下 `identity.json`、`identity.py`、`__pycache__` 也未跟踪。`__pycache__` 目录不应进仓库，需要加入忽略（我只改本文档，没有动 `.gitignore`）。

| 包 | 量化或取整 | 数值 | 精确路径或复核 |
| --- | --- | --- | --- |
| `surfaces` 颜色 | 先缩放到 RGB 浮点，再 `rint` 取整到 8 位；WebP 有损质量 90，method 6 | 宽度 512/2048/4096/8192，不超过源宽 | 带显式覆盖掩膜的 3 通道颜色在文件小于 60 MB（`LOSSLESS_MAX_BYTES`）时存无损 WebP，且校验像素往返；每个文件记录 PSNR、平均/最大绝对误差，边缘指标 |
| `surfaces` 高程 | 面积加权平均后 `rint`（偶数舍入）为 `int16`，缺测 −32768 | 宽度 1024/4096/8192；整米量级的步长 | 覆盖率 ≥ 0.5 才算有值；超出 int16 范围抛错；记录 `decodedSha256` 和缺测比例。8192 宽以上不会被放大 |
| `surfaces` 水面 | 16 个子格计数 → 面积份额 → 8 位，偶数舍入 | 水份额步长 1/255 | 构建时检查 `land×255//16` 能无损还原源值；记录 `waterAreaShare` |
| `surfaces` 单文件 | 小于 90 MB（`MAX_FILE_BYTES`） | | 这是托管上限驱动的约束 |
| `states` | 位置 km、速度 km/s，写成 `JSON.stringify` 的双精度文本 | 无取整 | `verify.py` 与独立的 CSPICE 比较：位置 1e-6 km（1 mm）或 1e-15×距离，速度 1e-9 km/s；同输入字节级可复现 |
| `small-bodies` | SBDB 直取，不换算 | 无取整 | `verify` 从原始响应重新推导所有值并查哈希；身份靠 Solar 帧 id 与 NAIF，不靠名称；原始响应留在 `.local`，不发布 |
| `moon-elements` | JPL 页面解析；儒略日 `Math.round(×1e6)/1e6`（约 0.086 秒） | 小数点后 6 位 | 页面字节有固定 SHA-256，改动即失败；`verify.mjs` 做字节级重建；“<0.0002”等上限值放到 `gmUpperLimitM3S2`，不写成测量值 |
| `mpcorb` | README 写“Float64 轨道块”，二进制分片保留双精度 | 无量化 | 构建核对归档与各分片的 SHA-256，及两边记录数；归档与解出文件共约 1.07 GB |
| `sbdb` | 保留 JPL 每一行物理参数（值、单位、1σ、参考、备注） | 无取整 | 原始响应与时间戳在 `raw/`；身份由 `identity.json` 固定 |

提示：`surfaces/polar_display.py` 会把部分极区像素改成“显示用”水份额（`water_count_added`），这是展示修补，不是科学数据；
它在 `provenance.json` 里单独记录。我读到了改动计数，但没有读其选取像素的判据。

## 十三、仍未覆盖或未核对

- `src/production` 的 `svg/*`、`webgpu*.ts`、`wgpu.ts` 和视频编码器的量化（如 8 位色彩与有损编码）。
- `native/graph/src/bin/catalogue.rs`，以及 `graph.sha256` 与产物的一致性。
- `src/data/points.ts` 对 KML 不支持元素的具体行为，`mvt.ts` 的几何量化到经纬度的转换细节。
- `src/server/http.ts` 只读到前 140 行的实现；后半部分只看了导出与限制。
- `public/packs/solar/mpcorb/build.py` 的取整，只读了 README，没有读脚本。
- `tools/solar/surfaces` 的 `polar_display.py` 判据；`tools/solar/{catalog,earthOceanSeeds,epochs,giants,inner,lighting,lunar-mars,minor,moons,rings}` 没有读。
- 所有“实测”数字都来自仓库已有文档，本次没有重新运行任何测试、构建或脚本；离线与实时控制的默认值全部是读源码得到的。
