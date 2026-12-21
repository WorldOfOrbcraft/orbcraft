# 相对论磁化喷流演化、Lorentz 聚束与 Blandford–Znajek 诊断

`src/physics/relativity/jet.ts` 汇总导出四个子模块：`jetBeaming.ts`（相对论运动学与聚束）、`jetBz.ts`（Blandford–Znajek 能量提取诊断）、`jetNozzle.ts`（轴对称喷管几何、解析稳态参考解与 SI 换算）和 `jetEvolution.ts`（基于 `Grmhd1D` 的含时喷流演化及同步辐射转移接口）。全部在 CPU 上以 binary64 计算，不依赖 React、数据库或外部目录。输出属于**物理模型计算结果**，不是观测数据。

## 适用范围与模型边界

| 已实现 | 未实现 / 明确边界 |
| --- | --- |
| 基于既有 `Grmhd1D`（Valencia 3+1 + Killing 能量守恒）的一维轴对称磁通管演化，**完整演化三个速度分量与三个磁场分量**（含方位角旋转 $v_\phi$、环向磁场 $B_\phi$、Poynting 能流、Alfvén 波与相对论内激波） | 二维/三维 GRMHD；不自洽求解二维 Grad–Shafranov 跨场平衡，不演化时空度规 |
| 平直空间幂律（圆柱/抛物/圆锥）、折线准直（Asada–Nakamura 型）和差分磁面发散（$w_\perp / r_\perp > 1$）喷管，以及 Kerr–Schild Schwarzschild 径向锥形通道 | 含 $g_{t\phi} \neq 0$ 的二维 Kerr 旋转背景流场演化（`Grmhd1D` 仅支持对角空间度规和 $\beta^x$ 位移） |
| 精确解析/半解析稳态参考解：相对论流体 Bernoulli 喷管、相对论磁化 Michel / Weber–Davis 风解与冷风极限 $\Gamma_\infty = (1+\sigma_M^{2/3})^{1/2}$ | 跨越慢/Alfvén/快磁声临界点的全自动跨临界初值求解（稳态求解器在超 Alfvén 区求解 super-fast 或 sub-fast 支） |
| Kerr 黑洞视界 Blandford–Znajek 功率（经典 BZ77 与 Tchekhovskoy–Narayan–McKinney 2010 高自旋展开）、力矩、视界耗散（热力学第二定律）与 MAD 磁通诊断 | 视界无力磁层的二维数值解 |
| Lorentz 聚束、光行差、视超光速、连续喷流 $\delta^{2+\alpha}$ 与离散团块 $\delta^{3+\alpha}$ 增强、螺旋/无序磁场 $B'_\perp$，以及向 `synchrotronMedium` + `integrateTransfer` 的 SI 桥接 | 同步辐射发射/吸收核本身归 `synchrotron.ts` 所有；单流体理想 GRMHD 不自洽演化非热电子能谱，电子分布需由调用方显式指定微观处方；一维轴向聚束在 $v_\phi \neq 0$ 时忽略喷流两侧的方位角多普勒调制 |

## 核心方程

### 1. Lorentz 聚束与辐射转移（`jetBeaming.ts`）

设喷流团块速度 $\beta = v/c \in [0, 1)$，Lorentz 因子 $\Gamma = (1-\beta^2)^{-1/2}$，宿主系视线夹角 $\theta \in [0, \pi]$，宇宙学红移 $z \ge 0$。

