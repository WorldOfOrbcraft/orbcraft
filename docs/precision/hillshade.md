# 光栅 hillshade：Float64 离线路径

核对时间：2026-12-21，分支 `main`（基点 `a208b27f`）。关闭 `render.md` 中 #14 与缺口 12：float32 hillshade 对 float64 的差别没有测量，也没有 float64 路径。

## 现状（实时，未改）

- `hillshadeGrid`（`src/terrain/hillshadeGrid.ts`）：有 WebAssembly 时走 `hillshadeGridF32`（与 Rust 内核逐位相同）。它把输入高度先收窄为 Float32 再算差分，输出 Float32Array。
- `backend: 'ts'` 或无 WASM：`src/terrain/shade.ts` 的 `hillshadeGridInto`，算术本来是 binary64，只是输出存成 Float32Array。
- 这两条的默认行为、返回类型、字节输出在本次改动中都没变。

## 新增：`precision: 'f64'`

`HillshadeGridOptions.precision?: 'f32' | 'f64'`（`src/terrain/hillshade.ts`），默认等于 `'f32'`。

| 调用 | `'f64'` 的行为 |
| --- | --- |
| `hillshadeGrid`（`./terrain`） | 永远走 TS 内核 `hillshadeGridInto`，返回 `Float64Array`；`backend: 'wasm'` 抛 `RangeError`（没有 f64 WASM 内核） |
| `hillshadeGrid`（`./terrain/shade`） | 同上，输出数组为 Float64Array |
| `shadeElevationGrid`（两处） | 用未舍入的 f64 阴影与调色板相乘，输出仍是 RGBA 字节 |
| `hillshadeGridInto`、`visitGridSlopes` | 调用方自备 Float64Array 即可；本来就接受任意可索引输出 |

- 输入按原值读取：传 `Float64Array` 高度，不经 Float32 收窄。`ElevationGrid` 自身仍是 Float32Array 存储，要保留 f64 高度须传 `ElevationGridView`（`values: ArrayLike<number>`）。
- 与 f32 路径共用同一份无损结构：`visitGridSlopes` 的差分、边缘单侧、缺测邻居、日界线回绕、`minCosLatitude`、`GridBand` 分带。分带拼接与整幅逐位相同（测试覆盖 f64 输出）。
- 非法值（如 `'f16'`）在 `resolveHillshadeGrid` 抛 `RangeError`。
- 不改 `src/native`、`native/compute`、GPU/GLSL 路径。

## 实测误差

`tests/unit/precision-hillshade.test.ts`，合成地形：月球半径 1 737 400 m，约 300 m 节点间距，高度约 8123.456789 m，起伏 ±2 cm，垂直夸张 3000。对 interior 节点与按契约独立写出的 binary64 公式比较，阴影最大绝对误差：

| 路径 | 最大 \|shade − 参考\| |
| --- | --- |
| `precision: 'f64'` | 2.2e-16 |
| 实时内核（`hillshadeGridF32`，输入与输出都是 f32） | 2.45e-3 |
| `backend: 'ts'` 的 f32 输出（只舍入存储） | 6.0e-8 |

读法：f32 内核的主要损失在高度输入收窄（8123 m 处 ulp 约 1e-3 m，远大于 2 cm 起伏的差分），不在阴影存储。起伏相对高度越小、夸张越大，差距越大；平常地形（起伏数百米）影响会小得多，这里只测了这一个构造，没有测真实 DEM。着色字节：`shadeElevationGrid` 的 f64 与 f32(TS 后端) 最大差 0 字节；与 WASM 内核的字节差异未测。

## 验证

`rtk bun test tests/unit/precision-hillshade.test.ts`（5 项）：f64 对独立参考、确定性与后端一致、`'wasm'` 被拒、默认路径不变、分带逐位拼接、缺测与回绕、着色字节。同时回归 `raster-contract.spec.ts`、`geo-0240.spec.ts` 通过。

## 分带和后端边界

同步与异步分带均支持 f64。颜色回调按 ArrayLike<number> 读取，最终像素仍为 RGBA8。无 Worker 分带回归与同步输出逐字节相同。原生、GPU、CUDA 没有新增 f64 内核。
