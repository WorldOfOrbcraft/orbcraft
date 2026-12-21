# 灰体相对论辐射矩 M1 输运与保守物质–辐射耦合

`src/physics/relativity/radM1.ts`（统一入口），由 `radM1Types.ts`（类型与错误）、`radM1Closure.ts`（M1 闭合、Lorentz 变换、正交标架 GRMHD 接口、通量与特征波速）、`radM1Source.ts`（隐式刚性源项与保守耦合求解器）、`radM1Solver.ts`（一维 IMEX 有限体积输运与耦合 GRMHD+M1 求解器）组成。
核心不依赖 React、数据库或地球数据集，全部使用 binary64 在 CPU 上计算。这是**数值模型输出**，不是观测数据，也不对应任何具体天体的校准模拟。

## 范围与局限（先说清楚）

| 能做 | 不能做 / 已知局限 |
| --- | --- |
| 灰体（频率积分）相对论辐射矩 M1 输运：演化全部 4 个分量 $(E_K, F_x, F_y, F_z)$，支持任意三维流场与三维磁场（y、z 平面对称） | 多群（频率分辨）辐射转移、非弹性康普顿散射（Kompaneets）、各向异性/偏振散射、射线交叉（M1 固有局限：两束对向光子束会合并为单一平均流向，无法像全角离散方法那样相互穿过） |
| 固定平稳 3+1 背景度规（复用 `grmhdMetric.ts`：Minkowski、Rindler、Schwarzschild、Kerr–Schild、自定义 x 依赖度规），含非零位移 $\beta^x$ 和视界穿透坐标 | 二维/三维空间输运、动力学时空、度规反作用、带 $\theta$ 依赖的 Kerr 度规 |
| 保守物质–辐射源项交换（吸收、热发射、可选额外光学薄发射、各向同性弹性散射），含极刚性隐式区域（实测 $\kappa\Delta\hat{t}$ 至 $10^{12}$） | 非理想气体/表列状态方程、非平衡电离、中微子轻子数输运 |
| 局部欧拉正交标架接口，直接与 `grmhd.ts` 的 `GrmhdConserved` / `GrmhdPrimitive` / `GrmhdEos` / `GrmhdMetricSample` 互操作，并精确守恒总质量、总 Killing 能量与总协变动量 | 未接入公共总入口 `src/physics/relativity.ts`、Agent 或 `docs/relativity/README.md`（由主线入口负责人按需挂载） |

## 单位制与约定

与 `grmhd.ts`、`grmhdMetric.ts` 完全一致：

- **自然/几何单位 $c = 1$**，磁压为 $b^2/2$（Heaviside–Lorentz，无 $4\pi$）。
- **能量密度、压强与辐射流**：$\rho$（静质量能量密度）、$p$、$\hat{E}$、$\hat{F}^i$、$E_{\text{eq}}$ 具有相同的能量密度量纲。
- **线吸收/散射系数**：$\kappa_a, \kappa_s \ge 0$ 为宏观线不透明度，单位 $[L^{-1}]$（例如 $\kappa_a = \rho \kappa_{a,\text{mass}}$），固有路径 $\Delta s$ 上的光深为 $\tau = (\kappa_a + \kappa_s)\Delta s$。
- **温度与黑体平衡**：理想气体 $p = (\Gamma - 1)\rho\varepsilon$（$1 < \Gamma \le 2$），气体温度 $T = \Theta (p/\rho)$，LTE 辐射平衡能量密度 $E_{\text{eq}}(T) = a_R T^4$；辐射常数 $a_R$ 与温度标度 $\Theta$（默认 $1$）由调用方在同一单位制下指定。
- **度规**：$ds^2 = -\alpha^2 dt^2 + \gamma_{xx}(dx + \beta^x dt)^2 + \gamma_{yy} dy^2 + \gamma_{zz} dz^2$，欧拉法向观测者 $n^\mu = (1/\alpha, -\beta^x/\alpha, 0, 0)$。

