# 浅水与地震波：Float64 离线路径

核对时间：2026-12-21，分支 `main`（基点 a208b27f）。范围只含浅水层与地震场两个求解器及其工厂。

## 现状

仓库里没有 `src/simulation/shallowWater*.ts` 或 `seismic*.ts` 的原版。真实求解器在：

- 浅水：`src/simulation/planetForces/fluid.ts`（TS 参考与回退），`src/native/shallowWater.ts` 加 `native/compute/shallow_water.rs`（WASM）。
- 地震：`src/simulation/planetForces/seismic.ts`，`src/native/seismic.ts` 加 `native/compute/seismic.rs`。

实时路径存 Float32：`u`、`v`、`bed`、`w`、`wt`。浅水的 `h` 已是 Float64。浅水 WASM 内部以 Float64 计算，但每次调用把 `u`、`v` 窄回 Float32。

## 新增

| 文件 | 内容 |
| --- | --- |
| `src/simulation/shallowWaterPrecise.ts` | `createPreciseFluidLayer(grid, settings)`：`h`、`u`、`v`、裂口高程、面通量、限幅器、科氏面质量全部 Float64。完整实现 `FluidLayer`：`live`、`signal`、`surface()`、`bedChanged`、`snapshot()` 与实时层一致 |
| `src/simulation/seismicPrecise.ts` | `createPreciseSeismicField(grid, speed, q)`：`w`、`wt` 为 Float64，实现 `SeismicField` 的全部成员 |
| `src/simulation/planetForces/waveFields.ts` | `createWaveFluid`、`createWaveSeismic`、`checkWavePrecision`、类型 `WavePrecision = 'realtime' \| 'offline'`：同一接口下选择实现 |

两个精确层逐行移植对应的 TS 参考（方程、CFL 0.7 / 0.8、限幅、震源队列、静止阈值），行平滑直接调用 `grid.ts` 的 `smoothReducedRows`，运动量与表面位移分别调用 `fluid.ts` 导出的 `fluidMotion`、`fluidSurface`。这几处与实时层共用同一份代码，只有数组类型不同。

- 全程无 Float32 回写。传入的 Float32 河床或强迫数组按原值读取（Float32 值在 Float64 中精确）。
- 从不调用原生内核。选这条路径就是绕过 Float32 原生内核。选 offline 时 `backend` 选项被忽略。
- 实时默认路径（`createFluidLayer`、`createSeismicField`、`native/*`）的求解没有改动。
- `FluidLayer.u/v`、`SeismicField.w/wt` 的类型放宽为 `Float32Array | Float64Array`。`createFluidLayer`、`createSeismicField` 返回的对象仍是 Float32 数组。`thermal.advect`、`removeMean`、`smoothReducedRows(bed)` 的参数相应放宽。

## 行星模拟的接入

`createPlanetForces({..., precision})`：

| precision | 浅水 `u`、`v` | 地震 `w`、`wt` | 原生内核 |
| --- | --- | --- | --- |
| 省略或 `'realtime'` | Float32 | Float32 | 按 `backend` 自动分流 |
| `'offline'` | Float64 | Float64 | 不使用 |

返回对象有只读的 `precision`。非法值抛 `RangeError`。可以写 `precision: executionProfile(mode).mode`。工厂 `createWaveFluid`、`createWaveSeismic` 也经 `@dajiaohuang/orbcraft/simulation/precise-waves` 导出，供不经 `createPlanetForces` 的调用者使用。

离线模式下仍为 Float32 的部分：河床 `bed`、`heightDelta`、源高程，以及发布给渲染的显示数组 `wave`、`water`、`shake`。它们是输入或显示量，不参与波场递推。`PlanetForces.checkpoint()` 对离线层同样可还原。

## 验证

`tests/unit/precision-waves.test.ts`（5 项，`rtk bun test tests/unit/precision-waves.test.ts` 全部通过）：

- 与强制 `ts` 后端的 Float32 参考对比：地震 `w` 相对差小于 1e-3，浅水 `h` 小于 1e-3。
- Float64 状态确实含非 Float32 可表示的值（没有被舍入回去）。
- 浅水总体积守恒到 1e-12 相对量级。
- 快照还原逐字相同，地震相同输入结果确定。
- `live`、`signal`、`surface`、`bedChanged`：signal 与参考相差小于 1%，湿格掩码相同，改河床后只在 `bedChanged` 置位时重算裂口高程，静止后 `live` 为 false，气压强迫保持 live，快照还原标志。
- 工厂：省略与 `'realtime'` 得 Float32，`'offline'` 得 Float64 且忽略 `backend: 'wasm'`，非法值抛错。
- 行星模拟：离线与实时的流体总体积相对差小于 1e-3，省略 `precision` 与显式 `'realtime'` 逐位相同，离线检查点还原后 `wave`、`shake` 逐位相同。

回归：`planet-forces`、`planet-forces-physics`、`shallow-water-native`、`seismic-native`、`impact-fluid`、`force-rest`、`force-ocean`、`force-shore`、`force-probe` 共 99 项通过。`tsc --noEmit -p tsconfig.json` 通过。没有做实测速度基准，未测 GPU 路径，未跑浏览器测试和 `bun run check` 全量。

## 限制

1. 离线路径只有 TS 实现，速度未测，预期慢于原生内核。Float64 版 Rust 内核未做。
2. 精确层与 `fluid.ts`、`seismic.ts` 的 `substep` 仍是两份拷贝。运动量、表面位移、行平滑已共用。要共用 `substep`，需要把它按数组类型泛型化，会改动实时热路径，本次没有做。
3. 离线模式的河床仍是 Float32（见上）。要全程 Float64 河床，需要改 `heightDelta`、`groundElevationM` 的公开类型。
4. 离线与实时的差别以 1e-3 量级的相对误差为界，不是逐位一致。该界由测试固定的两个场景测得，不是普遍误差界。