- 为避免 $\Gamma \gg 1, \theta \to 0$ 的相消误差，以 $1 - \beta\cos\theta = \frac{1}{\Gamma^2(1+\beta)} + 2\beta\sin^2(\theta/2)$ 计算多普勒因子 $\delta = [\Gamma(1-\beta\cos\theta)]^{-1}$ 与观测红移因子 $g = \delta / (1 + z)$。
- 光行差：$\cos\theta' = (\cos\theta - \beta)/(1-\beta\cos\theta)$，$\sin\theta' = \delta \sin\theta$。
- 视横向速度（Rees 1966）：$\beta_{\text{app}} = \beta\sin\theta/(1-\beta\cos\theta)$，在临界角 $\theta_* = \arcsin(1/\Gamma)$ 处取得极大值 $\beta_{\text{app,max}} = \Gamma\beta$，此时 $\delta = \Gamma$ 且 $\theta' = \pi/2$。
- 比强度不变量 $I_\nu/\nu^3$ 给出 $I_{\text{obs}}(\nu_{\text{obs}}) = g^3 I'_{\nu'}(\nu_{\text{obs}}/g)$。在宿主系路径长度 $\Delta s_{\text{lab}}$ 上，共动固有光程为 $\ell = \Delta s_{\text{lab}}/\delta$（不含 $1+z$）。对幂律谱 $F'_{\nu'} \propto \nu'^{-\alpha}$，固定观测频率下连续稳态喷流流量按 $\delta^{2+\alpha}$ 增强（Lind & Blandford 1985），离散运动团块按 $\delta^{3+\alpha}$ 增强；正反双喷流流量比 $R_J = [(1+\beta\cos\theta)/(1-\beta\cos\theta)]^{p+\alpha}$（$p=2$ 连续，$p=3$ 团块），与 $z$ 无关。
- 螺旋磁场 $(B'_p, B'_\phi)$ 沿方位角平均的垂直视线均方根场为 $\langle B'^2_\perp \rangle_\phi = B'^2_p \sin^2\theta' + B'^2_\phi(\cos^2\theta' + \tfrac{1}{2}\sin^2\theta')$；无序各向同性场取 $B'_\perp = \sqrt{2/3}\,B'$，与总 Liénard 功率一致。

### 2. Blandford–Znajek 能量提取（`jetBz.ts`）

采用 exact SI 单位，借助 `kerr.ts` 的精确 Kerr 视界量（$r_g = GM/c^2$、$r_+ = r_g(1+\sqrt{1-a_*^2})$、$\Omega_H = c a_*/(2 r_+)$、$\omega_H = \Omega_H r_g / c \in [0, 1/2]$）与自由空间/视界阻抗 $Z_0 = \mu_0 c \approx 376.730\ \Omega$：

$$P_{\text{BZ}} = \frac{\kappa}{\mu_0 c} \left[4\nu_F(1-\nu_F)\right] \Omega_H^2 \Phi_H^2 f(\omega_H)$$

- $\Phi_H = \frac{1}{2}\oint_H |B_n|\, dA\ [\text{Wb}]$ 为单半球视界磁通（或由视界法向场 $B_H$ 按 $\Phi_H = \frac{1}{2}A_H B_H$ 给定）。
- $\nu_F = \Omega_F/\Omega_H \in [0, 1]$，最大功率在阻抗匹配 $\nu_F = 1/2$ 处取得。电磁力矩 $\dot{J} = P_{\text{BZ}}/\Omega_F$，黑洞自转能损率 $\Omega_H \dot{J}$，视界熵增耗散 $\dot{Q}_H = (\Omega_H - \Omega_F)\dot{J} \ge 0$（$\nu_F = 1/2$ 时提取功率与视界耗散各占一半）。
- 几何系数 $\kappa = 1/(6\pi) \approx 0.05305$（分裂单极，BZ77 解析值）或 $\kappa = 0.044$（抛物磁层）。高自旋修正默认取 Tchekhovskoy, Narayan & McKinney (2010, eq. 9) 的六阶展开 $f(\omega_H) = 1 + 1.38\omega_H^2 - 9.2\omega_H^4$（极端自旋 $\omega_H = 0.5$ 时 $f = 0.77$）；可选 `'bz77'` 取 $f \equiv 1$。
- 给定吸积率 $\dot{M}$ 时，按高斯 TNM11 约定给出无量纲视界磁通 $\phi_{\text{BH}} = \sqrt{4\pi/\mu_0}\,\Phi_H / \sqrt{\dot{M} r_g^2 c}$ 与喷流效率 $\eta_{\text{BZ}} = P_{\text{BZ}}/(\dot{M}c^2) = \frac{\kappa}{4\pi}\phi_{\text{BH}}^2\omega_H^2 [4\nu_F(1-\nu_F)] f(\omega_H)$（在 $a_* = 0.99$、MAD 饱和 $\phi_{\text{BH}} \approx 47\text{--}50$ 时 $\eta_{\text{BZ}} > 1$）。

