# 模拟、物理、程序化与原生求解器：降精度优化盘点

范围：`src/physics`、`src/simulation`、`src/procedural`、`native/compute`、`native/cuda`、
`native/impact-cuda`、`native/climate-batch` 及相关 Git 历史。仓库中没有 `src/orbital`，
轨道代码位于 `src/simulation/{kepler,orbits,orbitalStep,orbitalTools,orbitalFrame}.ts`。

核对时间：2026-12-21，分支 `next`，HEAD `f8ddad18`。
方法：读源码头注释、选项类型与 `git log`。**没有运行任何测试或基准**，所以本文没有数值误差实测结论。
凡写"注释声称"的，是源码注释的说法，未经本次复核。

目标：保留离线最高精度路径，保留实时快路径，并让两者的差别可查。
本文只盘点，不改代码。

## 1. 结论摘要

1. 引力求和的近似（Barnes-Hut 树）已全部是**显式开启**，默认保持精确逐对求和。
   这是本范围内最主要的"精度换速度"，且带误差界。
2. 另一类是**存储精度**：多个原生内核与其 TypeScript 移植用 `f32` 存场，计算用 `f64`。
   这类没有 `f64` 对照开关。
3. 其余多为"结果相同的加速"：先用乘法筛选再用精确表达式、稠密格点邻居搜索、重排求和顺序。
   源码注释说明结果逐位相同，或只差舍入。
4. 缺口：没有统一的"实时/离线"精度模式开关，气候、扩散、浅水、地震几条路径缺 `f64` 离线对照。
   `native/impact-cuda` 尚未提交，历史里没有它。

## 2. 历史清单（提交 ID 均已在本仓库核对存在）

| 提交 | 日期 | 摘要（取自提交标题） | 与精度的关系 |
| --- | --- | --- | --- |
| `da619656` | 2026-12-18 | 0.30 simulation: passive-aware step limit, ranged passive gravity, stepper sync, … | 引入 `passiveGravity` 的 `{hill}`、`{tree}`、`{every}`，丢弃或近似被动体间引力 |
| `c76382f9` | 2026-12-18 | Add a persistent collision stepper, passive gravity and contact options, screened step limits, … | 引入 `passiveGravity: 'sources'` 与筛选式步长限制 |
| `cc54a095` | 2026-12-18 | Calibrate seismic sources by moment and impact energy; add scaling-law collision outcomes | 标度律碰撞结果，属经验模型而非逐粒子解 |
| `d41c778c` | 2026-12-18 | Checkpoint the 0.28 preview.13 work | 本仓库历史中 `shallow_water.rs`、`seismic.rs`、`impact_rock.rs`、`epoch.rs` 首次出现的提交（`--diff-filter=A`） |
| `6f375d38` | 2026-12-14 | Move planetary simulation and batch geometry kernels to R… | `climate.rs`、`ocean.rs` 首次出现 |
| `32284b6c` | 2026-12-20 | 0.38: faster default collision forecast, opt-in Barnes-Hut active gravity with a checked error bound | `activeGravity: {tree: theta}`，默认 `'pairs'` |
| `bdb18911` | 2026-12-20 | 0.39: bucketed time index, cell grids for step limits and separation, symmetric Barnes-Hut tree | `{tree, symmetric: true}`；步长限制用格点加速 |
| `21d26eef` | 2026-12-20 | 0.42: kernel ports at or above WASM speed, climate in TypeScript, … | `climate.ts` 注释称按 f32 位模式一次舍入，与 WASM 对齐 |
| `3c13304d` | 2026-12-20 | 0.43: faster hydrology and search, TypeScript hex/mesh, … | 水文 `Float32Array` 输出 |
| `a303d9bb` | 2026-12-20 | 0.45: diffuseTerrain and hillshadeGrid as bit-exact TypeScript ports | 与 WASM 内核逐位一致，f32 存场 |
| `1161ac9e` | 2026-12-20 | Expose reusable impact physics, offline bonded particles and deterministic replay | `offline.ts`（键合粒子，直接对引力 O(N²)） |
| `b20f126e` | 2026-12-21 | Add 3D impact hydrodynamics, material response and remnant analysis with convergence checks | `sph3.ts`、`impact/*` |
| `f8ddad18` | 2026-12-21 | Couple tetrahedral mechanics and extend impact materials, diagnostics and gravity | `treeGravity.ts`（含 `thetaForTolerance`） |
| `487b0165` | 2026-12-20 | physics: impact ocean, seismic, aerosols, box climate; cratering regime; plume range | 经 `--grep` 命中，具体降精度内容未逐文件核对 |

