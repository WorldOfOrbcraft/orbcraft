# 相变焓与热输运

源码：`src/physics/impact/phase.ts`。测试：`tests/unit/impact-phase.test.ts`（23 项）。

与 `cooling.ts` 分开：那边是单一熔点、单个碎块的辐射冷却曲线；这里是固、液、汽三相材料，熔化与沸腾各有一个潜热平台，
再加上节点图上的传导、辐射边界和稳定时间步。两者互不引用。全部使用 SI：时间秒、长度米、温度开尔文、压强帕、质量 kg、
比能 J/kg、能量 J、功率 W。不依赖渲染器、游戏单位或应用数据库。输入从不被修改，`stepPhaseGraph` 返回新的节点对象。
使用 `@dajiaohuang/orbcraft/physics/impact-continuum` 的 `phase` 命名空间。与流体的耦合见 [热传导与辐射](hydro.md)。

比焓 h 以“熔点处的固体”为零点，所以更冷的固体为负。节点图的守恒变量就是 h（不是温度）。

## 十项可复用能力

1. **三相材料 `phaseMaterial(spec)`、`checkPhaseMaterial(spec)`、`WATER_PHASE`**。
   材料有固、液、汽三个比热，熔点与熔化潜热，一个参考压强下的沸点与汽化潜热，蒸汽的比气体常数 R/M，以及可选的临界温度。
   `phaseMaterial` 返回冻结副本，不合法时抛 `RangeError` 并列出全部问题；`checkPhaseMaterial` 只返回问题列表，不抛异常。
   `WATER_PHASE` 取舍入后的手册值：冰 2090、水 4186、蒸汽 2010 J/(kg K)，熔化 333550 J/kg，汽化 2.256×10⁶ J/kg，R/M = 461.5，临界点 647.096 K。
   证据：“a phase material is validated, frozen…”。
   假设：熔点不随压强变化；三个比热和两个潜热为常数。
   限制：水是唯一内置材料；没有为岩石、铁给出数值，因为没有在这里核对过来源。不是状态方程。

2. **压强相关的沸点 `boilingPoint`、`vaporPressure`、`pressureRange`**。
   沸点由常潜热的 Clausius–Clapeyron 积分式 1/Tb = 1/T₀ − (R/M)/L · ln(P/P₀) 给出，参考点上精确。`vaporPressure` 是其逆。
   `pressureRange` 给出本模型中存在液相的压强区间：下限是熔点处的饱和压强（再低只有升华，未建模），上限是临界温度处的饱和压强。
   证据：“boiling point follows pressure…”对照蒸汽表：2 atm 时 394.0 K（表值 393.4 K），50 kPa 时 354.1 K（354.5 K），10.13 kPa 时 317.4 K（319 K）。
   “vapour pressure inverts the boiling point…”往返、区间两端与越界抛错。
   假设：潜热不随温度变化，蒸汽为理想气体，液体体积可忽略。
   限制：误差随偏离参考点增大。水的下限为约 840 Pa（三相点实为 611.7 Pa），临界处的饱和压强偏高约 18%。
   压强不合法时 `boilingPoint` 返回 NaN，高压无有限根时返回 Infinity；需要阈值的函数在区间外抛 `RangeError`。

3. **可逆的双平台比焓 `enthalpyAt`、`stateFromEnthalpy`、`phaseThresholds`**。
   h(T) 依次为：固体显热、熔化平台（宽度等于熔化潜热）、液体显热、沸腾平台（宽度等于汽化潜热，位置随压强）、蒸汽显热。
   平台上温度不变，位置由 `latentFraction` 或反向得到的质量分数表示。`stateFromEnthalpy` 返回相名
   （`solid / melting / liquid / boiling / vapor`）、温度、固液汽质量分数。边界约定：h ≤ 0 为固体，h = 熔化潜热算液体，h = 平台终点算蒸汽，所以每个 h 只有一个标签。
   证据：“enthalpy has two latent plateaus…”；“enthalpy to state and back is the identity…”在四个压强上各扫 401 个 h，检查温度单调、分数和为 1、往返误差小于 1e-6 相对；“state labels…”。
   假设：每个节点在一步内的压强固定。
   限制：低于 0 K 的固体被截到 0 K，此处不可逆。不含升华、过冷、过热等亚稳态，也不含超临界。

4. **跨平台的热量预算 `heatBetween`、`applyHeat`**。
   两点之间需要的比热量，含两个潜热，冷却为负，反对称，严格等于两点 `enthalpyAt` 之差。`applyHeat` 加热量后返回新状态，可以落在平台中部。
   证据：“heat from cold ice to hot steam…”–20 °C 冰到 200 °C 蒸汽 = 41800 + 333550 + 418600 + 2.256×10⁶ + 201000 J/kg 与五段之和吻合到 1e-6；“applyHeat lands on a plateau…”加热再等量冷却回到同一状态。
   限制：端点温度恰为相变温度时，必须给 `latentFraction` 才能区分平台上的位置，默认取平台下端。

5. **传导连接 `slabConductance`、`seriesConductance`**。
   平板热导 k·A/L，以及串联热导 1/Σ(1/g)。任一输入非正或非有限返回 NaN（串联中允许 0，结果为 0）。
   证据：“conductance helpers”。
   限制：只给热导数值，不含接触热阻模型，也不按相选择热导率；调用者自己决定固体与液体用哪个 k。

