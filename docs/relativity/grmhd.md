# 固定度规上的理想 GRMHD（一维）

`src/physics/relativity/grmhd.ts`（逐点物理）、`grmhdMetric.ts`（背景度规）、`grmhdSolver.ts`（有限体积演化）。
核心不依赖 React、数据库或地球数据集，全部 binary64，CPU 上计算。这是**数值模型输出**，不是观测数据，也不是任何具体天体的模拟。

## 范围（先说清楚）

| 能做 | 不能做 |
| --- | --- |
| 一个空间维度 x，**三个速度分量和三个磁场分量都演化**（y、z 方向平面对称），所以有横向波、横向磁场和 Brio–Wu 型激波管 | 二维、三维。没有轴对称、没有方位角 |
| 度规只依赖 x，且不随时间变化：拉普斯 α、x 向位移 β^x、对角空间度规 γ_xx、γ_yy、γ_zz | 动力学时空、度规反作用、Kerr 度规（需要 θ 依赖）、含时坐标 |
| 径向球对称流用赤道切片表示（γ_yy = γ_zz = r²，sinθ = 1） | 真正的球面角向运动。y、z 在这里是平面对称方向，不是角 |
| 理想气体 p = (Γ−1)ρε，1 < Γ ≤ 2 | 表列状态方程、核物质、辐射、冷却、电阻、非理想 MHD |
| 磁场用 √γ B^x = Φ（常数）精确满足 ∇·B = 0 | 约束输运、散度清理（一维不需要，二维以上是缺口） |

## 方程

Valencia 3+1 形式，加上 Gammie 等的 Killing 能量变量。单位 c = 1，磁压 b²/2（Heaviside–Lorentz，无 4π）。
ds² = −α²dt² + γ_ij(dx^i+β^i dt)(dx^j+β^j dt)。欧拉速度 v^i，W = (1−v_iv^i)^(−1/2)，u^μ = W(1/α, v^i−β^i/α)。

- 共动场：b^t = W B^i v_i/α，b^i = (B^i+αb^t u^i)/W，b² = (B²+α²(b^t)²)/W²。
- T^{μν} = (ρh+b²)u^μu^ν + (p+b²/2)g^{μν} − b^μb^ν，h = 1+Γp/((Γ−1)ρ)。
- 演化量（每单位固有体积）：D = ρW，S_j = αT^t_j，e = −αT^t_t − D，B^y、B^z。e 是 Killing 能量密度减去静质量，
  与 Valencia 的 τ 的关系为 e = α(τ+D) − β^iS_i − D。
- 守恒律（√-g = α√γ）：∂_t(√γU) + ∂_x(√γ f) = √γ s，
  f_D = αρu^x，f_{S_j} = αT^x_j，f_e = −αT^x_t − αρu^x，f_{B^k} = α(b^ku^x − b^xu^k)。
  唯一非零源项：s_{S_x} = (α/2)T^{μν}∂_x g_{μν}。度规是静态的，因此能量方程没有源项。B^x 的通量恒为零。

参考文献：Anton 等 2006（ApJ 637, 296，Valencia 形式）、Gammie、McKinney、Tóth 2003（ApJ 589, 444，Killing 能量变量与波速）、
Mignone & Bodo 2006（MNRAS 368, 1040，原始变量恢复的标量方程）、Michel 1972（Ap&SS 15, 153，稳态吸积）、Balsara 2001（ApJS 132, 83，RMHD 激波管）。
**未逐字对照论文原文**：本环境没有取得论文全文。公式是从 T^{μν} 的 3+1 定义自行推出，并用下一节的独立检验证实，而不是抄自上述文献。

## 数值方法

均匀 x 网格，单元中心有限体积。存储 Q = √γ(D, S_x, S_y, S_z, e, B^y, B^z)，所以边界通量、动量源项和下限修正之外 ΣQΔx 守恒到舍入误差，求解器记账并给出残差。

