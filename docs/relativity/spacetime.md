# 三维笛卡尔网格 BSSN 数值相对论时空演化

实现位置：`src/physics/relativity/spacetime.ts`（统一出口，内部模块为 `spacetimeTypes.ts`、`spacetimeInitialData.ts`、`spacetimeBssn.ts`、`spacetimeConstraints.ts`、`spacetimeSolver.ts`），
检验：`tests/unit/relativity-spacetime.test.ts`。
纯 CPU binary64（`Float64Array`），几何单位制 \(G = c = 1\)，零 React、浏览器、天体目录或数据库依赖。
本任务按分工不修改共享入口 `src/physics/relativity.ts` 或 `docs/relativity/README.md`；需要上层导出时可添加 `export * from './relativity/spacetime'`。

## 与“实际收敛双黑洞并合波形”的本质区分

仓库内三条双黑洞/强场相对论路线各自解决完全不同的问题，不可混同：

| | `binary.ts`（Peters 轨道演化） | `merger.ts`（NR 波形回放） | `spacetime.ts`（本模块：直接 3D BSSN 演化） |
| --- | --- | --- | --- |
| 数学本质 | 轨道平均四极阶 ODE | 外部收敛 NR 目录波形插值与缩放 | 在三维笛卡尔网格积分真空或含物质源的爱因斯坦方程 |
| 时空演化 | 否（点质量在平直/开普勒轨道上退化） | 否（`evolved: false`） | 是（`evolved: true`，24 个 BSSN-W 场） |
| 网格与初值 | 无网格 | SXS 目录时间序列 | 均匀单层 3D 网格，Minkowski、微扰、规范波、Brill–Lindquist 和 Bowen–York 穿刺 |
| 收敛并合波形 | 不含 | 取决于输入的数值相对论数据 | 尚未验证完整并合，只有有限半径曲率诊断 |
| 能力标记 | `binaryValidity` | `NR_PLAYBACK_CAPABILITIES`（冻结） | `SPACETIME_EVOLUTION_CAPABILITIES`（冻结） |

`SPACETIME_EVOLUTION_CAPABILITIES` 显式冻结声明：
`evolvesSpacetime: true`、`vacuumEinstein3D: true`、`formulation: 'bssn-moving-puncture-w'`、`gridType: 'uniform-3d-cartesian'`，而
`supportsBowenYorkMomentumOrSpin` 和 `supportsMatterSources` 为 true。时空网格自适应细化、收敛并合波形和目录替代能力仍为 false。见[物质源和均匀宇宙验证](spacetimeMatter.md)。
`sim.describe()` 同样明示其为均匀网格上的短时直接 BSSN 演化，不能替代收敛的双黑洞并合波形生成。

## 数学公式与文献核对

采用 **BSSN-OK 移动穿刺 \(W\) 形式**（Shibata & Nakamura 1995, PRD 52, 5428；Baumgarte & Shapiro 1998, PRD 59, 024007；Marronetti 等 2008, PRD 77, 064010, arXiv:0709.2160）：

- 共形分解：\(\gamma_{ij} = W^{-2} \tilde{\gamma}_{ij}\)，其中 \(W = \gamma^{-1/6} = e^{-2\phi}\)，\(\det\tilde{\gamma}_{ij} = 1\)，
  \(\tilde{A}_{ij} = W^2 (K_{ij} - \frac{1}{3}\gamma_{ij} K)\)，\(\tilde{\gamma}^{ij}\tilde{A}_{ij} = 0\)，
  共形联络函数 \(\tilde{\Gamma}^i = -\partial_j \tilde{\gamma}^{ij}\)。采用 \(W\) 变量使 \(W^2 (R_{ij}^W)^{\text{TF}} = W (\tilde{D}_i \tilde{D}_j W)^{\text{TF}}\) 在穿刺处无需除以 \(W\)，同时 \(W \ge 0\) 在穿刺附近保持有界。
