# 古地形时期的 WASM 内核

`native/compute/epoch.rs` 是 PALEOMAP（Scotese）与 PaleoMIST 时期图层的 Rust/WASM 内核，
由 `bun native/build.ts build epoch` 生成 `src/native/epochBinary.ts`，加载器是 `src/native/epoch.ts`。
公开 API 不变：`terrainCells`、`paintEpochCells`、`paintTerrainEpoch`（`src/terrain/epochs.ts`）
默认按实测选择后端，`EpochPaintOptions.backend` 与 `terrainCells` 的第 7 个参数可以显式指定 `'auto' | 'wasm' | 'ts'`。

## 分工

| 部分 | 后端 | 理由 |
| --- | --- | --- |
| 格点到格心的平均、相邻年龄混合、水位偏移、冰厚 `max(0, ·)` | Rust `cells` | 每格固定 8 次读写，纯批处理 |
| 开阔海连通（4 邻接，东西向跨日界线，极行不互通） | Rust `ocean` | 队列复用像素槽，不另分配 |
| 格心山影与分级着色（陆、海、冰、内陆负地形） | Rust `paint` | 热点，占参考实现约 90% |
| 输入校验、经纬度种子转格号、色带与光照解析及默认值 | TypeScript | 与参考共用同一段代码，错误信息不变 |
| 色带、光照、盆地色、半径和夸张系数 | 数据参数 | Rust 中不写死任何色带。`packElevationPalette` 打包后传入，空色带交回 TS 参考 |
| 拉取、校验、解压、缓存（`createEpochReader`） | TypeScript | I/O 与哈希，不是计算热点 |

`paintTerrainEpoch` 在 WASM 路径上一次调用完成格心、海陆掩膜和像素，节点只拷入一次。
`paintEpochCells` 接收现成格心，`terrainCells` 可单独走内核。

## 精度

内核逐运算复刻 TypeScript 参考。全程用 Float64 并按相同顺序运算。以 `as u8` 对应 `Uint8Array` 写入，饱和截断，NaN 记 0。
山影钳位按 JS 的 `Math.min/Math.max` 传播 NaN，没有沿用 `light.rs` 的 `max/min`，因为后者会把 NaN 钳到边界。
实测结果逐字节一致，校验到 `Object.is`：

- 两套数据包全部帧的预览级，每帧都与下一帧以 0.4 混合，加 20 m 水位，见 `tests/unit/epoch-native.spec.ts`。
- 3601×1801、1201×601、1441×721 的整帧与混合，`differing` 列全为 0，见基准输出。
- 合成用例覆盖：节点配准（含 2×2 最小格网）、NaN 和 ±∞ 格作为缺测时保持透明、0 与 −0 的海平面基准、冰厚恰为 1 m 与 0.999 m、
  跨日界线才相连的海、极点种子 `[180, 0]` 与 `[-180, -90]`、东西向坡度模式、NaN 光照与钳位、
  月球半径、自定义四段色带及非整数盆地色、空色带回退。所有输入保持不变。

## 后端选择

`'auto'` 规则：实例已驻留时一律用 WASM。未驻留时，在 `EPOCH_WASM_MIN_CELLS = 360 × 180`（64 800 格，数据包预览级）及以上、
且 `hasWasm()` 为真时才编译。没有 WebAssembly 时自动走 TS。

依据是同机实测（i9-14900KF，Windows 10），每格是独立进程中首次调用的三次结果，单位 ms，
原始数据见 `.local/epoch-native/cold.txt`：

| 格网（格心） | JSC TS | JSC WASM | V8 TS | V8 WASM |
| --- | --- | --- | --- | --- |
| 64×32 | 1.8–2.3 | 6.6–8.3 | 2.3–2.9 | 3.4–3.6 |
| 128×64 | 2.7–3.0 | 5.0–5.3 | 4.0–4.6 | 3.8–7.9 |
| 256×128 | 5.2–6.8 | 6.9–12.1 | 7.2–9.7 | 4.4–4.6 |
| 360×180 预览 | 7.9–11.5 | 9.0–10.2 | 10.5–13.6 | 5.3–6.5 |

冷启动时，JSC 在 256×128 及以下由模块编译和内存增长吃掉收益，到 360×180 持平。V8 从 128×64 起即持平或更快。
阈值按较慢的引擎取在预览级，所以预览没有负收益。预热后两种引擎在预览级都快 2–3.5 倍（见下表）。
实例驻留后，16×8 这样的小格网也是 WASM 更快（预热中位数 0.007 ms，TS 为 0.016–0.020 ms），此时不再看阈值。

## 内存

