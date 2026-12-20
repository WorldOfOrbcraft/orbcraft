# 三维固体塑性本构

位置：`src/physics/impact/plasticity.ts`。测试：`tests/unit/impact-plasticity.test.ts`（15 项通过，命令 `rtk bun test tests/unit/impact-plasticity.test.ts`）。
模块不依赖 DOM、渲染器、数据库或地球数据；输入不被修改，所有函数返回新数据。

本文件只有一个材料点：给定速度梯度 `L`，推进应力、塑性应变、温度和能量账。它**不是**有限元程序、状态方程或已标定的材料库。

## 约定与适用界限

- 单位全部为 SI：应力、压力、模量 Pa，能量密度 J/m³，温度 K，密度 kg/m³，时间 s。
- 柯西应力以拉为正；压力 `p = -tr(σ)/3` 以压为正。张量为按行存储的 9 个数，`L[3i+j] = ∂v_i/∂x_j`。
- 这是**小增量**模型：本构为亚弹性（客观率），每步 `|D|·dt` 超过 0.05 时 `largeIncrement` 置位，应改用 `integratePlasticPath` 细分。
- 弹性模量为常数：`K` 与 `G` 不随温度、压力或损伤变化。热软化只作用于强度。
- 塑性流动纯偏量（剪胀角为零）：压力在返回映射中不变，不产生塑性体积应变。
- 这是**示意性数值计算**，参数由调用方给出，库里没有任何材料数据。把结果当作科学结论之前，必须由实验或数据标定。

## 十项新增能力

1. **材料参数、SI 校验与波速** — `plasticMaterial(spec)`、`validatePlasticMaterial(spec)`、`elasticConstants(E, ν)`、`waveSpeeds(material)`、`stableTimeStep(material, length, courant?)`。
   - 证据：测试 1。`E,ν → K,G` 回代误差 1e-12；`c_p = √((K+4G/3)/ρ)` 逐位一致且 `c_p > c_bulk > c_s`；非法密度、负内聚力、`T_melt ≤ T_ref`、`exponent` 越界、`taylorQuinney > 0` 缺热容均给出列出全部问题的 `RangeError`。
   - 假设：参数是静态各向同性、线弹性模量；缺省值只在无热、无摩擦、理想塑性的方向上取中性值，不替用户编造物性（热容无缺省）。
   - 限制：没有材料库、没有温度和压力相关模量、没有各向异性。

2. **偏量弹性演化** — `elasticTrial(material, rotatedStress, L, dt)`。
   在已旋转的应力上加 `K·tr(Δe)·I + 2G·dev(Δe)`，`Δe = sym(L)·dt`。体积部分与偏量部分各自独立由 `K`、`G` 决定。
   - 证据：测试 2。等向压缩得 `p = 3K|ε|` 且偏量为零；纯剪得 `s = ±2Ge` 且压力为零；简单剪切 `L₁₂=g` 得 `τ = G g`；弹性内两个半步等于一个整步。
   - 假设：增量取步中值，`L` 在一步内为常数。
   - 限制：亚弹性，不保证由应变能势导出，大应变闭合路径可能残留应力（见第 3 项的 Jaumann 振荡）。

3. **客观转动** — `incrementalRotation(L, dt, 'exact'|'cayley')`、`rotateSymmetric(R, T)`、`spinAngle(L, dt)`。
   对应力和累积塑性应变做 `R T Rᵀ`；`exact` 为 `exp(dt·W)` 的 Rodrigues 形式，`cayley` 为 Hughes–Winget 中点规则，二者精确正交。状态里的 `rotation` 累积总转动。
   - 证据：测试 3（绕 z 轴转动与 `rotZ` 一致到 1e-14；Cayley 误差随步长减半缩小超过 7 倍；斜轴转动与独立轴角公式一致）；测试 4（绕轴刚体转 3 rad 后应力等于 `R σ₀ Rᵀ`，误差 < 1e-3 Pa，压力、等效应力不变，功与塑性功为零，一个大步与 300 个小步一致）；测试 5（任意旋转坐标系下，含摩擦、Voce 硬化、绝热升温的塑性路径，应力、塑性应变、温度的框架无关误差 < 1e-10）；测试 6（Jaumann 简单剪切 `τ = G sin γ`、`σ_xx = G(1−cos γ)`，200 步误差 2.1e-3，1600 步误差 2.7e-4，一阶收敛）。
   - 假设：一步内自旋为常数；弹性增量在旋转后叠加（Hughes–Winget 顺序）。
   - 限制：本质是 Jaumann 率，简单剪切 `γ ≳ 1` 时剪应力出现周期振荡，这是该客观率的已知性质，不是积分误差。弹性增量与转动耦合的误差为一阶（上面 8 倍步数误差缩小约 8 倍）；需要高精度时请细分。