- 共形 Ricci 曲率张量：
  \[
  \tilde{R}_{ij} = -\frac{1}{2}\tilde{\gamma}^{lm}\partial_l\partial_m\tilde{\gamma}_{ij}
  + \tilde{\gamma}_{k(i}\partial_{j)}\tilde{\Gamma}^k + \tilde{\Gamma}^k\tilde{\Gamma}_{(ij)k}
  + \tilde{\gamma}^{lm}\left(2\tilde{\Gamma}^k_{l(i}\tilde{\Gamma}_{j)km} + \tilde{\Gamma}^k_{im}\tilde{\Gamma}_{klj}\right)
  \]
  物理 Ricci 标量 \(R = W^2 \tilde{R} + 4 W \tilde{D}^2 W - 6 \tilde{\gamma}^{kl}(\partial_k W)(\partial_l W)\)。已在测试中与直接由物理度规 \(\gamma_{ij}\) 构造 ADM Christoffel 符号求得的 \(R_{ij}\) 逐分量交叉核对，二者随 \(\Delta x\) 减半以约 \(O(\Delta x^4)\) 收敛一致。
- 移动穿刺规范（Campanelli 等 2006, PRL 96, 111101；Baker 等 2006, PRL 96, 111102；van Meter 等 2006, PRD 73, 124011）：
  - 1+log 切片：\(\partial_t \alpha = -2\alpha K + \beta^k \partial_k \alpha\)（另支持 `harmonic` 切片 \(\partial_t\alpha = -\alpha^2 K + \beta^k\partial_k\alpha\) 用于 Apples-with-Apples 规范波基准，以及 `static`）。
  - 双曲 Gamma-driver 移位（平流版）：
    \(\partial_t \beta^i = \frac{3}{4} B^i + \beta^k \partial_k \beta^i\)，
    \(\partial_t B^i = (\partial_t \tilde{\Gamma}^i - \beta^k \partial_k \tilde{\Gamma}^i) - \eta B^i + \beta^k \partial_k B^i\)。
- 初值（Brill & Lindquist 1963, Phys. Rev. 131, 471）：
  时间对称真空多黑洞初值 \(\tilde{\gamma}_{ij}=\delta_{ij}, K_{ij}=0\)，共形因子
  \(\psi(\mathbf{x}) = 1 + \sum_a \frac{m_a}{2 |\mathbf{x}-\mathbf{x}_a|}\)，\(W = \psi^{-2}\)。
  总 ADM 质量 \(M_{\text{ADM}} = \sum_a m_a\)；双孔时还报告含相互作用能的个体尺度 \(M_a = m_a(1 + \frac{m_b}{2 d})\) 与坐标间距 \(d\)。
  支持预塌缩 lapse（\(\alpha = W\)，默认）与单位 lapse（\(\alpha = 1\)）。

## 数值离散、约束诊断与稳定守卫

- **网格与差分**：均匀体心（cell-centred）三维笛卡尔网格（对称网格在偶数分辨率下天然避开原点的穿刺奇点），支持 4 阶（默认）与 2 阶空间差分；移位平流项 \(\beta^k\partial_k u\) 使用对应阶数的迎风偏置差分（4 阶 5 点偏置、2 阶 3 点偏置）；内点施加 6 阶/4 阶 Kreiss–Oliger 耗散；时间积分采用经典 4 阶 Runge–Kutta（RK4），并同步积分穿刺轨迹 \(\frac{d\mathbf{x}_p}{dt} = -\boldsymbol{\beta}(\mathbf{x}_p)\)。
- **外边界**：默认出射球面 Sommerfeld 辐射边界（外层 `bw` 网格点，4 阶为 3 层、2 阶为 2 层，\(v_\alpha = \sqrt{2}\)，其余 \(v = 1\)，2 阶向内单侧差分）；亦支持全周期边界 `'periodic'` 用于无边界污染的解析收敛测试（如 Alcubierre 等 2004, CQG 21, 589 的非线性规范波）。
- **代数约束与守卫**：
  - 每步 RK4 完成后强制 \(\det\tilde{\gamma}_{ij} = 1\) 与 \(\tilde{\gamma}^{ij}\tilde{A}_{ij} = 0\)。
  - 守卫包括：CFL 上限检验（`cflMax`）、非有限值（`non-finite`）、度规正定性 Sylvester 判别（`metric-degenerate`）、共形与规范上界（`gauge-blowup`）、可选硬性塌缩阈值（`minLapseAbort` -> `lapse-collapse`）、可选约束上界（`maxConstraintL2` -> `constraint-blowup`），以及穿刺附近平滑除零下限 `conformalFloor` 与步后软钳位 `conformalClamp`/`lapseFloor`（计入 `floorClamps`）。
  - **原子回滚**：任一 RK4 子步或后置守卫失败时，完整回滚 24 个场、穿刺位置、时间与步数，不留半步残态。
