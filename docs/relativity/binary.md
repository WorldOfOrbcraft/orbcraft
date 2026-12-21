# 大质量双星引力波辐射反作用（Peters 轨道平均）

实现位置：`src/physics/relativity/binary.ts`，检验：`tests/unit/relativity-binary.test.ts`。
纯 binary64、SI 单位（m、kg、s、J），不依赖浏览器、天体目录或地球数据。输入对象不被改写。
入口由上层 `physics/relativity` 导出（本文件不改动任何索引）。

## 模型与适用界限

点质量、开普勒椭圆（0 ≤ e < 1）、引力波四极（最低阶）轨道平均损失。**不含**自旋、潮汐、物质吸积、第三体和 1PN 及以上修正。
这是示意与教学级的科学模型：对致密双星近合并阶段只给量级，不能当作波形或并合时刻的预测。

| 量 | 公式 | 出处 |
| --- | --- | --- |
| da/dt | −(64/5) G³ m₁m₂M / (c⁵ a³ (1−e²)^{7/2}) · (1 + 73/24 e² + 37/96 e⁴) | Peters 1964 式 5.6 |
| de/dt | −(304/15) e G³ m₁m₂M / (c⁵ a⁴ (1−e²)^{5/2}) · (1 + 121/304 e²) | Peters 1964 式 5.7 |
| 功率 P | (32/5) G⁴ m₁²m₂² M / (c⁵ a⁵ (1−e²)^{7/2}) · (1 + 73/24 e² + 37/96 e⁴) | Peters & Mathews 1963 |
| dL/dt | −(32/5) G^{7/2} m₁²m₂² √M / (c⁵ a^{7/2} (1−e²)²) · (1 + 7/8 e²) | Peters & Mathews 1963 |
| 轨道不变量 | a(1−e²) e^{−12/19} (1 + 121/304 e²)^{−870/2299} = c₀ | Peters 1964 式 5.9–5.11 |
| 合并时间 | T = (12/19)(c₀⁴/β) ∫₀^{e₀} e^{29/19}(1+121/304 e²)^{1181/2299}(1−e²)^{−3/2} de，β = (64/5)G³m₁m₂M/c⁵ | Peters 1964 式 5.10 |
| 圆轨道参照 | T_c = 5 c⁵ a⁴ / (256 G³ m₁m₂M) = a⁴/(4β) | Peters 1964 式 5.10（e=0） |
| e→1 极限 | T → (768/425) T_c (1−e₀²)^{7/2} | Peters 1964 式 5.14 |

能量损失：轨道能 E = −G m₁m₂/(2a)，dE/dt = −P 与 da/dt 严格一致（测试逐点核对）。