- 8 个槽（`Vec<u64>`，8 字节对齐）只增不缩，同尺寸重复绘制不再分配，见单测 `memory: slots are reused`。
- 洪泛队列与 RGBA 共用槽 5，省去一份 4 B/格。
- 驻留上限 `setEpochKernelMemory(bytes)` 默认 128 MiB。单帧 3601×1801 驻留约 72 MiB，含混合约 105 MiB。
  超过上限时，调用结束就 `release()` 并丢弃实例，交给宿主回收；设为 0 时每次都回收。
  3601×1801 每次回收的代价是 V8 中位数 121 → 146 ms，JSC 152 → 175 ms，因此默认保留。
- 每次调用返回新拷贝，从不把实例内存视图交出去。TS 参考每次调用临时分配约 105 MiB（3601×1801，含 Float64 山影），
  WASM 路径在 JS 侧只分配结果拷贝 55.6 MiB。
- 状态查询：`epochKernelStats()`，返回驻留与否、当前和峰值内存、调用与回收次数。

## 实测

运行 `bun tools/perf/epoch-native.ts`（JSC）。V8 先用 `bun build tools/perf/epoch-native.ts --target=node --outfile .local/epoch-native/out/bench.mjs` 打包，
再用 `node .local/epoch-native/out/bench.mjs`。输入是 `public/packs/paleo/epochs` 的真实数据，参数与 atlas worker 相同：
地球平均半径、夸张 8 倍，PaleoMIST 用 `paleoOceanSeeds`。表中取 7 次中位数，单位 ms。原始输出在 `.local/epoch-native/results-{v8,jsc}.txt`。

| 调用 | V8 TS | V8 WASM | 倍数 | JSC TS | JSC WASM | 倍数 |
| --- | --- | --- | --- | --- | --- | --- |
| `paintTerrainEpoch` PALEOMAP 3601×1801 | 296.4 | 118.3 | 2.51 | 204.9 | 148.6 | 1.38 |
| 同上 +60 m 水位 | 277.6 | 125.2 | 2.22 | 209.3 | 154.2 | 1.36 |
| 混合 0→5 Ma 0.4，3601×1801 | 296.5 | 130.3 | 2.28 | 227.9 | 165.0 | 1.38 |
| `paintTerrainEpoch` PaleoMIST 1441×721（冰、种子） | 63.0 | 26.5 | 2.38 | 52.0 | 31.7 | 1.64 |
| 混合 20→22.5 ka 0.4，1441×721 | 65.2 | 28.8 | 2.26 | 64.7 | 33.5 | 1.93 |
| PALEOMAP 1201×601 | 30.4 | 13.8 | 2.20 | 23.0 | 16.4 | 1.40 |
| PALEOMAP 361×181 预览 | 3.17 | 1.26 | 2.51 | 2.99 | 1.43 | 2.08 |
| PaleoMIST 361×181 预览 | 5.77 | 1.63 | 3.55 | 4.32 | 1.67 | 2.58 |
| `createEarthPainter` 3601（缓存读取器，+25 m） | 292.5 | 128.0 | 2.29 | 293.6 | 156.6 | 1.88 |
| `createEarthPainter` PaleoMIST 1441 | 64.0 | 28.6 | 2.23 | 79.1 | 31.8 | 2.49 |
| `createEarthPainter` 361 预览 | 3.41 | 1.32 | 2.57 | 3.20 | 1.65 | 1.94 |

`createEarthPainter` 各行走的是 `src/paleo/atlas.ts` worker 的真实函数：校验拉取、解压、解码，再调用 `paintTerrainEpoch`。
拉取用桩函数从本地文件读，TS 基线是同一调用在删去 `WebAssembly` 的环境中的结果。

3601×1801 在 Rust 内的耗时分布（V8）：上传 1 ms，格心 7 ms，海陆掩膜 3–5 ms，着色约 95 ms，拷出 10 ms。
着色中山影约占 35 ms，色带插值约占 45 ms，两者都受逐格除法与开方限制。为保证逐字节一致，没有改成倒数乘法。

## 未选用的方案

- **GPU**：worker 里没有保证可用的上下文。f32 着色器无法逐字节复现 f64 参考，回读也要花时间。
  若只为显示，更好的做法是交给 Three 材质的山影统一量（`src/three/material.ts`）在着色时完成，同时上传海陆掩膜纹理。
  那是另一条显示管线，不在本次范围内。
- **SIMD128**：f64x2 可以在保持精确的前提下把除法和开方减半，预计着色再快 20–30%。
  但需要逐行两遍重排，并检测 SIMD 是否可用，留作后续。
- **改 `shadeTerrainCells`**：没有改动。它还服务于 `detailPixels` 的局部窗口，文件也有其他写者。
  内核的 `paint` 已经接受任意边界与 `wrap`，以后可以直接接入。