- **约束诊断**：`diagnostics()` 返回全内点与穿刺掩膜（排除穿刺半径 `punctureMaskRadius` 与可选外层边距 `diagnosticMargin`）的 Hamiltonian 约束 \(\mathcal{H}\)、Momentum 约束 \(\mathcal{M}_i\) 的 \(L^2\)/\(L^\infty\) 范数，以及 \(\det\tilde{\gamma}-1\)、\(\operatorname{tr}\tilde{A}\)、\(\mathcal{G}^i = \tilde{\Gamma}^i + \partial_j\tilde{\gamma}^{ij}\)、\(\alpha\) 与 \(W\) 极值、最大特征波速与追踪穿刺位置。

## 公开接口

- `createSpacetimeEvolution(options)` / `SpacetimeEvolution3D`：
  - `step(dt?)`、`advanceTo(tEnd, {maxSteps?})`、`stableStep()`、`reset()`
  - `diagnostics()`、`sampleAt(x, y, z)`、`field(name)`、`snapshotFields()`、`centerLineX(name)`、`sliceZ(kIndex, name)`、`describe()`（所有读取器返回新拷贝，不暴露内部可变缓冲）
- `runSpacetimeResolutionStudy({resolutions, tEnd, baseGrid, evolution})`：自动执行多分辨率演化并计算成对收敛阶 `hamiltonianMaskedL2Order`、`momentumMaskedL2Order`、`gammaConstraintL2Order` 等。
- `SPACETIME_EVOLUTION_CAPABILITIES`、`SPACETIME_FIELD_NAMES`、`SpacetimeError`。

```ts
import {createSpacetimeEvolution} from '@dajiaohuang/orbcraft/physics/relativity'

const sim = createSpacetimeEvolution({
  grid: {nx: 24, halfExtent: 6},
  initialData: {
    kind: 'brill-lindquist',
    punctures: [
      {mass: 0.5, position: [1.5, 0, 0]},
      {mass: 0.5, position: [-1.5, 0, 0]},
    ],
    lapse: 'pre-collapsed',
  },
  punctureMaskRadius: 1.6,
  diagnosticMargin: 2.8,
})
sim.advanceTo(1.0)
console.log(sim.diagnostics().punctures) // 规范相关的穿刺坐标与局部 W, alpha, beta
```

## 可复现验证结果

运行 `rtk proxy bun test --timeout 30000 ./tests/unit/relativity-spacetime.test.ts`。

1. **平直时空与无边界非线性测试**：
   - Minkowski 在 `1+log` + `Gamma-driver` + Sommerfeld 下演化至 \(t=2.0\,M\) 保持静止至机器舍入（\(\|\mathcal{H}\|_\infty, \|\mathcal{M}\|_\infty, \|\mathcal{G}\|_{L^2} < 10^{-14}\)）。
   - Apples-with-Apples 周期规范波（`slicing: 'harmonic'`，3D 网格 `nx = 16, 28`）与三维周期 `1+log + Gamma-driver` 非零移位微扰（`nx = 10, 15, 20`）均达到约 4 阶空间收敛（规范波 \(\alpha\) 误差与 \(\mathcal{H}\) 阶数 > 3.5；`1+log + Gamma-driver` 在 15→20 上 \(\mathcal{H}, \mathcal{M}, \mathcal{G}\) 阶数均 > 3.5）。
   - 三维局域高斯规范脉冲在 `1+log` + `Gamma-driver` + Sommerfeld 边界下保持稳定，\(\mathcal{H}\) 收敛阶 > 3.0。
