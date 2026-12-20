# HydroState 自适应分辨率

位置：`src/physics/impact/refinement.ts`。测试：`tests/unit/impact-refinement.test.ts`（28 项通过）。
模块只依赖 `eos.ts`、`sph3.ts` 和 `hydro.ts` 的类型，不依赖 DOM、渲染、数据库和游戏状态；所有输入只读，输出是新对象。
由父入口 `@dajiaohuang/orbcraft/physics/impact-continuum` 以命名空间 `refinement` 导出（`export * as refinement from './refinement'`，由父入口持有者添加）。

## 约定

- 单位全为 SI：长度 m，质量 kg，速度 m/s，比能 J/kg，能量 J，角动量 kg·m²/s。角动量相对坐标原点。
- 粒子只携带质量、位置、速度和比内能，所以改变分辨率就是对这四个量重采样；守恒性由“哪些量被原样带走”决定，不靠事后修正。
- 光滑长度 `hM` 固定。拆分后的子粒子按母粒子的 SPH 体积 `m/ρ` 均分，间距 `(m/(kρ))^(1/3)`，使 `h` 仍与粒子间距相称。
- 这是重采样与误差估计，不推进时间、不求通量、不标定任何材料。阈值和预算是调用方的设定，**不是科学数据**。
- 与 `hydro.ts` 的边界：结果必须能直接交给 `stepHydro`（无重合点、每个粒子在自己的 EOS 定义域内），否则 `RangeError`。

## 十项能力

每项依次列出 API、证据（对应测试）和限制。

1. **守恒拆分** — `splitParticle`、`refineHydro(state,{split})`、`splitStencil`、`SPLIT_PATTERN_SIZES`、类型 `SplitOptions`、`RefineResult`。
   子粒子等分质量，位置取零和对称模板（`pair` 2、`tetra` 4、`cube` 8，最近邻间距 1），速度与比内能原样继承。
   - 证据：三种模板下质量、质心、动量、角动量、动能加热能的相对残差均 < 1e-13（5³ 抖动格点、非均匀质量、随机速度）；
     模板零和、单位间距、四面体与立方体二阶矩各向同性；`axis`、`frame` 生效，零向量、非正交框架被拒；
     默认间距等于 `(m/(8ρ))^(1/3)`；输入对象深比较不变；`origin` 记录每个子粒子的母粒子。
   - 限制：`pair` 只沿一个轴展开，二阶矩各向异性；默认轴固定为 x，会留下方向印记，需要时由调用方给 `axis`；
     一次只拆一级，深层细化靠再调用；引力势能随位置改变，不被吸收（见第 8 项）。

2. **守恒合并** — `mergeParticles`、`refineHydro(state,{merge})`。同材料多粒子并为一个：质量求和、位置取质心、速度取动量平均，
   `u' = (Σ m u + ½ Σ m|v−V|²)/M`，相对运动动能不可逆地转为热能；组内自旋 `Σ m (x−X)×(v−V)` 丢失并在 `spinLostKgM2s` 报告。
   - 证据：质量、质心、动量、动能加热能守恒（< 1e-13）；`thermalizedJ` 与独立计算的相对动能一致（1e-12），自旋损失与角动量残差反号相等；
     未声明自旋时账本报不平，声明后平；混材料、重叠、单粒子、越界下标被拒；先拆四面体再合并回母粒子，质量、位置、速度、比能复原（1e-13）。
   - 限制：合并本质是耗散，不可逆，也不可由拆分恢复；不同材料不会混合（没有混合 EOS）；合并后的粒子超出 EOS 定义域（如 Mie-Grüneisen 的 χ < 1/s）时直接抛错而不是钳制。

3. **场重构** — `reconstructScalar`、`reconstructHydro`、`fieldContinuity`。权重 `w_j = (m_j/ρ_j) W`；阶 0 为 Shepard 平均（有界、凸组合），
   阶 1 为移动最小二乘线性拟合（同时给出梯度，线性场精确）。`reconstructHydro` 返回密度、速度（含速度梯度）、比能和压强；
   `fieldContinuity` 把细化后的状态重构到细化前每个粒子的位置，与原值比较。
   - 证据：抖动格点上线性场及其梯度在 1e-9 / 1e-8 内精确；阶 0 的值落在粒子极值之间，常数场精确；
     无邻居返回 `fallback`（默认 NaN，不是 0）；共面模板退回阶 0；速度线性场的速度梯度被还原；
     拆分一个内部粒子后密度偏差 < 5%、速度偏差 < 1%、比能偏差 < 1e-9；篡改比能被检出。
   - 限制：阶 1 可能越界；不足 4 个非共面邻居时静默退回阶 0（`order` 字段标明）；原始求和密度在自由表面偏低（核缺失）；
     压强场在表面附近弯曲，线性拟合不精确（测试中允许 5%）；连续性只衡量场，不是守恒检验。