注：`git log` 中 `b20f126e`、`f8ddad18` 的作者日期为 2026-12-21，早于或同日于部分 12-20 提交，顺序以实际 `git log` 为准。
`2b713b51`（0.48）、`48bf8490`（0.36）等其余命中提交只与扩展点或停止条件有关，未发现新的精度控制，此处不展开。

## 3. 当前源码中的实际控制

### 3.1 碰撞与多体引力：`src/simulation/collisions.ts`

| 控制 | 取值与默认 | 效果 | 精度性质 |
| --- | --- | --- | --- |
| `activeGravity` | `'pairs'`（默认）或 `{tree: theta, symmetric?}` | 非被动体间引力。`'pairs'` 逐对求和；`{tree}` 用 Barnes-Hut 八叉树 | `{tree: 0}` 打开每个单元，等于另一顺序的精确和；`theta>0` 近似，`collisionAccelerations` 返回误差界 `bound` |
| `activeGravity.symmetric` | 默认关 | 单元对的一阶展开，每个被接受的对守恒动量 | 误差界在注释中给出，含展开余项 |
| `passiveGravity` | `'full'`（默认）、`'sources'`、`{hill:k}`、`{tree:theta}`、`{every:K}` | 被动体间引力的取舍 | `'sources'` 和 `{hill}` 直接丢弃远对，能量会在进出范围时跳变；`{every:K}` 是 impulse r-RESPA，保持辛与时间可逆；`{tree}` 动量漂移与力误差同量级 |
| `softening` | 默认 0 | Plummer 软化 | 模型选择，不是降精度 |
| `disruption` | 默认关 | 用标度律决定碰撞结果 | 经验律，非解析 |
| `minFragmentMass` | 默认 `'lineage'` | 限制碎裂级联 | 改变物理结果（防碎片无限增长），不是数值近似 |

`'pairs'` 默认与 0.37 逐位一致（源码注释）。`{tree}` 的误差界公式见 `collisions.ts` 注释，
实现在 `src/simulation/gravityTree.ts`。

### 3.2 步长限制：`src/simulation/orbitalStep.ts`

`orbitalStepLimit` 先用平方距离、只含乘法的屏蔽筛选，再对通过者用精确表达式。
注释称结果与 `orbitalStepLimitReference` 逐位相同，筛选用 1e-6 的相对余量。
参考实现存在，可作离线对照。

### 3.3 Kepler 与积分器

- `kepler.ts` 的 `eccentricAnomaly` 用单调区间内的牛顿法，最多 80 次，失败时二分，**没有容差参数**，
  迭代到 `next===E` 或 `f===0` 为止。
- `gravity.ts` 的 `advanceGravity` 为速度 Verlet，定步长，无碰撞与软化。
  按源码，`state.length>=32` 且 `steps` 与 `stepS` 非零时走 `native/compute` 的 WASM 批处理
  （`native/compute/gravity.rs` 为 `f64`）。小于 32 体时的路径没有在本次核对中读完。

### 3.4 撞击物理：`src/physics/impact/`

- `treeGravity.ts`：`DEFAULT_THETA = 0.5`，`DEFAULT_LEAF = 8`，`SOFTENING_PER_H = 0.5`。
  选项 `theta`、`leafSize`，方法 `'probe' | 'dual'`，阶数 `1 | 2`。
  `thetaForTolerance(state, tolerance, …)` 按给定截断误差容限反求开角，找不到则返回 0（精确）。
  `directGravity` 是精确逐对参考。
- `offline.ts`：离线键合粒子，注释写明"直接对引力每步 O(N²)"。当前没有 theta 或树选项。
  这是离线路径，没有近似引力。
- `sph3.ts`：邻居搜索。工作区未提交的改动加入了稠密格点与打包 `Int32Array` 对表。
  注释称与哈希格点得到相同的对集合与顺序，核函数"逐表达式镜像，结果逐位相同"。**未验证**。

### 3.5 气候与场（存储精度）

- `src/simulation/climate.ts`：`Float32Array` 输出，注释称 TS 版"按 crate 的位模式，一次舍入"。
- `src/simulation/erosion.ts`：`diffuseTerrain` 复制进 `Float32Array`（注释说明与内核上传一致）。
- `src/simulation/hydrology.ts`、`coastalWave.ts`：`Float32Array` 字段。
- `src/simulation/climateGlobe.ts`：`Float32Array` 投影和面板。
- 新增的 `climateChemistry.ts` 等气候文件目前未跟踪，本次只按 `grep` 看了 `Float32Array`
  的出现位置，未审其数值方案。

### 3.6 原生内核（`native/compute`）