文献核对（联网检索）：Peters 1964（Phys. Rev. 136, B1224，Caltech 学位论文 thesis.library.caltech.edu/4296）的合并时间积分及其常数
12/19、29/19、1181/2299、870/2299 与 Maryland 讲义、arXiv:astro-ph/0303227 所引形式一致；分离界 p = 6 + 2e 见
Cutler、Kennefick 与 Poisson 1994（Phys. Rev. D 50, 3816）；Weisberg & Huang 2016（arXiv:1606.02744）报告 PSR B1913+16 轨道衰减观测/GR 之比为
0.9983 ± 0.0016。检索结果未直接显示 da/dt、de/dt 系数的原文，这两式由本测试以 dE/dt = −P、dL/dt 链式法则、
Hulse–Taylor 的 Ṗ_b ≈ −2.40×10⁻¹² 与 e→1 极限 768/425 交叉核对，而非逐字对照原文。[Weisberg 与 Huang 2016，第 7 页](https://arxiv.org/pdf/1606.02744#page=7) 给出的广义相对论预测为 (−2.40263 ± 0.00005)×10⁻¹²。回归取舍入值 −2.4026×10⁻¹²，容差 1%，仅检验数量级和系数。

## 接口

- `binaryRadiationRates(orbit)` → `{dadt, dedt, powerW, dLdt}`。
- `binaryOrbitalEnergy` / `binaryAngularMomentum` / `binaryOrbitalPeriod` / `binaryCircularMergerTime`。
- `binaryTrackSemiMajorAxis(orbit, e)`：同一轨道不变量上 e 对应的 a（圆轨道保持圆）。
- `binaryPetersMergerTime(orbit)`：形式上的 a→0 合并时间（自适应 Gauss–Kronrod 15 点积分，相对容差默认 1e-13），附圆轨道参照与比值。**不是物理合并时刻。**
- `binaryTimeToCutoff(orbit, {cutoffSemiLatusRectumGM?})`：到达有效性截止的时间。轨道不变量 + 二分求截止偏心率 + 积分，无需步进。
- `binaryValidity(orbit, options)`：`valid | marginal | invalid` 与原因，不抛错。
- `evolveBinary(orbit, options)`：Dormand–Prince 5(4) 自适应积分 (a, e, ∫P dt)，步长受相对容差（默认 1e-10）与 0.5·a/|ȧ| 限制；
  终点用 Illinois 法从未改动的起点重走步长，精确落在截止或接触上。

轨道参数对象为 `{m1Kg, m2Kg, semiMajorAxisM, eccentricity}`，可选 `G`、`c` 覆盖默认的 CODATA G = 6.6743×10⁻¹¹ 与精确 c。
非法输入（非正质量、a ≤ 0、e ∉ [0,1)）抛 `RangeError`；`binaryValidity` 改为报告 `invalid-input`。

## 有效性截止

1. **分离界（硬截止，默认）**：半通径 p = a(1−e²) 不大于 (6 + 2e) GM/c²。这是 Schwarzschild 检验质点的 p = 6 + 2e，对等质量双星只是保守的近似，可用 `cutoffSemiLatusRectumGM` 改成固定值；
   低于分离界时 `binaryValidity` 仍报告 `beyond-separatrix`。
2. **接触**：给出 `bodyRadiiM` 时，近心距 a(1−e) ≤ r₁+r₂ 即停（`evolveBinary` 的 `contact`）。解析的 `binaryTimeToCutoff` 不含接触。
3. **后牛顿尺度（软）**：GM/(c² p) > 0.01 记为 `marginal`，这只是被略去的 PN 修正的量级指示，不是误差界。
4. **绝热性**：P_orb·|ȧ|/a > 0.1 为 `marginal`，≥ 1 为 `invalid`（轨道平均不再成立）。

`evolveBinary` 的 `reason`：`cutoff`、`contact`、`duration`、`max-steps`、`initial-beyond-cutoff`（起点已越界，零步）。

## 无损优化

所有优化不改变数学：每个双星只预计算 β、功率与 dL/dt 的常数；1−e² 写作 (1−e)(1+e) 以免 e→1 时抵消；(1−e²)^{7/2} 等用整数次幂与一次 `sqrt`；
Dormand–Prince 用 FSAL 复用末端导数；已知轨道不变量时用积分代替步进。测试确认其与逐字 `Math.pow` 转写在 1e-13 内一致。
经过时间用无误差双项求和累积：并合前最后几步比 ulp(t) 小得多，普通累加会让时间停滞。`samples[].timeS` 取最终的 binary64 和，步长小于 ulp 时可相等。

## 已验证

- 速率与 `Math.pow` 转写、dE/dt = −P、dL/dt 链式法则（e 至 0.999）。
- T_c 公式、a⁴ 标度、e→1 时 T/T_c/(1−e²)^{7/2} → 768/425（1e-3 内，剩余为 √(1−e²) 量级的修正）。
- 自适应演化与解析轨道不变量及积分时间一致（1e-7），能量闭合 ∫P dt = ΔE（1e-8），圆轨道终点 a = 6GM/c² 且 T_c(a₀) − T_c(a_cut) 在 1e-8 内吻合。
- PSR B1913+16：Ṗ_b ≈ −2.40×10⁻¹² s/s，到分离界约 3×10⁸ 年（测试范围 280–330 Myr）。
- 持续时间、接触、起点越界、步数预算、非法输入。

## 未覆盖

自旋与进动、1PN 以上通量、潮汐与形变、吸积、抛物线与双曲线轨道、质量损失、并合波形与残骸。
