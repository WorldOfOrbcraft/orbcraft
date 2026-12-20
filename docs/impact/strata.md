# 分层球形行星初值

位置：`src/physics/impact/strata.ts`。测试：`tests/unit/impact-strata.test.ts`（13 项，18 848 次断言，全部通过）。
模块只依赖标准库，不依赖 DOM、渲染器、数据库、地球数据或游戏状态。全部使用 SI 单位：米、千克、秒、焦耳、帕。
输入被复制，不被修改；返回的模型被冻结，只能由 `createStrata` 创建（手工拼出的对象会抛 `TypeError`）。

## 模型

由内向外的同心球壳，外半径严格递增。每壳给内边界密度 `densityKgM3`，可选外边界密度 `outerDensityKgM3`，壳内密度线性变化（缺省为均匀）。
线性密度使质量、引力势、静压、结合能和转动惯量都有逐壳闭式解，不做数值积分。

## 假设与适用界限

- 球对称、各向同性、不自转的理想化。自转只作为刚体附加量（见第 10 项），不改变形状，不计扁率。
- 压强是**静力平衡**压强 `P(r)=P_surface+∫ρg dr`，不含状态方程、相变、孔隙、强度或温度。它是初值，不是物理预测。
- 引力常数默认 `6.6743e-11`，可由 `gravityConstant` 显式覆盖。半径与密度都是调用者给的显式输入，没有内置行星数据。
- 密度在壳边界取外壳的内边界值，`r=R` 取最外壳的外边界值，`r>R` 为 0。质量、引力和势在边界连续。
- 本文的测试用地球量级数值检验量级，它们是**示意取值**，不是科学数据，也未与 PREM 对照。
- 粒子种子是连续体的离散采样，不是网格、SPH 核或物质点方法的完整初始化。

## 十项能力

1. **层壳模型与校验** — `createStrata(shells, { gravityConstant?, surfacePressurePa? })`，返回冻结的 `StrataModel`
   （`shells`、`radiusM`、`massKg`、`meanDensityKgM3`）。校验：1..4096 壳，半径有限、为正且严格递增，密度有限且非负，总质量为正，
   `G` 为正，表面压强非负。允许零密度空腔壳。
   证据：测试 1（11 类非法输入全部抛 `RangeError`、输入未被改写、冻结、各壳质量之和等于总质量、手工模型被拒）。
2. **密度与解析包含质量** — `strataDensityAt(model, r)`、`strataEnclosedMass(model, r)`。每壳用稳定形式
   `4π[ρ₀(a²x+ax²+x³/3)+s(a²x²/2+2ax³/3+x⁴/4)]`，避免薄壳的大数相减。
   证据：均匀球与 `M f³` 相对差 ≤ 1e-13；四壳（含梯度、密度跳变、低密地壳）对独立 5 点 Gauss–Legendre 求积相对差 ≤ 1e-12；
   跨边界连续；逐壳质量差分等于壳质量。
3. **自引力与引力势** — `strataGravityAt`（`G m(r)/r²`）、`strataPotentialAt`（`φ(∞)=0`，逐壳闭式 `∫g dr`）。
   证据：均匀球内 `G M r/R³`、外 `G M/r²`、势 `−GM(3−f²)/2R` 均相对差 ≤ 1e-13；表面约 9.8 m/s²；
   分层模型的势与引力在每个边界连续，`φ(b)−φ(a)` 与 `∫g dr` 的求积一致到 1e-9，势沿半径单调不减。
4. **静力压强积分** — `strataPressureAt`。逐壳闭式（含 `ln r` 项），自表面向内累加，表面压强可设。`r≥R` 返回表面压强，仅作边界值，不是大气。
   证据：均匀球 `(2π/3)Gρ²(R²−r²)` 相对差 ≤ 1e-13，中心压强 `3GM²/8πR⁴`（地球量级约 172 GPa，为示意值，不作标定）；
   表面压强整体平移；四壳对 `∫ρg dr` 的独立求积相对差 ≤ 1e-9；跨边界连续；沿半径非增；中心值落在 3e11–8e11 Pa。
5. **引力结合能** — `strataBindingEnergy(model)` → `{ bindingEnergyJ, shellEnergyJ[], normalized }`。`U=−4πG∫mρr dr`，各壳贡献之和等于总量。
   证据：均匀球 `3GM²/5R` 与 `normalized=3/5` 相对差 ≤ 1e-13；把均匀球切成 4 壳结果不变（1e-12）；
   分层模型与 `½∫ρφ dV` 的独立求积、与位力恒等式 `3∫P dV=−U` 都一致到 1e-9；集中质量的归一化值大于 0.6。