4. **细化指示器** — `refinementIndicators`、`INDICATOR_KEYS`。逐粒子给出六个无量纲指示（每个 `h` 内的变化）：
   `density` = h|∇ρ|/ρ，`pressure` = h|∇p|/(ρc²)，`energy` = h|∇u|/max(u, 1e-3·均值)，`compression` = h·max(0,−∇·v)/c，
   `shear` = h|∇×v|/c，`smoothness` = Löhner 估计 `|Σw(f_j−f_i)|/(Σw|f_j−f_i| + εΣw(|f_i|+|f_j|))`（作用于 ρ、u 和三个速度分量，值域 [0,1]）。
   `score` 为各项与阈值之比的最大值，`dominant` 给出主导项，`surface` 标记自由表面。
   - 证据：9³ 格点内部 `score` < 1e-9；热点中心的 smoothness > 0.9 且 score ≥ 1，邻居的 energy 超阈值，远处为 0；
     汇聚流只触发 compression（shear < 1e-9），膨胀流 compression 为 0，刚体转动只触发 shear；线性速度场 smoothness < 1e-9，折点 > 0.3；
     角点判为表面、中心不是，表面处 density 与 pressure 默认被屏蔽，`refineSurface` 时恢复。
   - 限制：`shear` 是旋度，刚体转动也会触发；SPH 差分梯度在表面和无序粒子处有 O(1) 相对误差，所以才有表面屏蔽，屏蔽阈值 `surfaceThreshold` 是设定值；
     格点内部残余曲率（边界附近密度亏缺）会给出 < 0.02 的 score；指示器不估计真实离散误差，也不知道物理上哪里重要。

5. **预算计划** — `planRefinement`、`RefinementPlan`。顺序：calm 粒子（score ≤ `coarsenBelow`）合并；若已超 `maxParticles`，从最平静的组开始强制合并；
   score ≥ 1 的粒子按分数降序拆分，受 `maxParticles` 与 `minMassKg` 约束；最后做质量分级（第 6 项）。
   计划含 `split`、`merge`、`countAfter`、`skipped`（原因 `budget` 或 `minMass`）、`dissolved`、`gradingUnresolved`、`overBudget`，且确定性。
   - 证据：热点被拆、计数相加与 `refineHydro` 结果一致；`maxParticles = 29` 时拒绝拆并标 `budget`，30 时放行；`minMassKg` 在 0.3 时拒绝、0.25 时放行；
     只能放一个时分数最高者优先；calm 粒子合并成不相交、大小 2–4 的组，中间分数不合并（滞后），`coarsen:false` 关闭；
     超预算状态被强制降到 ≤ 20，不可能时 `overBudget` 为真。
   - 限制：贪心而非最优；每个粒子每轮最多拆一次；强制合并可能合并分数很高的粒子；预算只限粒子数，不估计计算时间或内存。

6. **质量分级** — `massGradingViolations`，以及 `planRefinement` 内的分级闭包（`maxMassRatio`，默认 4）。核邻居间质量比超限的粒子对被修复：
   拆分较重一侧，或取消造成偏重的合并组（`dissolved`），直到预算不允许为止，其余列入 `gradingUnresolved`。
   - 证据：比值 2 时中心热点把整个 27 粒子邻域一并拆开且无遗留；预算 40 时有遗留且比值均 > 2；calm 合并组紧邻被拆粒子时被取消，合并为空；
     违例检测在质量覆盖数组下按比值 10 报告；比值 ≥ 1 和长度检查抛 `RangeError`。
   - 限制：只比较核邻居对，不看更远的二阶邻居；闭包可能一路传播到整个区域；取消合并会增加粒子数，预算不够时只报告不修复；比值上限 4 是示意设定。

7. **合并候选搜索** — `findMergeGroups`。按分数升序、下标次之遍历种子，用 `sphPairs3` 的邻接取最近的同材料未用邻居增长，逐个检验：
   质量 ≤ `maxMassKg`、组内到质心距离 ≤ `mergeSpreadH·h`、成员距种子 ≤ `mergeDistanceH·h`、被热化动能 ≤ `maxThermalizedFraction`×组热能、大小 ≤ `maxMergeGroup`。
   - 证据：组不相交、大小受限、同材料、紧凑（≤ 1.2 m）；两次调用逐位相同；`maxMergeGroup:2`、`maxMassKg` 逐一生效；
     `removeAtLeast:1` 只给一组；分数 0.5 时无组，`maxScore:1` 放行；速度对撞的棋盘分布在严格热化上限下无组，放宽后有组。
   - 限制：只从种子的邻居增长，不做链式或最优匹配；热化限制是动能对热能的比，不检验物理上应不应合并（激波前沿的两个粒子热能低时被拒，是保守的）；
     不同材料之间不并。

