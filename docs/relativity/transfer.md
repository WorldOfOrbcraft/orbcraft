# 协变辐射转移与吸积盘局域发射

源码：`src/physics/relativity/transfer.ts`（Planck、红移、转移求解器）、`transferMedia.ts`（发射与吸收律）、
`transferDisk.ts`（Novikov–Thorne 盘通量、圆轨道红移、盘面强度）、`transferQuadrature.ts`（自适应 Gauss–Kronrod）。
全部在 CPU 上用 binary64 计算，SI 单位。核心不依赖 React、数据库或地球数据。
Kerr 测地线追踪由调用方提供：本模块只接收沿光线的分段和每段的红移 g，不含追踪器、等离子体模拟或渲染。
这些文件尚未写入 `src/physics/relativity.ts` 总入口（该文件不在本任务范围），导出名与现有入口无冲突，需要时直接追加 `export * from './relativity/transfer*'` 四行。

## 方程与约定

光线上 𝓘 = I_ν/ν³ 在真空中不变。介质静止系中 dI_ν/dℓ = j_ν − α_ν I_ν，等价于

d𝓘/dℓ = j_ν/ν³ − α_ν 𝓘，

ℓ 是**介质静止系中的固有路径长度**，ν 是静止系频率，j_ν 单位 W m⁻³ Hz⁻¹ sr⁻¹，α_ν 单位 m⁻¹（已扣除受激发射）。
g = ν_obs/ν_emit。常系数一段的精确解：

𝓘_out = 𝓘_in e^{−τ} + (jℓ/ν_emit³) φ(τ)，τ = αℓ，φ(τ) = (1 − e^{−τ})/τ，φ(0) = 1。

观测强度 I_obs = ν_obs³ 𝓘。光学薄时 I_obs = g³ j ℓ，光学厚时 I_obs 趋于 g³ S_ν，S_ν = j/α；热介质 S_ν = B_ν(T)，
黑体经红移仍是黑体，温度变为 gT。表面发射的辐射通量按 g⁴ 变化：∫I_obs dν_obs = g⁴ ∫I_emit dν_emit。
仿射步长 Δλ 换算：当波矢归一为观测者看到单位频率（−k·u_obs = 1）时，ℓ = Δλ/g（`comovingPathLengthM`）。
不含散射。电子散射临边昏暗只是盘面强度的角分布近似，不是散射转移。

## 输入与顺序

`integrateTransfer(options)` 的全部输入如下。

| 字段 | 内容 |
| --- | --- |
| `nuObsHz` | 观测频率数组，Hz，每项有限且大于 0 |
| `rays.rayOffsets` | `Uint32Array`，长度为光线数 + 1，以 0 开头、单调不减，最后一项不超过段数组长度。第 r 条光线占段 `rayOffsets[r]` 至 `rayOffsets[r+1]−1` |
| `rays.pathM` | 每段静止系固有路径长度，m，有限且不小于 0 |
| `rays.redshift` | 每段 g，有限且大于 0 |
| `medium` | `TransferMedium`：`coefficients(段号, 静止系频率, out)` 写 `out[0]=j`、`out[1]=α`，均有限且不小于 0。段号是全局段数组下标，每段状态按常数处理，取段中点值得到二阶精度 |
| `order` | `'from-observer'`（默认）：每条光线的第 0 段最靠近观测者，后向光线追踪自然产生这种顺序。`'toward-observer'`：最后一段最靠近观测者，即按光子传播方向存放 |
| `surface` | 可选。`emitter.specificIntensity(光线号, 静止系频率)` 与逐光线 `redshift`（NaN 或不大于 0 表示没有表面）。表面在最后一段之外，被表面截断的光线只传入表面之前的段 |
| `transmittanceCutoff` | 默认 1e-15。透射率降到此值即停止，被截断的 (光线, 频率) 数量在返回值的 `truncated` 中。0 表示积分所有段，表面项因此最多漏掉 cutoff × 表面强度 |
| `out` | 输出观测强度，W m⁻² Hz⁻¹ sr⁻¹，布局 `out[光线 × 频率数 + 频率号]` |
| `opticalDepth` | 可选，同布局，总光学深度（不含表面） |