### 3. 轴对称磁通管演化与稳态参考解（`jetNozzle.ts`, `jetEvolution.ts`）

在 `Grmhd1D` 中取 $x$ 为喷流轴向/径向坐标，$y = \phi$ 为方位角（$\gamma_{yy} = r_\perp(x)^2$），$z$ 为跨磁面宽度方向（$\gamma_{zz} = w_\perp(x)^2$），于是 $\sqrt{\gamma} = \sqrt{\gamma_{xx}}\, r_\perp w_\perp$，$\nabla\cdot\mathbf{B}=0$ 由 $\sqrt{\gamma} B^x = \Phi = \text{const}$ 精确保证。

对平直喷管（$\alpha=1, \beta^x=0, \gamma_{xx}=1$），定常理想相对论 MHD 严格守恒五个不变量：

1. 极向磁通 $\Phi = r_\perp w_\perp B_p$
2. 质量通量 $J_M = r_\perp w_\perp \rho u_p$
3. 熵常数 $K = p / \rho^\Gamma$
4. Ferraro 等转角速度 $\Omega_F = (v_\phi - v_p B_\phi / B_p)/r_\perp$
5. 比角动量 $L = r_\perp h u_\phi - (\Phi/J_M) r_\perp B_\phi$ 与总 Bernoulli 能量 $\mu = h W - (\Omega_F \Phi / J_M) r_\perp B_\phi = \mu_{\text{HD}} + \mu_{\text{EM}}$

联立化为关于极向四速度 $u_p$ 的单变量代数方程（`solveMagnetizedJet`）：

$$h W = \frac{\mu(M_A^2 - 1) + \Omega_F L}{M_A^2 - 1 + (\Omega_F r_\perp)^2}, \quad h u_\phi = \frac{M_A^2(L/r_\perp) - \Omega_F r_\perp(\mu - \Omega_F L)}{M_A^2 - 1 + (\Omega_F r_\perp)^2}, \quad (hW)^2 - (h u_\phi)^2 = h^2(1 + u_p^2)$$

其中 $M_A^2 = J_M h u_p r_\perp w_\perp / \Phi^2$。在无磁流体极限还原为精确相对论 Bernoulli 喷管（`solveBernoulliJet`，热火球区 $\Gamma \propto R$，冷极限 $W \to \mu$）；在冷圆锥极限（$w_\perp = r_\perp, K \to 0$）还原为 Michel (1969) 临界风解 $u_\infty = \sigma_M^{1/3}$、$\Gamma_\infty = (1+\sigma_M^{2/3})^{1/2}$、$\sigma_\infty = \sigma_M^{2/3}$；当指定差分磁面发散 $w_\perp / r_\perp > 1$（Begelman & Li 1994; Lyubarsky 2009）时，Poynting 能流持续转化为整体动能，突破圆锥 Michel 上限。

### 4. SI 标度与同步辐射能谱桥接

`Grmhd1D` 使用几何 Heaviside–Lorentz 单位（$c = 1$，磁压 $b^2/2$，无 $4\pi$）。给定 `JetSiScale` 的坐标长度单位 $L_0\ [\text{m}]$、静质量密度单位 $\rho_0\ [\text{kg m}^{-3}]$（或等效参考磁场 $B_0 = \sqrt{\mu_0\rho_0}\,c\ [\text{T}]$）和无量纲截面因子 $\kappa_A$（圆截面默认 $\pi$）：

| 物理量 | 代码量 | SI 换算 | 单位 |
| --- | --- | --- | --- |
| 长度 / 时间 | $x,\ t$ | $L_0 x,\ (L_0/c)\, t$ | $\text{m},\ \text{s}$ |
| 密度 / 压强 | $\rho,\ p$ | $\rho_0 \rho,\ \rho_0 c^2 p$ | $\text{kg m}^{-3},\ \text{Pa}$ |
| 共动磁场 | $b = \sqrt{b^2}$ | $B'_{\text{SI}} = \sqrt{\mu_0 \rho_0}\,c\, b$ | $\text{T}$ |
| 质量流率 / 喷流功率 | $J_M,\ F$ | $\kappa_A \rho_0 c L_0^2 J_M,\ \kappa_A \rho_0 c^3 L_0^2 F$ | $\text{kg s}^{-1},\ \text{W}$ |
| 角动量流（力矩）/ 角速度 | $\dot{J},\ \Omega_F$ | $\kappa_A \rho_0 c^2 L_0^3 \dot{J},\ (c/L_0)\Omega_F$ | $\text{N m},\ \text{rad s}^{-1}$ |