4. **J2 径向返回** — `radialReturn(material, {trialStress, equivalentPlasticStrain, temperature, density})`。
   对试探应力做最近点返回：偏量沿自身方向缩放，`q_new = q_trial − 3G·Δε`，标量 `Δε` 在包含根的区间 `[0, q_trial/3G]` 上用 Illinois 括号法解出，返回塑性应变增量（无迹）。
   - 证据：测试 7。理想塑性纯剪后 `q = Y`、`ε_p` 与解析值 `2e/√3 − Y/3G` 偏差 < 1e-3、塑性功 `= Y·ε_p`（相对 1e-10）、一个大步与 400 步结果一致；返回偏量与试探偏量夹角余弦偏差 < 1e-12，压力不变，塑性应变增量迹 < 1e-15，屈服面内无变化。
   - 假设：非关联流动，剪胀为零；强度在返回方程里按终态评估（隐式）。
   - 限制：单个 J2 面；没有速率相关、没有各向异性硬化（无背应力）、没有拉伸截断或损伤。

5. **压力相关屈服** — `yieldStrength(material, {pressure, equivalentPlasticStrain, temperature})`；材料字段 `cohesion`、`frictionCoefficient`、`strengthLimit`。
   强度 `= f_T · clamp(Y₀ + H(ε) + μ·p, 0, Y_lim)`（Drucker–Prager 形式的 von Mises 等效强度，上限为 `strengthLimit`，拉伸（`p<0`）降低强度，最低为零）。
   - 证据：测试 9。`p = 0 / 2e8 / 6e8` 的预压后等容剪切，饱和 `q` 等于 `Y₀ + μp` 到 1e-9；`Y_lim` 封顶、拉伸压到零；同一剪切下高围压的摩擦材料塑性应变小于纯 J2 材料；纯等向压缩不产生偏量也不屈服，密度按 `exp(−tr D·dt)` 增长。
   - 假设：`μ`、`Y_lim` 由调用方给定；热软化乘在整个强度上，因此融化时摩擦强度同时消失。
   - 限制：没有拉伸压力截断、孔隙压实、剪胀或脆-塑性转变的盖帽；拉伸时只会失去偏量强度，体积模量照旧承受拉力。

6. **硬化** — `hardeningStress(hardening, ε)`；`Hardening` 为 `perfect`、`linear {modulus}`、`voce {saturation, rate}`、`power {coefficient, exponent∈(0,1]}`。
   与内聚力相加后进入第 5 项的强度，使用等效塑性应变。
   - 证据：测试 8。线性硬化 `ε_p = (3G·ε_tot − Y)/(3G+H)`，1、10、200 步均吻合到 1e-6，`q = Y + Hε_p` 到 1e-8；三种定律对 `ε` 单调；Voce 在大应变趋于饱和值；Voce 和幂律终态落在硬化后的屈服面上（1e-9）；卸载后重加载在硬化强度之前保持弹性，塑性应变不变。
   - 假设：各向同性硬化，硬化只依赖等效塑性应变。
   - 限制：无运动硬化（Bauschinger 效应）、无速率硬化、无损伤软化；幂律 `ε→0` 导数无限，求根器靠括号法处理，不是牛顿。

7. **不可逆塑性功与能量账** — 状态量 `plasticWork`、`equivalentPlasticStrain`、`plasticStrain`、`workDone`；`energyBalance(material, from, to)`、`elasticEnergy(material, stress)`。
   弹性能 `p²/2K + s:s/4G`；耗散增量 `q_new·Δε ≥ 0`；应力功用旋转后的梯形规则 `½(σ_rot+σ_new):D·dt`。
   - 证据：测试 10（正向再反向的完整往返：`plasticWork`、`equivalentPlasticStrain` 逐子步单调不减，终态残余应力 `σ = −2G·ε_p`（净变形为零，误差 < 1e-9），反向后终态在屈服面上，再沿相反方向微小加载不增加塑性功）；测试 13（弹性路径含转动，功与弹性能差值相对 < 1e-9，且塑性功恰为零；理想塑性沿屈服面继续同向加载，闭合到 1e-9；全部效应同开的耦合路径，残差为一阶离散误差，随细分单调减小：2、5、20 子步时残差占功的 32%、9%、1.2%）。
   - 假设：耗散取终态强度乘增量，保证非负；弹性路径下能量精确闭合。
   - 限制：在**屈服的那一步**以及反向、硬化、热软化路径上，隐式耗散与精确梯形功不一致，`energyResidual` 为负，随步长一阶趋于零；粗步长的耦合路径残差可达 30% 级，务必看 `totals.energyResidual`。