## 方程与正交标架接口

### 1. 欧拉正交标架（Eulerian Tetrad）与守恒变量

对角空间度规下的局部欧拉正交标架为：
$$e^\mu_{(0)} = n^\mu = (1/\alpha, -\beta^x/\alpha, 0, 0), \qquad e^\mu_{(i)} = \delta^\mu_i / \sqrt{\gamma_{ii}} \quad (i = 1, 2, 3).$$

在该标架中，辐射应力–能量张量 $R^{(a)(b)}$ 具有纯狭义相对论形式 $(\hat{E}, \hat{F}^a, \hat{P}^{ab})$，满足无迹条件 $\operatorname{tr}(\hat{P}) = \hat{E}$ 与可实现性 $|\hat{F}| \le \hat{E}$。流体欧拉三速度与磁场变换为 $\hat{v}^i = \sqrt{\gamma_{ii}} v^i$、$\hat{B}^i = \sqrt{\gamma_{ii}} B^i$，物质守恒量采用无静质量相消的 Valencia 形式 $\tau = \hat{E}_{\text{mat}} - D = (\hat{e} + \beta^x S_x + (1 - \alpha) D) / \alpha$、$\hat{S}^i = S_i / \sqrt{\gamma_{ii}}$。

与 `grmhd.ts` 对齐的坐标基底演化量（每单位固有体积）与守恒律（$\sqrt{-g} = \alpha\sqrt{\gamma}$）：
$$e_K = -\alpha R^t{}_t = \alpha \hat{E} - \beta^x F_x, \qquad F_j = \alpha R^t{}_j = \sqrt{\gamma_{jj}} \hat{F}^j,$$
$$\partial_t(\sqrt{\gamma}\, U_{\text{rad}}) + \partial_x(\sqrt{\gamma}\, f_{\text{rad}}) = \sqrt{\gamma}\,(s_{\text{geom}} + s_{\text{coup}}),$$
其中 $f_{e_K} = -\alpha R^x{}_t$、$f_{F_j} = \alpha R^x{}_j$、$s_{\text{geom}, F_x} = \frac{\alpha}{2} R^{\mu\nu}\partial_x g_{\mu\nu}$（其余分量为零），耦合源项 $s_{\text{coup}} = (-\alpha G_t, \alpha G_j)$ 以相反符号进入 GRMHD 的 $(e, S_j)$ 方程。因度规平稳，局域耦合常微分方程在欧拉正交标架中**精确等价于**固有步长 $\Delta\hat{t} = \alpha\Delta t$ 的狭义相对论耦合方程：
$$\frac{d\hat{E}}{d\hat{t}} = \hat{G}^{(0)}, \quad \frac{d\hat{F}^i}{d\hat{t}} = \hat{G}^{(i)}, \quad \frac{d(\tau_{\text{mat}} + \hat{E})}{d\hat{t}} = 0, \quad \frac{d(\hat{S}^i + \hat{F}^i)}{d\hat{t}} = 0,$$
同时精确保持坐标基底总 Killing 能量 $e + e_K$、总协变动量 $S_j + F_j$、静质量 $D$ 和磁场 $B^i$。

### 2. M1 闭合与精确特征波速