- 刚体与热：`physics.rs` 用 `f64`。TS 后端 `src/physics/fallback.ts` 与之同序，
  声明二者在 `BACKEND_TOLERANCE`（`src/physics/contract`）内一致，由 `tests/unit/physics-0240-parity.spec.ts` 检查（注释所述，文件未复核）。
- `shallow_water.rs`：速度与通量写回时 `as f32 as f64`，计算 `f64`，存储取整到 `f32`。含 WASM SIMD 路径（`f32x4_demote_f64x2_zero`）。
- `seismic.rs`：波场 `*mut f32`，内部累加 `f64`，写回 `f32`。
- `impact_rock.rs`、`epoch.rs`：含 `f32`，具体用途未逐行核对。
- `native/climate-batch`：未跟踪，`src/lib.rs` 的 `f32` 计数为 0，具体精度未审。

### 3.7 CUDA

- `native/impact-cuda/`（**未跟踪，不在任何提交里**）：`direct_gravity.cu` 为 FP64 直接求和。
  编译宏 `-DEXACT` 对应 Python 的 `exact=True`，默认 `False`。
  默认用 `rsqrt` 加乘法，注释称比精确快、差几个 ulp。`EXACT` 则按 TS 参考做 `1/sqrt` 加除法。
  每线程负责一体，分片在第二遍按固定顺序合并，结果确定。
  `bench.ts` 与 `host.ts` 存在。`src` 与 `tools` 里没有引用它的文件（`grep` 只在 `bench.ts` 内命中），
  所以**未接入库的公共入口**，不能算已集成的能力。
- `native/cuda`（生产渲染 CUDA + NVENC，`1d7c30c3`）：渲染用，不在本次精度范围，未审。

### 3.8 程序化：`src/procedural/index.ts`

气态行星 `gasQuality` 预设（例如 `renderResolution: 1`、`meshResolution: 128`、`textureSize: 1024`）
是**显示质量**档，参数 `QualityPreset` 来自 `src/core/quality`。种子由 `seed` 控制。
本次未发现数值近似层面的降精度，也未审 `gas-check-output` 目录。

## 4. 实时快路径与离线最高精度：现状对照

| 方面 | 实时快路径（已有） | 离线精确路径（已有） | 缺口 |
| --- | --- | --- | --- |
| 多体引力（碰撞） | `activeGravity: {tree}`、`passiveGravity: {...}` | 默认 `'pairs'` 与 `'full'`，`{tree: 0}` | 没有以容限选 theta 的接口（撞击侧有，碰撞侧没有） |
| 撞击引力 | `treeGravity` 的 `theta` | `directGravity`；`thetaForTolerance` 返回 0 即精确 | CUDA 路径未入库、未接线 |
| 步长限制 | 筛选加格点 | `orbitalStepLimitReference` | 无 |
| 气候、扩散、浅水、地震 | `f32` 存场（WASM 或 TS） | **没有 `f64` 路径** | 需要时要新增，且要保持与 WASM 位模式对照 |
| Kepler | 单一牛顿加二分 | 同一实现 | 没有容差或最大迭代选项，也没有高精度对照 |
| 积分器 | 速度 Verlet | 同一实现 | 无高阶或自适应选项 |
| 统一开关 | — | — | 没有跨模块的"精度模式"选项或 capability 声明 |

## 5. 限制与未验证项

- 全部"逐位相同"结论来自源码注释，没有在本次运行测试验证。
- 误差界公式只在注释里读过，未对照实现推导。
- `src/physics/impact/*` 下其余 30 多个文件（相变、状态方程、塑性、辐射扩散等）本次只按关键字计数，
  未逐个判断是否含降精度近似。
- 历史范围：只检索了提交标题的关键字（precision、fast、approx、exact、tree、passive 等）和路径过滤的历史，
  没有逐个对 51 个涉及这些路径的提交做差异审查。
- 当前工作区有未提交改动（`offline.ts`、`sph3.ts`、`treeGravity.ts`）和大量未跟踪文件，
  本文记录的是工作区状态，不等于 `HEAD`。
- 本文没有做任何性能或误差测量，不含数值。

## 6. 建议的后续（仅记录，未实施）

1. 为 `f32` 存储路径补 `f64` 对照实现和一致性测试，或在能力声明里写明仅 `f32`。
2. 给碰撞侧引力加按容限选 theta 的辅助，与 `thetaForTolerance` 对应。
3. 把 `native/impact-cuda` 提交入库，并诚实声明"可选适配器，已有基准，未接入公共入口"。
4. 在 `eccentricAnomaly` 前保留当前实现作为参考，若引入快速近似必须新增而不是替换。
5. 统一一个"实时/离线"精度模式描述，放进各入口的 capability 文档。