求解从观测者向外累积：I = Σ_k T_k 𝓘_k + T_total 𝓘_surface，T_k 是第 k 段与观测者之间所有段的透射率。
这是分段常数的精确形式解，对任意段数、任意光学深度（含 τ → 0 与 τ → ∞）都稳定。
频率批量时每条光线每个频率各走一遍，不改动输入，只写 `out` 与 `opticalDepth`。

从 Kerr 追踪结果建段的步骤：沿光线取采样点，段长取静止系固有长度（仿射步长除以该点 g），g 与介质状态取段中点，
介质状态数组按全局段号排列。表面交点给出 `surface.redshift` 与表面发射器的逐光线数据。

## API 汇总

| 名称 | 作用 |
| --- | --- |
| `planckSpecificIntensity(ν, T)` | B_ν，Wien 尾部用对数避免溢出，ν 或 T 为 0 时为 0 |
| `planckInvariantIntensity(ν, T)` | B_ν/ν³，ν > 0 |
| `planckSpectrumInto(ν[], T, out)` | 频率网格上的批量 B_ν |
| `brightnessTemperatureK(I, ν)` | B_ν 的精确反函数 |
| `redshiftFactor(k_μ, u^μ, u_obs)` | g = (k·u_obs)/(k·u_emit)，k 为协变分量（类时度规 −+++，k_t = −E），观测者默认静止于无穷远 |
| `comovingPathLengthM(Δλ, g)` | ℓ = Δλ/g |
| `transferStepInvariant(𝓘_in, j/ν³, α, ℓ)` | 单段不变量形式解 |
| `integrateTransfer(options)` | 多光线、多频率类型数组批量求解 |
| `thermalMedium`、`freeFreeMedium`、`powerLawMedium`、`functionMedium` | 发射与吸收律，见下 |
| `freeFreeAbsorption(ν, T, n_e, n_i, Z, ḡ)` | 热轫致吸收 |
| `createNovikovThorneDisk({massKg, spin, sense, accretionRateKgS})` | `fluxWm2`、`fluxInto`（批量）、`effectiveTemperatureK`、`luminosityW`、ISCO 与效率 |
| `circularFourVelocity`、`diskRedshift`、`diskEmissionCosine` | 圆轨道发射体的四速度、红移、发射角余弦 |
| `diskSurfaceIntensity`、`diskSurfaceEmitter`、`limbDarkeningFactor` | 盘面强度与适配 `surface` 的发射器 |
| `pageThorneClosedFormFlux(spin, x)` | Page–Thorne 闭式通量，仅作独立校验 |
| `integrateAdaptive`、`gaussKronrod15` | 求积 |

## 发射与吸收律

- **热介质**：`thermalMedium({temperatureK, absorption})`，j = α B_ν(T)（Kirchhoff 定律）。`absorption` 可为常数、逐段数组或 (段号, ν) 函数。
- **自由–自由**：α_ν = 3.692×10⁻² T^{−1/2} Z² n_e n_i ν⁻³ (1 − e^{−hν/kT}) ḡ_ff（SI：m⁻¹，密度 m⁻³）。
  Rybicki & Lightman 式 5.19b 的 CGS 系数印为 3.7×10⁸，由 (4e⁶/3mhc)(2π/3km)^{1/2} 算得 3.692×10⁸。
  单位换算 n → 10⁻⁶ n、cm⁻¹ → 10² m⁻¹ 得到 3.692×10⁻²。ḡ_ff 由调用方给出（常数或 (ν, T) 函数），默认 1，
  教科书给出的取值范围约 1 至 5。适用于完全电离、非简并、kT ≪ m_e c² 的等离子体，没有检查。离子密度默认 n_e/Z。
- **幂律**：`powerLawMedium` 是调用方设定的非热参数化介质（j ∝ ν^{−p}、α ∝ ν^{−q}），不满足 Kirchhoff 定律，只用于测试和创作场景，不对应实测等离子体。
- 同步辐射、康普顿和散射没有提供。需要时用 `functionMedium` 接入自己的系数。