默认采用 **Levermore (1984) 闭合**：假设存在辐射静止系 $u_R^\mu$ 使辐射场各向同性，$R^{\mu\nu} = \frac{4}{3} E_R u_R^\mu u_R^\nu + \frac{1}{3} E_R g^{\mu\nu}$。该闭合是**严格 Lorentz 不变且因果**的，约化通量 $f = |\hat{F}|/\hat{E} \in [0, 1]$ 下的 Eddington 因子为 $\chi(f) = \frac{3 + 4f^2}{5 + 2\sqrt{4 - 3f^2}}$。实现采用在 $f \to 0$ 和 $f \to 1$ 均无 $0/0$ 与相消的等价形式：
$$\hat{P}^{ij} = \frac{1 - f^2}{1 + \sqrt{4 - 3f^2}}\,\hat{E}\,\delta^{ij} + \frac{3}{2 + \sqrt{4 - 3f^2}}\,\frac{\hat{F}^i \hat{F}^j}{\hat{E}}.$$
由于 Levermore M1 等价于声速 $c_s = 1/\sqrt{3}$、速度 $\vec{\beta}_R = \frac{3}{2+\sqrt{4-3f^2}}\vec{f}$ 的超相对论理想流体，沿 $\hat{x}$ 的精确特征波速为：
$$\hat{\lambda}_0 = \beta_{Rx}, \qquad \hat{\lambda}_\pm = \frac{2\beta_{Rx} \pm \sqrt{(1 - \beta_R^2)(3 - \beta_R^2 - 2\beta_{Rx}^2)}}{3 - \beta_R^2}, \qquad \lambda_{\text{coord}} = \frac{\alpha}{\sqrt{\gamma_{xx}}}\hat{\lambda} - \beta^x.$$
在 Kerr–Schild 视界内部（$r < 2M$）满足 $\lambda_+ < 0$，所有辐射特征线均指向内部。另可选 `'minerbo'` 与 `'eddington'` 闭合用于对照（均非 Lorentz 不变；`'eddington'` 无法捕捉 $c=1$ 自由流）。

### 3. 协变辐射四力与隐式刚性求解器

共动流体参考系中的灰体辐射四力为 $\tilde{G}^{(0)} = \kappa_a(E_{\text{eq}} - \tilde{E}) + \eta_{\text{extra}}$、$\tilde{G}^{(i)} = -(\kappa_a + \kappa_s)\tilde{F}^i$；协变形式为：
$$G^\mu = (\kappa_a E_{\text{eq}} + \eta_{\text{extra}} + \kappa_s \tilde{E}) u^\mu + (\kappa_a + \kappa_s) R^{\mu\nu} u_\nu.$$

- **固定背景隐式求解（`solveImplicitRadiationSource`）**：将后向欧拉方程 $\hat{U} - \hat{U}^n = \Delta\hat{t}\,\hat{G}(\hat{U})$ 经逆 Lorentz 助推 $\Lambda^{-1}$ 化为共动变量 $(\tilde{E}, \tilde{F})$ 的方程，按 $(W + \tau_a)$ 和 $(W + \tau_{\text{tot}})$ 归一化后，当 $\kappa\Delta\hat{t} \to \infty$ 时雅可比条件数趋于 $1$（单位阵），无刚性病态，带可实现性回溯线搜索保证 $|\tilde{F}| < \tilde{E}$；静止流体走精确闭式解。
- **全耦合保守隐式求解（`solveImplicitCoupledSource` / `coupleGrmhdRadiationSource`）**：以更新后的流体四速度空间分量与对数压强 $(u^1, u^2, u^3, \ln p)$ 为 4 维未知量（自动保证 $\rho > 0, p > 0, |\hat{v}| < 1$），内层调用固定背景辐射隐式求解器得到可实现的 $(\hat{E}^*, \hat{F}^*)$，外层求解无静质量相消的守恒残差 $(\tau_{\text{mat}} - \tau^n) + (\hat{E}^* - \hat{E}^n) = 0$、$(\hat{S}^i - \hat{S}^{n,i}) + (\hat{F}^{*,i} - \hat{F}^{n,i}) = 0$。吸收刚性且初始远离平衡时用单调凸四次方程 $c_V T + \beta a_R T^4 = E$ 生成初值。支持任意磁化 $\hat{B}$、纯散射（$\kappa_a = 0$）和温密依赖不透明度（如 Kramers）。

### 4. 一维 IMEX 有限体积与渐近保持（AP）扩散通量