2. **双黑洞 Brill–Lindquist 强场短时演化与分辨率研究**（`m1 = m2 = 0.5`，位于 `(±1.5, 0, 0)`，域 `[-6, 6]^3`，`tEnd = 0.45 M`，`punctureMaskRadius = 1.6`，固定物理内区 `diagnosticMargin = 2.8`）：

| 分辨率 `nx` | `dx` | 步数 | 初始 \(\|\mathcal{H}\|_{\text{mask},L^2}\) | 终态 \(\|\mathcal{H}\|_{\text{mask},L^2}\) | 终态 \(\|\mathcal{M}\|_{\text{mask},L^2}\) | \(\max|\det\tilde{\gamma}-1|\) |
| --- | --- | --- | --- | --- | --- | --- |
| 16 | 0.75 | 3 | \(5.14\times 10^{-3}\) | \(6.03\times 10^{-3}\) | \(3.57\times 10^{-3}\) | \(6.66\times 10^{-16}\) |
| 24 | 0.50 | 5 | \(7.39\times 10^{-4}\) | \(9.10\times 10^{-4}\) | \(6.62\times 10^{-4}\) | \(6.66\times 10^{-16}\) |
| 32 | 0.375 | 6 | \(2.41\times 10^{-4}\) | \(2.61\times 10^{-4}\) | \(1.79\times 10^{-4}\) | \(6.66\times 10^{-16}\) |

- 成对收敛阶：16→24 得 \(\mathcal{H}_{\text{mask}}\) **4.67 阶**、\(\mathcal{M}_{\text{mask}}\) **4.16 阶**；24→32 得 \(\mathcal{H}_{\text{mask}}\) **4.34 阶**、\(\mathcal{M}_{\text{mask}}\) **4.55 阶**。
- 等质量双孔演化至 \(t = 1.0\,M\) 保持 \(x\to -x\) 反射对称与 \(\beta^x\) 反对称至 \(< 10^{-13}\)，追踪穿刺坐标对称向内靠近。

## 局限性与适用边界

- **无网格加密（AMR）与外边界距离受限**：单层均匀 3D 网格在 CPU 上受限于内存与计算量（通常 `nx ~ 16..48`），无法同时在穿刺附近取得 \(\Delta x \lesssim M/16\) 并将外边界放到远波区（\(L \gtrsim 100\,M\)）。线性 Sommerfeld 外边界不保约束，且不处理高阶静态多极 \(O(1/r^2)\) 项；随分辨率提高而不固定内区边距 `diagnosticMargin` 时，外层边界误差会主导全内点 \(L^2\) 范数。
- [Bowen–York 初值](bowenYork.md) 支持给定线动量和自旋。使用 `initialData.kind = 'bowen-york'`，在 `initialSummary.bowenYork` 检查残差与迭代次数。动量需由调用方选择，未做准圆轨道低偏心率校准。此初值求解器仍采用真空约束。
- [球面视界诊断](horizonFinder.md) 仅搜索指定中心的坐标球，不能证明存在最外层视界或排除扭曲视界。
- [有限半径曲率提取](waveExtraction.md) 返回原始 Ψ₄ 及自旋权重 −2 的模态，未执行无穷远外推或应变恢复。不要把结果作为应变交给并合回放。

带动量双穿刺从初值到曲率提取的完整调用见 `tests/unit/relativity-movingBinary.test.ts`。它只演化一步，验证接线及重置，不代表长时间稳定性。