## 吸积盘局域发射

**通量**。稳态、轴对称、几何薄、光学厚、内缘（ISCO）零力矩的 Page–Thorne 流量，每个面在气体静止系中的通量为

F(r) = Ṁc²/(4πRg²) · ℱ(x)，ℱ = f̃/x，x = r/Rg，
f̃(x) = −Ω̃′ (Ẽ − Ω̃L̃)⁻² ∫_{x_isco}^{x} (Ẽ − Ω̃L̃) L̃′ dx′。

Ẽ、L̃、Ω̃ 是赤道圆测地线的比能量、比角动量和角速度（单位 c²、Rg c、c/Rg，公式与 [kerr.md](kerr.md) 相同），L̃′ 与 Ω̃′ 用解析导数。
积分用自适应 Gauss–Kronrod 直接求，不建表。`fluxInto` 对任意顺序的半径排序后分段累积，不改动输入。
ISCO 及以内通量为 0（不模拟下落区）。顺行 χ = 1 被拒绝（ISCO 在视界极限处），其余 0 ≤ χ < 1 和逆行 χ ≤ 1 可用。
`luminosityW(外缘)` 给出无穷远处两面总光度，外缘缺省为无穷。有效温度 T_eff = (F/σ)^{1/4}。

**盘面强度**。`diskSurfaceIntensity(T_eff, ν, μ_e, {colorCorrection, limbDarkening})` = a(μ) f⁻⁴ B_ν(f T_eff)。
f 为谱硬化因子（默认 1），任意 f 都保持 σT_eff⁴ 的通量。`limbDarkening` 为 `'isotropic'`（默认，a = 1）或
`'electron-scattering'`（a = (1 + 2.06μ)/(1 + 2·2.06/3)，归一为 ∫a·2μ dμ = 1）。两者都是调用方选用的近似，不是由盘大气求出的结果。

**红移**。`circularFourVelocity` 直接用 Kerr 度规（赤道，BL 坐标）算 u^t = (−g_tt − 2g_tφΩ − g_φφΩ²)^{−1/2}。
`diskRedshift(spin, x, sense, b)` = 1/[u^t(1 − Ωb)]，b = L_z/E 是光子对 +自旋轴的有符号比角动量，单位 Rg。
对 Bardeen 屏幕坐标 α、倾角 i，b = −α sin i。b 与 Ω 同号时发射体朝观测者运动，g 变大。
`diskEmissionCosine(k_θ, k_t, x, g)` = |k_θ| g/(x|k_t|)，是发射点光子与盘法线在发射体静止系中的夹角余弦。

## 来源与核验状态