- 重构：对欧拉正交原语 $(\hat{E}, \hat{F}^a/\hat{E})$ 做 PLM（`constant`/`minmod`/`mc`，默认 `mc`），非可实现面态退回单元中心值。
- 黎曼通量：`hll`（默认）或 `llf`。开启 `asymptoticPreserving`（默认 `true`）时，用调和平均面不透明度 $\bar{\kappa}_{\text{tot}} = 2\kappa_L\kappa_R/(\kappa_L+\kappa_R)$ 计算面光深 $\tau_f = \bar{\kappa}_{\text{tot}}\sqrt{\gamma_{xx}}\Delta x$，按 $a_{\text{AP}} = 1/(1 + \tau_f^2)$ 在纯双曲通量与光学厚捕获平流 + Fick 扩散通量（保持弯曲时空 Tolman–Ehrenfest 梯度 $\partial_x(\alpha^4\tilde{E}) = 0$）之间平滑混合：真空（$\tau_f = 0$）完全退化为纯双曲 HLL/LLF，光学厚（$\tau_f \gg 1$）精确恢复 $D = 1/(3\kappa_{\text{tot}})$ 扩散与运动流体平流，且在任意 $\tau_f \in [0, \infty)$ 下均满足双曲 CFL 稳定性。
- 时间推进：`'imex-euler'`（1 阶 L-稳定、SSP、全局刚性精确）或 `'imex-ars2'`（默认，2 阶 L-稳定、全局刚性精确 ARS(2,2,2)，取 $\gamma = 1 + 1/\sqrt{2}, \delta = 1/\sqrt{2}$，其隐式稳定函数对所有 $x \ge 0$ 满足 $0 < R(-x) \le 1$，刚性松弛单调保正，无负能量过冲）。

## 接口与示例

```ts
import {idealGasEos, primitiveToConserved} from '@dajiaohuang/orbcraft/physics/relativity'
import {kerrSchildSchwarzschildMetric, createMetricSample, minkowskiMetric} from '@dajiaohuang/orbcraft/physics/relativity'
import {
  radOrthonormalToConserved, massOpacityModel, coupleGrmhdRadiationSource,
  RadM11D, CoupledGrmhdRadM11D,
} from '@dajiaohuang/orbcraft/physics/relativity'

// 1. 逐点正交标架 GRMHD + 辐射刚性耦合接口
const g = kerrSchildSchwarzschildMetric(1).sample(3.0, createMetricSample())
const eos = idealGasEos(5 / 3)
const thermal = massOpacityModel({kappaAMass: 100, kappaSMass: 200, radiationConstant: 1.0})
const matterC = primitiveToConserved({rho: 1, p: 0.4, vx: -0.1, vy: 0, vz: 0, bx: 0.1, by: 0.2, bz: 0}, g, eos)
const radC = radOrthonormalToConserved({E: 2.0, fx: -0.8, fy: 0.2, fz: 0}, g)
const exchanged = coupleGrmhdRadiationSource(matterC, radC, g, eos, thermal, 0.05)

// 2. 一维耦合 GRMHD + M1 辐射流体演化
const sim = new CoupledGrmhdRadM11D({
  metric: minkowskiMetric(), eos, thermal, xMin: 0, xMax: 1, cells: 64,
  boundary: {
    left: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
    right: {matter: {kind: 'periodic'}, radiation: {kind: 'periodic'}},
  },
})
sim.initialize(x => ({
  matter: {rho: 1, p: 0.5, vx: 0, vy: 0, vz: 0, by: 0, bz: 0},
  radiation: {E: 1 + 0.2 * Math.cos(2 * Math.PI * x), fx: 0, fy: 0, fz: 0},
}))
sim.advanceTo(0.2)
console.log(sim.diagnostics().combinedBudgetResidual)
```

