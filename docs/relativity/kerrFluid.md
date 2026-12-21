# 固定 Kerr 背景上的三维理想 GRMHD

模块：`src/physics/relativity/kerrFluidMetric.ts`（三维背景度规）、`kerrFluidPhysics.ts`（逐点物理、Cholesky 原始变量恢复与辐射源转换）、`kerrFluidSolver.ts`（三维有限体积与约束输运演化）、`kerrFluid.ts`（入口聚合）。
全部在 CPU 上用 `binary64` 计算，不依赖 React、数据库或地球数据集。本模块输出**数值模拟结果**，不是观测数据；未修改共享入口 `src/physics/relativity.ts`。

## 范围与边界

| 支持 | 不支持（已知局限） |
| --- | --- |
| 三维均匀坐标网格，演化全部 8 个变量 $(D, S_1, S_2, S_3, e, B^1, B^2, B^3)$ | 自适应网格加密（AMR）、局部对数半径映射内置变换（需经 `custom3DMetric`） |
| 固定平稳三维 Kerr 背景：`cartesianKerrSchildMetric`（穿视界、无极轴奇性）、`sphericalKerrSchildMetric`（穿视界、含非对角 $\gamma_{r\phi}$）、`boyerLindquistMetric`、`minkowski3DMetric`、`custom3DMetric` | 动力学时空、度规反作用（自引力）、自旋随吸积演化 |
| 交错面磁通量约束输运（`uct` 迎风 CT 默认，`flux-ct` 可选，另有对比用 `none`），保持 $\nabla\cdot(\sqrt{\gamma}\mathbf{B}) = 0$ 至舍入误差 | 球面极轴 $\theta = 0,\pi$ 跨越网格单元（球坐标需避开极轴奇性；全角域无轴奇性用笛卡尔 Kerr–Schild 并避开 $r=0$ 环奇性） |
| 显式局部辐射能量/动量 4-力源接口 `externalSource` 及共动系提升工具 `comovingRadiationForce` | 隐式/半隐式刚性冷却耦合、自洽光线辐射转移或 M1 闭合求解（由外部模块提供 4-力） |
| 理想气体 $p = (\Gamma - 1)\rho\varepsilon$，$1 < \Gamma \le 2$ | 表列状态方程、双温电子-离子物理、电阻/非理想 MHD |

## 方程与约定

几何单位 $G = c = 1$，度规符号 $(-,+,+,+)$，Heaviside–Lorentz 电磁单位（磁压 $b^2/2$，无 $4\pi$）。3+1 分解：
$$ds^2 = -\alpha^2 dt^2 + \gamma_{ij}(dx^i + \beta^i dt)(dx^j + \beta^j dt), \quad \sqrt{-g} = \alpha\sqrt{\gamma}, \quad \gamma = \det(\gamma_{ij})$$
其中 $\gamma_{ij}$ 为一般对称正定 $3\times 3$ 空间度规（支持笛卡尔与球面 Kerr–Schild 的非对角分量）。

- 四速度与共动磁场：
  $$W = (1 - \gamma_{ij} v^i v^j)^{-1/2}, \quad u^\mu = W\left(\frac{1}{\alpha}, v^i - \frac{\beta^i}{\alpha}\right)$$
  $$b^t = \frac{W \gamma_{ij} B^i v^j}{\alpha}, \quad b^i = \frac{B^i + \alpha b^t u^i}{W}, \quad b^2 = \frac{B^2 + \alpha^2 (b^t)^2}{W^2}$$
- 守恒形式（引入外部辐射 4-力密度 $G_\mu$，即 $\nabla_\mu T^\mu{}_\nu = G_\nu$）：
  - 静质量：$D = \rho W$，$\partial_t(\sqrt{\gamma}D) + \partial_d(\sqrt{\gamma} f_D^d) = 0$
  - 协变动量：$S_j = \alpha T^t{}_j$，$\partial_t(\sqrt{\gamma}S_j) + \partial_d(\sqrt{\gamma} f_{S_j}^d) = \sqrt{\gamma}\left[\frac{\alpha}{2}T^{\mu\nu}\partial_j g_{\mu\nu} + \alpha G_j\right]$
  - Killing 能量（减静质量）：$e = -\alpha T^t{}_t - D$，$\partial_t(\sqrt{\gamma}e) + \partial_d(\sqrt{\gamma} f_e^d) = \sqrt{\gamma}(-\alpha G_t)$
    （平稳度规 $\partial_t g_{\mu\nu} = 0$ 下几何源项恒为零；冷却即流体失能对应 $G_t > 0$，即 $-\alpha G_t < 0$）
  - 磁感应：$\partial_t(\sqrt{\gamma}B^k) + \partial_d\left[\sqrt{\gamma}\alpha(b^k u^d - b^d u^k)\right] = 0$

