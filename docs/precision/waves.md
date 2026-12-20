# 浅水与地震波：Float64 离线路径

核对时间：2026-12-21，分支 `next`。范围只含浅水层与地震场两个求解器。

## 现状

仓库里没有 `src/simulation/shallowWater*.ts` 或 `seismic*.ts`。真实求解器在：

- 浅水：`src/simulation/planetForces/fluid.ts`（TS 参考与回退），`src/native/shallowWater.ts` 加 `native/compute/shallow_water.rs`（WASM）。
- 地震：`src/simulation/planetForces/seismic.ts`，`src/native/seismic.ts` 加 `native/compute/seismic.rs`。

实时路径存 Float32：`u`、`v`、`bed`、`w`、`wt`。浅水的 `h` 已是 Float64。浅水 WASM 内部以 Float64 计算，但每次调用把 `u`、`v` 窄回 Float32。

## 新增

| 文件 | 内容 |
| --- | --- |
| `src/simulation/shallowWaterPrecise.ts` | `createPreciseFluidLayer(grid, settings)`：`h`、`u`、`v`、裂口高程、面通量、限幅器、科氏面质量全部 Float64 |
| `src/simulation/seismicPrecise.ts` | `createPreciseSeismicField(grid, speed, q)`：`w`、`wt` 为 Float64 |

两者逐行移植对应的 TS 参考（方程、CFL 0.7 / 0.8、限幅、行平滑、震源队列、静止阈值）。

- 全程无 Float32 回写。传入的 Float32 河床或强迫数组按原值读取（Float32 值在 Float64 中精确）。
- 从不调用原生内核。选这条路径就是绕过 Float32 原生内核，所以"只在高精度时绕过"成立。
- 实时默认路径（`fluid.ts`、`seismic.ts`、`native/*`）没有改动，仍是 Float32 存储与原生自动分流。

## 验证

`tests/unit/precision-waves.test.ts`：

- 与强制 `ts` 后端的 Float32 参考对比：地震 `w` 相对差小于 1e-3，浅水 `h` 小于 1e-3。
- Float64 状态确实含非 Float32 可表示的值（没有被舍入回去）。
- 浅水总体积守恒到 1e-12 相对量级。
- 快照还原逐字相同，地震相同输入结果确定。

运行：`rtk bun test tests/unit/precision-waves.test.ts`。没有做实测速度基准，未测 GPU 路径。

## 接口边界

1. 浅水移植版没有 `motion()`（`signal`、`live`）、`surface()`、`bedChanged` 标志。河床变化须传入新数组引用，或自行新建层。
2. 地震移植版没有原生分支；`SeismicField` 接口里的 `w`、`wt` 类型是 `Float32Array`，`PreciseSeismicField` 为 `Float64Array`，不能直接替换。
3. `createPlanetForces` 尚未提供选择精度的开关，独立入口为 `@dajiaohuang/orbcraft/simulation/precise-waves`。
4. 两处实现与 `fluid.ts`、`seismic.ts` 存在重复。更干净的做法是把 `substep` 改为按数组类型泛型，但这要改不在本任务写入范围内的文件。
5. 原生 WASM 内核仍只有 Float32 存储版；Float64 版需要新的 Rust 内核，本次未做。