6. **辐射边界预算 `radiativeBoundaryPower`、`radiativeEquilibriumK`**。
   灰体面的净功率 = 吸收通量·A + εσA(T_env⁴ − T⁴)，正值为加热。平衡温度 (T_env⁴ + 吸收通量/(εσ))^¼，无发射（ε = 0）时返回 NaN。
   证据：“radiative boundary power vanishes at equilibrium…”在平衡点为 0，高温项等于 Stefan–Boltzmann 定律，ε = 0 时只剩吸收通量。
   假设：吸收率等于发射率，环境为黑体，面温度等于节点温度。
   限制：没有视角因子、多面互相遮挡、波长相关发射率，也没有表面与内部的温差（见第 8 项）。

7. **稳定时间步 `stablePhaseTimestep(graph, safety = 0.5)`**。
   `safety · min_i C_i / (Σ 连接热导 + 4εσA·T³)`，其中 C_i = 质量 × 三个比热中的最小值。潜热平台只会增加容量，所以这是保守下界。
   在此时间步内，节点温度不会越出邻居与辐射平衡温度所夹的范围（离散最大值原理）。没有任何耦合时返回 Infinity。
   证据：“stable timestep is the smallest capacity over conductance…”单连接、多连接叠加、辐射项、`safety` 越界抛错。
   限制：显式格式。最小比热取三相中的最小值，对只处在液相的问题偏保守约两倍（水为 4186 对 2010）。辐射项在当前温度处线性化。

8. **守恒的节点图步进 `stepPhaseGraph(graph, dtS, options)`**。
   按需要拆成不超过稳定步长的子步。每个连接把同一份热量从一个节点移到另一个节点，所以传导精确守恒 Σ m·h；
   唯一的其他能量通道是辐射边界。辐射传递被限制在平衡温度：加热只到平台下端，冷却只到平台上端，不会越过。
   返回新节点、子步数、实际推进时间、是否被 `maxSubsteps` 截断，以及能量账本：
   `conductedJ`（连接间搬运的总热量，诊断量）、`absorbedJ`、`emittedJ`、`enthalpyChangeJ`、`closureErrorJ`。
   图不合法（索引越界、自连、负热导、质量非正、压强越界）时抛 `RangeError`；`checkPhaseGraph` 只返回问题列表。
   证据：“conduction between two nodes conserves enthalpy…”两节点终态温度为质量加权平均，Σ m·h 误差小于 1e-9 相对，输入不被修改；
   “a network conserves total enthalpy through melting and boiling…”六节点、含平台和 900 K 的热点，40 次步进守恒到 1e-10 相对，并保持最大值原理；
   “a melting node stays on the plateau…”熔化期间温度恒为 273.15 K，第一段熔化份额等于热流乘时间除以潜热；
   “a boiling node absorbs the vaporisation heat…”在 101325 Pa 与 20 kPa 下，沸腾平台温度分别等于各自的沸点；
   “a radiating node closes its energy ledger…”账本闭合；“a cold radiating node warms to its equilibrium…”1e9 s 的一步也停在平衡点；
   “…freezes no further than the top of the plateau…”平衡点在熔点时停在平台上端；“zero time, truncation and long idle steps”。
   假设：节点内温度均匀；传导热导为常数；压强在一次调用内不变。
   限制：显式格式，刚性问题（高热导加极小节点）会拆成很多子步；默认上限 1,000,000 子步，到上限时 `truncated` 为 true，需由调用者继续。
   不模拟对流、气泡、体积变化、质量迁移或相之间的分离，所以液体不会流走，蒸汽不会逸出。

9. **潜热与显热清单 `thermalInventory(nodes)`**。
   汇总总质量、Σ m·h、已不是固体的那部分质量所存的熔化潜热、蒸汽所存的汽化潜热、两者之外的显热，以及固、液、汽各自的质量。
   证据：“the inventory splits enthalpy into sensible and latent parts…”各项相加回到总焓，质量分相之和等于总质量，空列表为 0。
   限制：显热是相对 h = 0 零点定义的，只有差值有物理意义，不要把它当作绝对热含量。

10. **熔化前沿的解析对照 `stefanNumber`、`quasiStaticMeltDepth`**。
    Stefan 数 c·ΔT/L，以及准静态熔深 s = √(2k(T_壁 − T_熔)t/(ρL))（k 为液体热导率）。壁不热于熔点时为 0，输入不合法为 NaN。这是对照和自检用的参考式，不是求解器。
    证据：“the enthalpy chain reproduces the quasi-static melt front…”一维 40 格（格长 2 mm）、等温壁 278.15 K（Stefan 数 0.063）在 1×10⁴、2.5×10⁴、5×10⁴ s 的模拟熔深与参考式之比为 0.988、0.989、0.990，测试容许 0.93 到 1.02。
    限制：只在 Stefan 数远小于 1 时成立，比值略低于 1 来自液体显热被忽略；没有检验大 Stefan 数、多维、对流或汽化前沿。比值是对本模型离散的一致性检验，不是对真实水冰熔化的实验验证。

## 适用范围

- 能量守恒、Stefan–Boltzmann 定律和平台处温度不变是物理；材料常数是舍入后的手册值；常潜热的沸腾曲线是近似。
- 示意性的撞击热学模型：没有岩石或铁的相图、熔体与蒸汽的化学变化、压强随蒸汽生成而上升的反馈，也没有与 `cooling.ts` 的碎块曲线联动。
  需要时，调用者从 `phaseNode` 建节点，自己决定是否把 `heatedRock` 的结果作为初值。
- 未测大规模节点数的性能。

## 验证

```
rtk bun test --timeout 120000 tests/unit/impact-phase
```