- 重构：对原始变量做 PLM，限制器 `constant`/`minmod`/`mc`（默认 mc）。重构后的非物理状态（ρ≤0、p≤0 或 v≥1）退回该侧单元值。
- 黎曼求解器：`hll`（默认）或 `llf`。波速取 Gammie 等的各向同性快波上界，c² = v_A² + c_s²(1−v_A²)，v_A² = b²/(ρh+b²)，再经 (1−c²)(u^x−λu^t)² = c²(g^{tt}λ²−2g^{tx}λ+g^{xx}) 变到坐标速度。
  它在垂直于 B 的传播时精确，其他方向是上界，因此 Alfvén 波和接触间断比精确特征解更扩散。**不是**精确的快磁声速。
- 时间推进：`euler`、`rk2`、`rk3`（SSP，默认 rk3），每个阶段都做原始变量恢复。CFL 数默认 0.4，由单元中心波速计算。面上速度超过 CFL=1 时抛 `cfl-violation`，状态不变。
- 原始变量恢复：旋到空间度规的正交标架后解 Mignone & Bodo 的标量方程（未知量 ξ = ρhW²），v = (S+(S·B/ξ)B)/(ξ+B²)，
  E = ξ−p+½[B²(1+v²)−(v·B)²]，p = (Γ−1)/Γ·(ξ/W²−D/W)。ξ 夹在 v=1 的根（和 D）与 ΓE 之间，用 Brent 求根。
  冷而强磁化的状态因 E−D 相消丢有效数字：p/ρ 低于约 1e-8 时在 binary64 下不可恢复。
- 边界：`outflow`（零梯度）、`periodic`（要求度规按区间周期，构造时检查）、`fixed`（给定幽灵单元状态）。零梯度外流在最后几个单元是一阶。
- 大气下限：给定 `floors` 时恢复失败或低于下限的单元被重置并计数，改动记入守恒账；不给则抛 `recovery-failed`。
- 不是良好平衡格式。静态引力平衡只达到截断误差，而不是精确保持。

## 接口

```ts
import {idealGasEos, Grmhd1D, kerrSchildSchwarzschildMetric} from '@dajiaohuang/orbcraft/physics/relativity'

// 示意初态，非稳态吸积解
const inflowAt = (r: number) => ({rho: 1/r**2, p: .01/r**2, vx: -.1, vy: 0, vz: 0, by: 0, bz: 0})
const sim = new Grmhd1D({
  metric: kerrSchildSchwarzschildMetric(1),      // M = 1，几何单位
  eos: idealGasEos(4 / 3),
  xMin: 1.5, xMax: 8, cells: 256,
  magneticFlux: .05,                            // Φ = √γ B^x
  boundary: {left: {kind: 'outflow'}, right: {kind: 'fixed', state: inflowAt}},
})
sim.initialize(inflowAt)
sim.advanceTo(.5)
console.log(sim.diagnostics().budgetResidual, sim.primitive(10).rho)
```

| 导出 | 作用 |
| --- | --- |
| `idealGasEos(Γ)` | 状态方程，Γ 不在 (1, 2] 时抛 `GrmhdError('invalid-input')` |
| `primitiveToConserved` / `primitiveToFlux` / `momentumSource` | 逐点转换、x 向通量、S_x 源项（每固有体积），非物理状态抛 `invalid-state` |
| `recoverPrimitive(c, g, eos)` | 返回 `{ok:true, primitive, iterations, xi}` 或 `{ok:false, reason, detail}`，不抛错 |
| `characteristicSpeeds`、`derivedQuantities` | 坐标波速上界、W、b²、σ = b²/(ρh)、等离子体 β |
| `evaluateGrmhd`、`packConserved`、`packFlux`、`GrmhdWork` | 无分配的内层接口，求解器使用 |
| `minkowskiMetric`、`rindlerMetric`、`schwarzschildMetric`、`kerrSchildSchwarzschildMetric`、`customMetric` | 背景度规。`customMetric` 的导数可给解析式，否则用五点差分 |
| `Grmhd1D` | `initialize`、`step(dt?)`、`advanceTo`、`stableStep`、`primitive(i)`、`conserved(i)`、`profile(name)`、`diagnostics()` |