参考文献：
- Antón 等 2006, *ApJ* 637, 296（Valencia 3+1 GRMHD 形式）
- Gammie, McKinney & Tóth 2003, *ApJ* 589, 444（Killing 能量变量、Kerr–Schild、各向同性快波速上界）
- Mignone & Bodo 2006, *MNRAS* 368, 1040（一维标量原始变量恢复）
- Londrillo & Del Zanna 2004, *JCP* 195, 17；Del Zanna 等 2007, *A&A* 473, 11（HLL 迎风约束输运 UCT）
- Tóth 2000, *JCP* 161, 605（Flux-CT）
- Michel 1972, *Ap&SS* 15, 153（稳态球吸积解析解）

注：本环境未逐字核对论文 PDF 原文，所有公式由 3+1 张量定义独立推导并由下方四维恒等式、有限差分与解析解测试验证。

## 数值方法

- **重构与黎曼通量**：对原始变量做 PLM 重构（`constant` / `minmod` / `mc`，默认 `mc`），非物理重构退回该侧单元中心值。支持 `hll`（默认）和 `llf`，特征波速取各向同性快波上界 $c^2 = v_A^2 + c_s^2(1 - v_A^2)$。
- **三维散度控制**：默认 `uct`（交错面磁通 $\Phi^d = \sqrt{\gamma} B^d$，棱边迎风 HLL 电动势 $\mathcal{E}_c$，严格一维退化为 1D HLL 通量），可选 `flux-ct` 或无散度控制 `none`。提供 `initializeWithVectorPotential` 对棱边协变矢势 $A_i$ 取离散旋度，在任意弯曲非对角三维空间度规上保证初态离散 $\nabla\cdot(\sqrt{\gamma}\mathbf{B}) = 0$ 到机器精度。
- **原始变量恢复**：对一般对称正定 $3\times 3$ 空间度规 $\gamma_{ij}$ 做 Cholesky 分解 $\gamma = L L^T$，将 $(S_i, B^i)$ 旋至局部 Euler 正交标架后用 Brent 法求解 $\xi = \rho h W^2$（`recoverPrimitive3D` / 无分配版本 `recoverPrimitive3DInto`）。与 `grmhd.ts` 相同，冷而强磁化极端区域（$p/\rho \lesssim 10^{-8}$）在 `binary64` 下会因 $E-D$ 相消失去有效数字。
- **多维 CFL 与时间推进**：非分裂三维 CFL 判据为
  $$\text{Courant} = \Delta t \max_{\text{cell}} \sum_{d=1}^3 \frac{\max(|\lambda_d^-|, |\lambda_d^+|)}{\Delta x^d} \le \text{cfl}$$
  默认 `cfl = 0.4`，SSP-RK3（可选 `euler` / `rk2` / `rk3`）。任意阶段超过 1 抛出 `cfl-violation` 并保持状态不变。
- **大气下限与预算账**：可选 `floors: {density, pressure}`。触发下限时保持 $\mathbf{B}$ 不变（不破坏 $\nabla\cdot(\sqrt{\gamma}\mathbf{B}) = 0$），并将守恒量改变量记入 `floorChange`。`diagnostics()` 返回全 8 变量的归一化守恒残差 `budgetResidual`（包括边界通量、几何源项、外部辐射源项和下限修正）。
- **外部辐射能量/动量接口**：构造参数或实例属性 `externalSource(ctx, out)` 在每个 RK 阶段逐单元调用（无分配复用缓冲）。配合 `comovingRadiationForce(netHeatingRate, comovingForce, primitive, metric, out)` 可将流体共动系净加热/冷却率 $-\Lambda$ 及辐射力直接变换为坐标协变 4-力密度 $G_\mu$（包含引力红移 $\alpha$ 与相对论性 Poynting–Robertson 辐射阻力），并通过 `diagnostics().radiationTotals` 汇总积分能量与动量交换。显式积分要求局部辐射冷却时间尺度大于 $\Delta t$。

## 使用示例