8. **守恒账本** — `conservationTotals`、`conservationLedger`、类型 `ConservationLedger`、`LedgerTolerance`。
   汇总质量、质心、动量、角动量、动能、热能、引力势能（与 `inspectHydro` 同一软化公式，`O(N²)`）；
   两个状态的残差按各自尺度取相对值，并给出 `ok` 和 `reasons`。可声明预期的角动量变化（合并自旋损失），只有未解释部分计入容差。
   - 证据：总量与 `inspectHydro` 逐项一致（质量、动能、热能、势能、动量、角动量）；相同状态 `ok`；质量放大 1% 被点名为 mass；
     放宽容差后通过；速度扰动同时触发动量与能量；声明的角动量变化被扣除；空状态抛错。
   - 限制：`energyResidualJ` 是动能加热能，**不含势能**；引力下的拆分与合并会改变势能，该变化放在 `potentialDeltaJ` 和 `totalEnergyResidualJ`，不被吸收或隐藏；
     相对容差默认 1e-12，不适合多步积分后的比较；角动量相对原点。

9. **自适应驱动** — `adaptHydro`、`refineHydro`、`AdaptResult`。每轮：指示器 → 计划 → 执行，最多 `passes` 轮，计划为空即 `settled`。
   结果含逐轮 `plan`、`ledger`、`origin`，以及相对整次运行输入的 `origin`（每个新粒子由哪些原始粒子而来）和总账本。
   `splitParticle` 的 `reconstruct:true` 让子粒子带局部线性速度场的涨落：去掉均值与刚体转动（动量与角动量仍精确），
   其动能从母粒子热能扣除，上限 `maxKineticFraction`（默认 0.5）。
   - 证据：线性应变场下子粒子速度偏差等于 `G·dx`（1e-9），热能减少量等于 `kineticFromThermalJ`，动量、角动量、能量守恒；
     刚体转动下三种模板均不增加动能和自旋（< 1e-9，< 1e-12）；热能很小时动能被限在 `0.5·m·u`；热点运行后质量守恒、账本 `ok`、
     `origin` 覆盖全部 125 个输入、结果可被 `stepHydro` 推进且总能量一致（1e-9）；静止状态 `settled`、结果不与输入共享引用；
     calm 状态在宽阈值下被合并；`passes < 1` 抛错。
   - 限制：每轮重新求指示器，成本 `O(N)` 加邻居搜索（引力开启时账本仍是 `O(N²)`）；多轮不保证收敛，也不保证粒子数单调；
     重构的涨落来自母粒子邻域的线性拟合，不是子粒子内部的真实结构；`reconstruct` 在不足 4 个非共面邻居时静默不加涨落。

10. **选项、校验与审计** — `defaultRefinementOptions(state?)`、`refinementOptionsIssues`、`assertRefinementOptions`、`normalizeRefinementOptions`、
    `refinementStateIssues`、类型 `RefinementOptions`。默认值随状态缩放：`minMassKg` 为最轻粒子的 1/8、`maxMassKg` 为最重的 8 倍、`maxParticles` 为 4 倍；
    规范化把存档里的坏值退回默认或钳制到范围内，结果必过校验；状态审计不抛错，列出重合点、孤立粒子、EOS 域外和超限质量比。
    - 证据：默认值无问题，状态缩放为 108、0.125、8；每个坏字段被点名（`thresholds.shear`、`coarsenBelow`、`maxParticles`、`maxMergeGroup`、`minMassKg`、`maxMassRatio`、`pattern`、`coarsen`、`surfaceThreshold`）；
     JSON 往返后的默认值逐项相等（`Infinity` 经 `null` 回到默认）；未知键被丢弃；审计分别发现重合、孤立、质量比超限、负能量和 EOS 域外；输入对象不被改写。
    - 限制：校验只检查范围与类型，不检查物理合理性；默认阈值（0.2、0.3、0.35 等）是量级合理的设定，**未对任何问题标定**；审计的孤立判据是“2h 内无邻居”，对稀疏云是正常状态。

## 假设

- 粒子质量、`h`、材料在细化前是自洽的（`stepHydro` 能推进）。细化不修复坏状态，只拒绝使之更坏的操作。
- 子粒子沿固定模板展开，不看局部各向异性；需要时由调用方通过 `axis`、`frame` 指定。
- 速度重构是局部线性的；激波和接触间断内部的亚粒子结构不被表示。

## 未覆盖与限制

- 没有时间推进耦合：细化后第一步的时间步、人工黏性和密度重新求和的瞬态没有评估，只验证了 `stepHydro` 能跑一步并保持总能量。
- 没有与解析解（如激波管、Sedov）在细化前后比较收敛；指示器是否把分辨率放在物理上有价值的位置未验证。
- 没有强化学习式或代价模型式的预算，没有并行、没有 GPU 路径，规模测试只到几百个粒子。
- 引力势能随细化改变，没有补偿；强引力束缚体上反复细化会累积势能误差。
- 与相变、孔隙度、塑性的状态变量（`phase`、`porosity`、`plasticity` 的逐点历史）没有对接：`HydroParticle` 不携带它们，调用方需要自己按 `origin` 继承或平均。