`diagnostics()` 给出总质量、动量、Killing 能量、`budgetResidual`（相对各变量最大项，下限为 D+e 规模的 1e-14）、最小 ρ 与 p、最大 W 与 σ、最后一步的 Courant 数、`divergenceB`、下限单元数和恢复失败数。
`step` 在任何阶段失败时不改变状态。度规要求 α>0、γ_ii>0 且有限，幽灵单元包括在内，否则构造时抛 `invalid-metric`。
读取结果只用 `profile`/`primitive`，不要修改内部数组。输入函数的返回值不会被保留。

## 验证

`rtk bun test tests/unit/relativity-grmhd.test.ts`（约 7 秒）。下表误差是本机实测，阶数由相邻分辨率算出。

| 检验 | 结果 |
| --- | --- |
| 演化量与通量 vs 独立写出的 Valencia 公式（b^t、b_j、S_j、τ、F(S_j)、F(τ)），5 种度规含位移和任意度规 | 一致到 1e-12 |
| 原始↔守恒往返，W 至 20，含 Kerr–Schild | 相对误差 < 2e-8（冷、强磁化的上限） |
| b^μ 与 u 正交，b²，B^i = α(b^iu^t−b^tu^i)，在完整四维度规中 | 一致到 1e-13 |
| 线性 Alfvén 波，相速 B_x/√(ρh+B_x²)，一个四分之一周期 | L2 误差 8.8e-3、2.5e-3、7.4e-4（32/64/128 格），约 1.8 阶 |
| 拉伸坐标中的平坦空间接触间断平流（γ_ξξ≠1，均匀 p、v、B） | 1.0e-2 → 7.6e-4，约 2 阶；检验 √γ 权重与几何源项 |
| 静态大气 hα = 常数：Rindler、Schwarzschild、Schwarzschild 加径向单极场 | 相对 L2 密度误差 2.9e-3→1.6e-4、3.6e-4→1.9e-5、1.6e-3→1.2e-4，约 2 阶 |
| Michel 稳态吸积（Kerr–Schild，带位移，Γ=4/3），Φ=0 与 Φ=12 | 内部 r≥2.5 的相对 L2 误差 1.1e-3、3.3e-4、8.8e-5，约 1.8–1.9 阶；两个 Φ 几乎相同 |
| 同一 Michel 解对通量与源项的逐点残差 ∂_r(√γ f)−√γ s | < 1e-6（差分误差），含单极场 |
| Balsara 型 RMHD 激波管（Γ=2） | **没有精确参考解**：只检验正性、守恒账、L1 自收敛（100…800 格）、激波位置合理 |
| 相对论 Sod 管（Γ=5/3） | D、S_x、e 三个守恒量由 Rankine–Hugoniot 得到的激波速度彼此一致（<0.01），并与数值前沿位置一致（<0.02） |
| 镜像对称（Balsara，宇称 x→−x） | 对称到 1e-12 |
| 守恒账（周期、外流、弯曲空间、含下限） | 残差 < 1e-12（含下限的情形 < 1e-10） |

Michel 解对任意径向单极磁场成立：磁场使 (t,r) 块的有效压强为 p−b²/2，角向应力 p+b²/2，b² = Φ²/r⁴ 时径向梯度恰好抵消，
所以流体部分的 Michel 剖面不变。这一点在上面的逐点残差和演化收敛中都得到数值确认，Φ 不同时误差几乎相同。

## 已知缺口

1. 只有一维。二维以上需要约束输运或散度清理、角向坐标、旋转度规，当前没有。
2. 快波速是各向同性上界，HLL 对接触和 Alfvén 间断偏扩散。没有 HLLC/HLLD，没有精确特征分解。
3. 零梯度外流边界在最后单元是一阶，没有线性外推或特征边界。
4. 没有良好平衡重构，静态引力平衡只到截断误差。
5. 激波管没有精确参考解对照。磁场分量的相对论 Riemann 精确解未实现。
6. 没有高阶重构（WENO、PPM）。极强磁化、低 β 和 σ ≫ 1 的区域没有专门测试，恢复失败时靠下限兜底，这会破坏物理守恒，只是被记账。
7. 理想气体 Γ 常数。接入真实状态方程需要改恢复函数。
8. 未接入 `physics/relativity` 入口、Agent 或 `docs/relativity/README.md`。需要时由负责入口的人添加导出。