无量纲量 $\sigma = b^2/(\rho h)$、$\beta = 2p/b^2$ 与 $\sigma_{\text{flux}} = F_{\text{EM}}/F_{\text{HD}}$ 在变换下严格不变。

`buildJetSynchrotronInputs` 按调用方给定的非热幂律电子处方（`'energy-fraction'` $u_e = \epsilon_e u_{\text{int}}$、`'magnetic-fraction'` $u_e = \epsilon_B u_B$ 或 `'number-fraction'` $n_e = f_e \rho/m_i$）生成严格守恒电子数密度与总电子能量的对数分箱 `ElectronBin[][]` 以及 `TransferRays`，直接传入 `synchrotronMedium` 与 `integrateTransfer`。`'transverse'` 模式用圆截面平均弦长 $\Delta s_{\text{lab}} = \frac{\pi R}{2\sin\theta}$ 并配合 `integrateJetFluxDensity` 对天空立体角 $d\Omega = 2 R\Delta z\sin\theta/d_A^2$ 积分，在光学薄均匀极限下精确还原 $F_\nu = \frac{(1+z)\delta^2}{d_L^2} j'_{\nu'}(\nu_{\text{obs}}(1+z)/\delta) V_{\text{lab}} \propto \delta^{2+\alpha}$；`'axial'` 模式支持 $\theta = 0$ 正迎耀变体视线。

## 使用示例

```ts
import {
  idealGasEos,
  synchrotronMedium,
  integrateTransfer,
  blandfordZnajekDiagnostics,
  buildJetSynchrotronInputs,
  integrateJetFluxDensity,
  jetSiScaleFromBlackHole,
  magnetizedJetFromBase,
  powerLawNozzle,
  RelativisticJet1D,
  solveMagnetizedJet,
} from '@dajiaohuang/orbcraft/physics/relativity'

const eos = idealGasEos(4 / 3)
const nozzle = powerLawNozzle({radius0: 1.5, z0: 1, exponent: 0.5, widthExponent: 0.85})
const inv = magnetizedJetFromBase({
  rho: 0.3, p: 0.1, vx: 0.82, vPhi: 0.1, bPoloidal: 1.0, bPhi: -1.8,
  radius: nozzle.radius(1), width: nozzle.width(1), eos,
})
const exactAt = (z: number) => {
  const {bx: _bx, ...rest} = solveMagnetizedJet(inv, nozzle.radius(z), nozzle.width(z), 'super-fast').primitive
  return rest
}

const jet = new RelativisticJet1D({
  nozzle, eos, zMin: 1.5, zMax: 6.5, cells: 128, magneticFlux: inv.magneticFlux,
  boundary: {left: {kind: 'fixed', state: exactAt}, right: {kind: 'outflow'}},
})
jet.initializeMagnetizedSteady(inv, 'super-fast')
jet.advanceTo(1.2)

const scale = jetSiScaleFromBlackHole({massKg: 6.5e9 * 1.98847e30, magneticFieldT: 1e-3})
const bz = blandfordZnajekDiagnostics({massKg: 6.5e9 * 1.98847e30, spin: 0.9, horizonFieldT: 1e-3})
const syncIn = buildJetSynchrotronInputs(jet.profile(), eos, scale, {viewingAngleRad: 0.3}, {
  gammaMin: 20, gammaMax: 1e4, powerLawIndex: 2.5,
  normalization: {mode: 'magnetic-fraction', epsilonB: 0.1},
})
const nu = Float64Array.of(2.3e11)
const intensity = new Float64Array(jet.cells)
integrateTransfer({medium: synchrotronMedium(syncIn.segments), rays: syncIn.rays, nuObsHz: nu, out: intensity})
const fNu = integrateJetFluxDensity({
  intensities: intensity, frequencyCount: 1,
  radiiM: syncIn.diagnostics.map(c => c.radiusM), dzM: jet.dz * scale.lengthM,
  viewingAngleRad: 0.3, angularDiameterDistanceM: 5.2e23,
})
console.log(bz.powerW, jet.diagnostics().accelerationRatio, fNu[0])
```