8. **热软化与绝热升温** — `thermalSoftening(material, T)`；材料字段 `referenceTemperature`、`meltTemperature`、`thermalExponent`、`heatCapacity`、`taylorQuinney`。
   `f_T = 1 − θ^m`，`θ = clamp((T−T_ref)/(T_m−T_ref))`；塑性功按 `β/(ρ·c_v)` 变为升温，并在同一个标量方程里与强度耦合（强度由升温后的温度评估）。
   - 证据：测试 11（`f_T` 在 900 K 为 0.75，≥ T_m 为 0，随温度单调不增；不同初温的剪切饱和强度比为 0.75 到 1e-8；融化温度下任何流动后偏量应力 < 1e-3 Pa）；测试 12（等容路径上 `ΔT·ρ·c_v = β·W_p` 到 1e-2 J/m³；升温后强度低于等温；温度逐步单调；终态落在软化后的屈服面上到 1e-9；弹性步不升温；`β=1`、低热容、融化点 900 K 的强耦合情形仍收敛且有限）。
   - 假设：热软化为 Johnson–Cook 形式的温度因子，Taylor–Quinney 系数为常数，热量留在材料点内（绝热）。
   - 限制：无热传导、无相变潜热，融化温度不随压力变化（无 Simon 曲线）；没有应变率软化；弹性热效应（热弹性冷却）不建模。

9. **一体化材料步** — `stepPlasticMaterial(material, state, L, dt, {rotation?})` 返回 `{state, diagnostics}`；`initialPlasticState(material, {stress?, temperature?, time?})`。
   顺序：求增量转动 → 旋转应力和塑性应变 → 偏量/体积弹性试探 → 径向返回 → 更新温度、密度、功与累积量。诊断给出 `yielded`、`plasticIncrement`、`dissipation`、`heating`、`yieldStrength`、`trialEquivalentStress`、`equivalentStress`、`pressure`、`iterations`、`strainIncrement`、`rotationAngle`、`workIncrement`、`energyResidual`、`largeIncrement`。
   - 证据：测试 14（输入状态序列化前后一致且返回新对象；屈服时终态等效应力等于强度；`dissipation` 等于功差；`largeIncrement` 判据；`dt=0` 恒等；同输入同输出；非有限 `L`、负 `dt`、长度错误、非有限应力、非正温度都抛 `RangeError`，不会静默变成 NaN）。
   - 假设：`L` 是步中速度梯度，在 `dt` 内为常数。
   - 限制：单材料点，没有空间场；非有限输入拒绝而不是钳制；不同步长的结果不会逐位一致。

10. **子步路径积分** — `integratePlasticPath(material, state, gradient, duration, {maxStrainIncrement?, maxRotation?, maxSubsteps?, history?, rotation?})`。
    `gradient` 可为常量，或以绝对时间为参数的函数（在每个子步中点采样）；子步数 `max(⌈|D|T/ε_max⌉, ⌈|ω|T/θ_max⌉, 1)`，在起、¼、½、¾、末五点取最大值；返回 `{state, substeps, totals, history?}`，`totals` 汇总耗散、功、能量残差、屈服步数、最大迭代数和大增量步数。
    - 证据：测试 15（子步数与解析公式一致；重复运行 JSON 逐位相同；时间函数的加载-卸载路径；`history` 长度等于子步数且最后一项等于终态；子步数随自旋增加；超出 `maxSubsteps` 抛错；大变形路径的中、粗子步结果向细参考收敛）。
    - 假设：增量足够小；时间函数在子步内近似为常数。
    - 限制：子步数由起点估算，路径内部的尖峰（采样点之间）可能漏检，请相应调小 `maxStrainIncrement`；`history:true` 每步复制状态，长路径占内存；默认上限 1e6 子步。

## 与其他模块的关系

- 通过 `@dajiaohuang/orbcraft/physics/impact-continuum` 的 `plasticity` 命名空间使用。孔隙与温度反馈见 [材料点路径](README.md#材料点路径)。
- 未与 `offline.ts`、`stress.ts` 的晶格弹簧连接：没有把这里的应力喂给粒子或体素碎裂，也没有反向修改。连接需要调用方提供体积、应变率与热边界。
- 不处理冲击压缩下的状态方程。大压缩需要先接入 Mie–Grüneisen、Tillotson 或表格型 EOS，再把偏量部分交给本模型。

## 复现

~~~powershell
rtk bun test tests/unit/impact-plasticity.test.ts
~~~