```ts
import {
  comovingRadiationForce,
  idealGasEos3D,
  KerrFluid3D,
  sphericalKerrSchildMetric,
} from '@dajiaohuang/orbcraft/physics/relativity'

const sim = new KerrFluid3D({
  metric: sphericalKerrSchildMetric(1, 0.9),
  eos: idealGasEos3D(4 / 3),
  domain: {x1: [1.3, 5.0], x2: [0.35 * Math.PI, 0.65 * Math.PI], x3: [0, 2 * Math.PI]},
  cells: [16, 12, 16],
  boundary: {
    x1: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    x2: {low: {kind: 'outflow'}, high: {kind: 'outflow'}},
    x3: {low: {kind: 'periodic'}, high: {kind: 'periodic'}},
  },
  externalSource(ctx, out) {
    comovingRadiationForce(-0.1 * ctx.primitive.p, [0, 0, 0], ctx.primitive, ctx.metric, out)
  },
})

sim.initializeWithVectorPotential(
  r => ({rho: 1 / (r * r), p: 0.05 / (r * r), v1: -0.25 / Math.sqrt(r), v2: 0, v3: 0.05 / r}),
  (_r, th) => [0, 0, -0.2 * Math.cos(th)],
)
sim.advanceTo(1.0)
const d = sim.diagnostics()
console.log(d.maxDivergenceB, d.budgetResidual, d.radiationTotals)
```

## 验证结果

测试命令：`rtk bun test --timeout 30000 tests/unit/relativity-kerrFluid.test.ts`（12 项测试、4402 次断言全部通过，约 14 秒）；静态类型检查：`rtk bun run --bun tsc --noEmit -p tsconfig.json` 与 `tsconfig.tests.json` 零错误。

| 验证项目 | 结果 |
| --- | --- |
| 三维 Kerr 度规（CKS / SKS / BL，自旋 $0, 0.5, 0.95$） | $g_{\mu\alpha}g^{\alpha\nu} = \delta_\mu^\nu$ 误差 $< 10^{-14}$；$\sqrt{-g}$ 与 $g_{tt}$ 跨坐标一致；全部 30 个解析导数与五点四阶差分一致 $< 10^{-10}$ |
| 逐点 Valencia 通量与正交性（含非对角 $\gamma_{ij}$） | 3 个方向通量与独立 3D Valencia 公式一致 $< 10^{-12}$；$u\cdot u = -1$、$u\cdot b = 0$ 一致 $< 10^{-13}$ |
| 原始 $\leftrightarrow$ 守恒 Cholesky 往返（含 $W \approx 20$） | 5 种度规随机状态相对误差 $< 3\times 10^{-8}$ |
| 三维弯曲 Kerr–Schild 矢势初始化与 UCT / Flux-CT | 演化全程 $\max |\nabla\cdot(\sqrt{\gamma}\mathbf{B})| < 10^{-13}$（对比 `none` 增长至 $> 10^{-3}$） |
| 穿视界球面 Kerr–Schild（$\chi = 0.9, r_{\min}=1.3 < r_+$） | 质量、Killing 能量、角动量 $S_\phi$（轴对称源项严格为 0）与磁通量预算残差 $< 10^{-11}$ |
| 三维斜向 Alfvén 波（沿 $(1,1,1)$ 传播，$8^3/12^3/18^3$） | $L_2$ 误差按 $> 1.5 \sim 1.6$ 阶收敛，散度 $< 10^{-13}$ |
| 非对角扭曲三维坐标平流（$\gamma_{12}, \gamma_{23} \ne 0$，$8^3/12^3/18^3$） | $L_2$ 误差按 $> 1.5 \sim 1.6$ 阶收敛，检验三维几何源与 $\sqrt{\gamma}$ 权重 |
| 三维球面 Kerr–Schild Michel 稳态吸积（含径向单极场） | $10\times 5\times 4 \to 20\times 10\times 4 \to 30\times 15\times 4$ 收敛阶 $> 1.6$，残差 $< 10^{-10}$ |
| 自旋 Kerr–Schild 三维磁化激波球（M=1, χ=0.8） | 正性保持、散度 $< 10^{-13}$、预算残差 $< 10^{-12}$ |
| 共动辐射 4-力提升与显式冷却/阻力耦合 | 严格满足 $G_\mu = -\Lambda u_\mu$ 与 $G_\mu u^\mu = -q^0_{\text{co}}$；含冷却与阻力时预算残差 $< 10^{-12}$ |