| 导出 | 作用 |
| --- | --- |
| `m1EddingtonFactor`, `m1PressureTensor`, `m1RadiationRestVelocity`, `isRealizableRadiation` | M1 闭合系数、对称压强张量（无奇异/无相消）、辐射静止系速度与可实现性检验 |
| `lorentzBoost4Vector`, `eulerianToComovingRadiation`, `comovingToEulerianRadiation` | 三维任意速度 Lorentz 助推与欧拉↔共动辐射张量变换 |
| `radOrthonormalToConserved`, `radConservedToOrthonormal`, `grmhdPrimitiveToOrthonormal`, `grmhdOrthonormalToPrimitive`, `grmhdConservedToOrthonormal`, `grmhdOrthonormalToConserved`, `grmhdOrthonormalFromPrimitive`, `grmhdPrimitiveFromOrthonormal` | 局部欧拉正交标架 ↔ 坐标基底 GRMHD/辐射互转接口 |
| `radM1StressEnergy`, `radM1ToFlux`, `radM1MomentumSource`, `radM1CharacteristicSpeeds`, `evaluateRadM1`, `RadM1Work` | 4×4 $R^{\mu\nu}$、3+1 通量、几何动量源项、精确特征波速及零分配内层结构 |
| `radiationFourForceComoving`, `radiationFourForceOrthonormal`, `radiationFourForceCoordinate` | 吸收/发射/散射协变辐射四力（共动、欧拉正交、坐标基底） |
| `constantOpacityModel`, `massOpacityModel`, `kramersOpacityModel`, `thermalEquilibriumTemperature` | 常用不透明度与 LTE 平衡温度四次方程求解 |
| `solveImplicitRadiationSource`, `solveImplicitCoupledSource`, `coupleGrmhdRadiationSource` | 固定背景与全耦合保守刚性隐式源项求解器（支持极刚性 $\kappa\Delta\hat{t} \gg 1$ 与磁化 GRMHD） |
| `RadM11D`, `CoupledGrmhdRadM11D` | 一维 IMEX 有限体积辐射输运求解器与全耦合 GRMHD+M1 辐射流体求解器 |

## 验证

`rtk bun test tests/unit/relativity-radM1.test.ts`（20 项测试，3911 个断言，约 1.6 秒）。下表均为本机实测结果：

