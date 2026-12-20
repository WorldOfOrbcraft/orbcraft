# 开普勒方程：离线高精度偏近点角

核对时间：2026-12-21，分支 `next`。范围只含椭圆轨道（0 ≤ e < 1）的偏近点角求解。

## 现状

仓库里只有一个求解器：`src/simulation/kepler.ts` 的 `eccentricAnomaly(phase, e)`。它先用 `atan2(sin, cos)` 把相位折到 [-π, π]，再在单调括号内做 Newton，括号失败时二分，全程 Float64。
调用方：`simulation/climate.ts`、`orbitalPatterns.ts`、`orbits.ts`、`solar/elements.ts`。这个文件只含该函数，不与 `*Climate.ts` 共享，所以新路径直接加在同一文件。没有现成的高精度、双双精度或 BigInt 求解器，也没有 Halley 或 Markley 变体可复用。

## 新增（同文件，不改默认路径）

| 导出 | 作用 |
| --- | --- |
| `solveEccentricAnomalyPrecise(phase, e, {bits?, maxIterations?})` | 返回 `{E, lo, meanAnomaly, residual, iterations, bits}` |
| `eccentricAnomalyPrecise(phase, e, bits = 128)` | 只返回 `E`（Float64，正确舍入） |
| `PreciseEccentricAnomalyOptions`、`PreciseEccentricAnomaly` | 类型 |

实现：BigInt 定点（值 × 2^(bits+64)），π 用 Machin 公式按需计算并缓存，sin/cos 用 Taylor 级数，相位折叠用真实 2π 做 BigInt 整数除法（超过 2^53 的相位也精确）。
起点取实时解，再在 [-π, π] 括号内做 Newton，越界即二分；步长小于 2^-(bits-8) 停止。`residual` 是定点下的 |E − e sin E − M|，`lo` 是 E 之外的低位（E + lo 约有 bits 位精度）。
`bits` 范围 64–512，默认 128。e 不在 [0, 1) 或 phase 非有限时抛 `RangeError`。
实时路径（`eccentricAnomaly`）一字未改，也不引用新代码；新代码只在被显式导入时才进包。

## 精度与代价

同输入下 Float64 实时解对精确解的相对差（本机一次测量）：

| 工况 | 最大 \|快 − 精\| / \|E\| |
| --- | --- |
| e ≤ 0.99，M 从 0.01 到 3.1 | 6.5e-16 |
| e = 1 − 1e-12，M 从 1e-12 到 3 | 7.1e-9 |
| e = 1 − 2^-53，M 从 1e-15 到 3 | 9.2e-7 |

近抛物线、小平近点角时 `E − e sin E` 在 Float64 里整体相消，所以实时解丢位；离线解残差约 1e-58（bits = 128）。
耗时：实时约 0.25 µs/次，离线约 125 µs/次（e = 0.5，Bun，本机），慢约 500 倍，只适合离线核对、批量生成表和测试基准。

## 验证

`tests/unit/precision-orbit.test.ts`：

- 普通轨道与实时解一致（< 2e-15），残差 < 2^-120。
- bits 128 与 256 结果逐位相同，256 位残差 < 2^-240。
- 近抛物线（e = 1 − 2^-53，M 低到 1e-15）与立方级数对照，相对误差 < 1e-12。
- 对称性 E(−M) = −E(M)，周期缠绕（±k 整圈、±π 接缝），2^60 与 −2^80 的相位。
- 2^60 用 75 位十进制 π 独立折叠，与 `meanAnomaly` 差 < 1e-15。
- 非法 e、NaN、bits 的错误路径。

未测：e ≥ 1（双曲、抛物线）不在范围内；GPU 与 Rust/WASM 路径没有对应的偏近点角求解器，也未接入。