| 内容 | 来源 | 核验情况 |
| --- | --- | --- |
| 不变量 I_ν/ν³ 与协变转移 | Younsi, Wu & Fuerst 2012, A&A 545, A13，[arXiv:1207.4234](https://arxiv.org/abs/1207.4234)；Mihalas & Mihalas 1984 | 联网确认论文及其使用 I_ν/ν³ 与不变系数 χ = να_ν、η = j_ν/ν²。没有读到论文中的公式原文，二手文献的仿射参数形式把 j_ν/ν³ 与 −p·u 因子并写，与上面静止系 ℓ 形式等价。本模块的形式由 d(I/ν³)=(j−αI)/ν³ 推出，并由均匀板精确解、g³ 薄板极限、g⁴ 辐射通量测试检验 |
| Planck 函数、Stefan–Boltzmann、Wien | 标准结果；h、k 取 2019 SI 精确值 | σ = 2π⁵k⁴/(15h³c²) 与 `physics/contract` 的 CODATA 2018 值相对差小于 1e-9；Wien 峰根代入 x = 3(1 − e^{−x}) 通过；πB_ν 积分得 σT⁴ |
| 自由–自由吸收 | Rybicki & Lightman 1979, §5.2，式 5.19b | 联网在二手讲义中确认系数 3.7×10⁸、T^{−1/2}、(1 − e^{−hν/kT}) 和 ḡ_ff 的形式。没有读到教科书页码。用 CGS 常数重算得 3.692×10⁸，与 3.7×10⁸ 一致；Rayleigh–Jeans 标度、n_e n_i 与 Z² 依赖由测试检验 |
| Novikov–Thorne 通量 | Novikov & Thorne 1973；Page & Thorne 1974, ApJ 191, 499；Thorne 1974, ApJ 191, 507 | 联网确认论文存在及其模型范围，没有取到 Page–Thorne 论文正文。通量表达式与 √r 闭式由已知形式写出，独立验证见下 |
| 圆轨道红移 | Cunningham 1975, ApJ 202, 788；Luminet 1979；Bardeen 1972 | 没有取到原文。g = 1/[u^t(1 − Ωb)] 由 g = E/(−k·u) 推出，u^t 由度规算出，与 kerr.ts 的 E、Ω 逐点一致，Schwarzschild b = 0 时等于 √(1−3/x) = √(1−2/x)·√(1−v²) |
| 电子散射临边昏暗 I ∝ 1 + 2.06μ | Chandrasekhar 1960 的近似；Laor 1991 采用 | 只在二手文献（Fukue & Akizuki 2017 引 Laor 1991）中确认系数，没有核对 Laor & Netzer 1989 与 Chandrasekhar 原文。作为可替换的假设使用 |
| Gauss–Kronrod 节点 | QUADPACK qk15，Piessens 等 1983 | 测试：对 −1 到 2 的单项式 x^k（k ≤ 22）精确到 2e-14 |

Page–Thorne 通量的独立核验（`tests/unit/relativity-transfer.test.ts`）：

1. 能量平衡：∫Ẽ f̃ dx = 1 − Ẽ_isco。数值积分在 χ = 0、0.5、0.9、0.998（顺行）、0.9 与 1（逆行）下，光度与 Ṁc²(1 − Ẽ_isco) 的相对差测试上限为 1e-8，手工运行约 1e-14；效率与 kerr.ts 的 ISCO 结合能一致到 1e-14，并与文献四位数值（0.0572、0.0821、0.1558、0.3210、0.0390、0.0377）一致到 1e-4。
2. Schwarzschild：与 Luminet 形式的闭式 1/[(x−3)x^{5/2}]·[√x − √6 + (√3/2)ln(…)] 相符，相对差小于 1e-9。
3. Kerr：与 Page–Thorne 的 √r 形式（对 x = √r 的三个根 x₁、x₂、x₃ 求和的对数项）在 χ = 0.1 至 0.998、ISCO 外 0.1% 至 100 倍处相符，相对差小于 2e-7。该闭式由记忆写出，分母 x⁴(x³ − 3x + 2a) 由牛顿极限 r^{−3} 校正，它与上面的积分给出一致结果，说明两者互相佐证，但不等于对照了论文原文。
4. 牛顿极限：x = 10⁸ 处与 3GMṀ/(8πr³)(1 − √(r_isco/r)) 的相对差小于 10⁻³，剩余项按 x^{−1/2} 减小。

## 数值与限制

- 光线分段误差：分段常数，段取中点时为二阶。测试用线性源函数的解析解检验收敛比大于 3.8（细分一倍）。
- 光学深度极大的段用 j/α 的形式，不会因 e^{−τ} 下溢出现 0/0。透射率截断只影响观测者看不到的深层。
- 模型层次：Planck、转移方程与 Page–Thorne 通量属科学公式。自由–自由的 ḡ_ff、谱硬化因子、临边昏暗、幂律介质是调用方设定的假设，输出不能当作某个具体源的预测。
- 盘范围：不含下落区发射、盘风、返回辐射、自照射、光子捕获修正和盘厚。薄盘的适用要求吸积率低于 Eddington 极限并且盘保持薄，模块不判断。
- 每次积分遇到非法输入（负长度、g ≤ 0、负系数等）抛 `RangeError`，不会静默返回 NaN。

## 复现

```powershell
rtk bun test tests/unit/relativity-transfer.test.ts
```