## 验证

运行 `rtk bun test tests/unit/relativity-jet.test.ts`（约 0.25 s），覆盖：

- Lorentz 聚束极限（非相对论、$\Gamma=1000$ 无相消正迎/背离、临界角 $\theta_* = \arcsin(1/\Gamma)$ 的视超光速极大值 $\beta_{\text{app}}=\Gamma\beta$）、正反喷流比 $R_J$、螺旋/无序磁场 $B'_\perp$。
- Blandford–Znajek 极限（$a_*=0$ 零功率、慢自旋 $a_*^2$ 标度、阻抗匹配 $\nu_F=1/2$ 与黑洞热力学第二定律视界耗散非负、TNM10 高自旋 MAD 效率 $\eta_{\text{BZ}} > 1$、极端自旋 $f(0.5)=0.77$ 与 M87* 量级核对）。
- 稳态参考解与逐点残差：Bernoulli 喷管（$\Gamma \propto R$ 火球标度、冷极限 $W\to\mu$、亚声速/超声速支与壅塞拒斥）、静电纯极向场零轴向力、Michel 冷风临界极限、差分准直 Poynting 加速，以及全部 7 个守恒量的逐点残差 $|\partial_z(\sqrt{\gamma}f)-\sqrt{\gamma}s| < 10^{-7}$。
- 含时演化：磁化加速喷流在 32/64/128 格上的 ~2 阶收敛（相对 $L_2 < 2\times 10^{-4}$）、折线准直喷管、Kerr–Schild 弯曲径向喷流与相对论磁化内激波碰撞；守恒账残差 $< 10^{-12}$、$\nabla\cdot\mathbf{B} < 10^{-13}$、流体+电磁能量分解残差 $< 10^{-12}$。
- 端到端 SI 与 `synchrotronMedium` + `integrateTransfer` 联调：幂律分箱（含 $p_e=1,2$）数密度与能量守恒到 $10^{-13}$、光学薄连续喷流 $\delta^{2+\alpha}$ 增强与体积恒等式、宇宙学红移 $(1+z)/d_L^2$ 标度、自吸收 $\nu^2$（$\nu \ll \nu_c(\gamma_{\min})$）与 $\nu^{5/2}$ 及 $\delta^{1/2}$ 聚束、以及 $\theta=0$ 轴向耀变体光线。

## 参考文献

- Blandford & Znajek (1977), *MNRAS* 179, 433 — Kerr 黑洞电磁提取功率与分裂单极/抛物解。
- Thorne, Price & MacDonald (1986), *Black Holes: The Membrane Paradigm*, Ch. IV — 视界阻抗 $Z_0 = \mu_0 c$。
- Tchekhovskoy, Narayan & McKinney (2010), *ApJ* 711, 50; (2011), *MNRAS* 418, L79 — 高自旋展开 $f(\omega_H)$ 与 MAD 磁通饱和。
- Michel (1969), *ApJ* 158, 727; Camenzind (1986), *A&A* 162, 32; Beskin (1997), *Phys. Usp.* 40, 659 — 相对论磁化风不变量与临界解。
- Begelman & Li (1994), *ApJ* 426, 269; Komissarov et al. (2009), *MNRAS* 394, 1182; Lyubarsky (2009), *ApJ* 698, 1570 — 差分磁面发散与 Poynting 加速。
- Rees (1966), *Nature* 211, 468; Blandford & Königl (1979), *ApJ* 232, 34; Lind & Blandford (1985), *ApJ* 295, 358 — 视超光速与相对论喷流聚束。
- Asada & Nakamura (2012), *ApJ* 745, L28 — 抛物向圆锥过渡的喷流准直剖面。