6. **转动惯量** — `strataMomentOfInertia(model)` → `{ momentKgM2, shellKgM2[], normalized }`，`I=(8π/3)∫ρr⁴dr`。
   证据：均匀球 `2/5` 相对差 ≤ 1e-13；半径 1−1e-6 的薄壳得 `2/3`（1e-6）；四壳对求积相对差 ≤ 1e-11 且落在 0.3–0.4；切分不变。
7. **逆质量坐标** — `strataRadiusAtMass(model, m)`：包含质量 ≥ m 的最小半径，逐壳二分（64 步），对密度跳变和零密度壳稳健。
   证据：均匀球与 `R (m/M)^{1/3}` 相对差 ≤ 1e-12，1000 点往返最大相对差 5.4e-16；分层模型往返 ≤ 1e-11 且单调；
   空腔壳返回空腔内侧边界；`m<0`、`m>M`、`NaN` 抛 `RangeError`。
8. **逃逸与圆轨道速度剖面** — `strataEscapeSpeedAt`（`√(−2φ)`）、`strataCircularSpeedAt`（`√(G m/r)`）、
   `strataProfile(model, radii | count)`，一次返回密度、质量、引力、势、压强、逃逸速度和圆速度的 `Float64Array`。
   证据：均匀球表面 `√(2GM/R)≈11.19 km/s`、中心 `√(3GM/R)`、外部 `√(2GM/r)` 均 ≤ 1e-13；剖面各项逐位等于单点函数；
   逃逸速度向外不增且始终大于圆速度。
9. **等质量三维粒子种子** — `seedStrataParticles(model, { count, phase?, omegaRadS?, centerM?, velocityMs? })`
   与 `strataParticleDiagnostics(seed)`。每粒质量 `M/N`；半径取分层 `(i+½)/(N/2)` 的逆质量坐标；方向取等面积球面上的 R₂ 低差异格点；
   每粒配一个对径点，质心严格在中心。无随机数，重复调用逐位一致，`phase` 平移格点，最多 2 097 152 粒，`count` 必须为偶数。
   证据：测试 9，N=4000 时分层模型各壳粒子数与质量份额相差 ≤ 2，累计质量份额误差 < 2/N，质心与动量为 0；
   惯量张量对角比 `I` 在 1% 内、对角平均在 2e-4 内；均匀球 N=2000 的迹偏差 3e-7（实测 `I/I₀` 为 0.99985、1.00047、0.99968）；
   20 万粒生成约 61 ms（本机一次实测，未作基准）。
10. **自转状态** — `strataSpin(model, omega)` → `{ periodS, momentOfInertiaKgM2, angularMomentumKgM2S, rotationalEnergyJ,
    equatorialSpeedMs, centrifugalFraction, breakupRadS, breakupFraction }`，以及 `strataSpinVelocities(positions, omega, center?)`。
    刚体 `L=Iω`、`E=½Iω²`；粒子种子可直接带入 `omegaRadS`，速度为 `ω×(p−c)`。
    证据：均匀球 `L`、`E`、周期、赤道速度和 `ω²R/g` 均 ≤ 1e-13，地球自转得 `1/289` 量级的离心比；零自转得无限周期；
    `ω=3ω_break` 时 `breakupFraction=3`；分层模型 4000 粒种子的 `L` 与 `E` 同解析值相差 < 1%，且速度场与辅助函数逐位一致。

## 均匀球验证汇总

地球量级（`R=6.371e6 m`，`ρ=5514 kg/m³`）：质量、转动惯量与闭式相对差为 0，结合能 1.6e-16，中心压强 1.8e-16，
质量与逆质量往返最大 5.4e-16。切成 2–4 个等密度壳后，质量、结合能和转动惯量仍同闭式一致（≤ 1e-12），说明分壳多项式没有引入偏差。

## 限制与缺口

- 没有状态方程，压强不随温度或相变变化；不能用它预测冲击后的压强，只给初始静力条件。
- 没有自转扁率、潮汐形变或非球对称密度；`breakupFraction` 接近 1 时球对称模型失效，函数不拒绝，只报告。
- 密度线性段是唯一的剖面形式；PREM 式多项式或表格剖面需调用者自行折成多个薄壳。逐壳数百以上时单点查询为 O(log n)，种子生成为 O(N log n)。
- 粒子种子的连续体误差约为每个壳边界一对粒子；强烈的密度跳变需要足够的 N。种子没有光滑核长度，也没有与 `offline.ts` 的黏结网络对接。
- 导数与求积类证据使用 5 点 Gauss–Legendre 作独立参照，不依赖外部数据。薄壳与极端半径比下，全局多项式系数可能有大数相消，测试覆盖到 1e-6 厚度，更极端的情形没有验证。
- 通过 `@dajiaohuang/orbcraft/physics/impact-continuum` 的 `strata` 命名空间使用。`seedHydroStrata` 可将分层模型转为 [三维流体初值](hydro.md)。