| 检验 | 实测结果 |
| --- | --- |
| Levermore 严格 Lorentz 不变性与辐射静止系分解（随机三维场，$W \le 20$，$f \le 0.995$） | 静止系残差 $< 10^{-13}$，共动闭合一致 $< 10^{-11}$，往返 $< 10^{-10}$（匹配 $(4W^2)^2\varepsilon_{\text{mach}}$ 条件数） |
| 4D $R^{\mu\nu}$ 无迹性、对称性与独立 Valencia/Killing 通量公式（5 种度规含位移） | 一致到 $< 10^{-12}$ |
| Levermore 特征波速 vs 数值 4×4 通量雅可比特征值及 Kerr–Schild 视界内捕获 | $\det(J - \lambda I) < 10^{-7}$；视界内（$r = 1.5 < 2M$）$\lambda_+ < 0$ |
| 正交标架 GRMHD 互转与协变四力 $G^\mu$（5 种度规、任意三维速度与磁场） | 一致到 $< 10^{-11}$，LTE 平衡时 $|G^\mu| < 10^{-11}$ |
| 固定背景隐式刚性求解器（$\kappa\Delta\hat{t} \in [10^{-2}, 10^{12}]$，相对论运动 $W \approx 3.2$） | 精确收敛至 LTE（$< 10^{-10}$）；纯散射满足不变量 $\tilde{E} \to \hat{E}^n - \hat{v}\cdot\hat{F}^n$（$< 10^{-10}$） |
| 保守全耦合隐式求解器（辐射主导/气体主导 LTE 四次根、磁化纯散射拖曳、Kramers、5 种弯曲度规） | 能量与动量守恒误差 $< 10^{-11}$；热力学第二定律满足（纯散射拖曳增温）；后向欧拉自收敛阶 $\approx 1.03$ |
| Tolman–Ehrenfest 平衡（$\alpha^4\hat{E} = \text{const}$）逐点与演化（Rindler、Schwarzschild） | 逐点残差 $< 10^{-7}$；真空演化 24/48/96 格相对 L2 误差 Rindler $3.22\times 10^{-3} \to 5.04\times 10^{-4} \to 1.03\times 10^{-4}$，Schwarzschild $4.16\times 10^{-4} \to 4.76\times 10^{-5} \to 6.25\times 10^{-6}$；光学厚 AP（$\kappa = 500$）误差 $< 10^{-5}$ |
| Schwarzschild 精确稳态球对称出射光度（$r^2(1-2M/r)\hat{E} = \text{const}$） | 逐点通量散度减几何源项残差 $< 10^{-6}$ |
| 光学薄线性辐射声波（相速 $c/\sqrt{3}$，32/64/128 格） | 归一化 L2 误差 $9.31\times 10^{-3} \to 2.70\times 10^{-3} \to 7.61\times 10^{-4}$（约 1.82 阶），守恒残差 $< 10^{-12}$ |
| 光学薄自由流脉冲（$f \approx 1$）与光学厚运动流体平流（$v = 0.5, \kappa_s = 500$） | 峰值分别准确位于 $x_0 + c t$ 与 $x_0 + v t$，守恒残差 $< 10^{-11}$ |
| 光学厚静态扩散极限（$\kappa_s = 1000, \tau_{\text{cell}} = 62.5 \dots 15.6$，32/64/128 格） | 精确匹配 $D = 1/(3\kappa_s)$，L2 误差 $2.50\times 10^{-3} \to 5.99\times 10^{-4} \to 1.41\times 10^{-4}$（约 2.08 阶） |
| 极端偏离平衡的刚性松弛（$E^n/E_{\text{eq}} = 10^3$ 与 $10^{-4}$，$\kappa_a$ 至 $10^6$，`imex-ars2`） | 全程单调保正，无负能量过冲 |
| 耦合光学厚气体+辐射声波（$\beta = 0.5, \kappa_a = \kappa_s = 10^4$）与镜像对称性 | 相位匹配精确有效声速 $c_{s,\text{eff}}$（误差 $< 0.03\text{ rad}$）；合并守恒账残差 $< 10^{-11}$；宇称对称到 $10^{-12}$ |

## 数值边界与注意事项

1. **极高光深显式评估 $G(\hat{U})$ 的相消**：在 $\kappa\Delta\hat{t} \gtrsim 10^{10}$ 时，直接计算 $\kappa_a(E_{\text{eq}} - \tilde{E})$ 会把二进制舍入放大 $O(\kappa\Delta\hat{t}\cdot\varepsilon_{\text{mach}})$。`solveImplicitRadiationSource` 返回的 `fourForce` 直接使用无相消的隐式差分 $(\hat{U}^{n+1} - \hat{U}^n)/\Delta\hat{t}$。
2. **极冷强磁化物质恢复**：与 `grmhd.ts` 相同，在 $p/\rho \lesssim 10^{-8}$ 的强磁化区域，由坐标守恒量恢复气体压强受 binary64 中 $E - D$ 相消限制。
3. **非良好平衡双曲格式**：在光学薄至中等光深（$\tau_f \lesssim 1$）下，引力场中的静态平衡保持到空间截断误差（约二阶），不是精确良好平衡格式；在光学厚 AP 区域（$\tau_f \gg 1$），扩散通量直接差分 $\alpha^4\tilde{E}$，自动保持 Tolman–Ehrenfest 平衡。
4. **单一步长限制**：`imex-ars2` 的显式第一阶段步长为 $\gamma\Delta t \approx 1.707\,\Delta t$，因此默认 `cfl = 0.25`（有效阶段库朗数 $\approx 0.43 < 0.5$）。
