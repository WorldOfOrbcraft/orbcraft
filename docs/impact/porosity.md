# 多孔岩石压实与损伤

位置：`src/physics/impact/porosity.ts`。测试：`tests/unit/impact-porosity.test.ts`（25 项通过）。
模块独立于 DOM、渲染、数据库和游戏状态，保留输入。
从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入 `porosity`。

## 约定

- 单位全为 SI：压力 Pa，密度 kg/m³，长度 m，比能 J/kg，温度 K，断裂能 J/m²。压力压缩为正，拉应力拉伸为正。
- 膨胀度 `alpha = ρ_固体 / ρ_整体 ≥ 1`，孔隙度 `φ = 1 − 1/alpha`。采用 Herrmann P-α 约定 `P = Ps / alpha`。
- 与现有模块的边界：不含偏应力屈服（J2），不含 `fractureMemory.ts` 的六瓣方向疲劳。
  这里只处理体积压实、单个主导缺陷的张拉裂纹和界面内聚损伤。
- **适用界限**：`illustrativePorousRock()` 是示意预设（类玄武岩、孔隙度 30%），数值是量级合理的作者设定，
  **未对任何岩石标定，不是科学数据**。科学数据、作者设定和示意模拟在调用方保持分开。

## 十项能力

1. **P-α 压实曲线** — `crushDistension(curve, P)`、`crushCurvePressure(curve, alpha)`、类型 `CrushCurve`。
   二次曲线：`P ≤ Pe` 时 `alpha0`，`P ≥ Ps` 时 1，之间 `1 + (alpha0−1)((Ps−P)/(Ps−Pe))²`，两端连续，`Ps` 处斜率为零。
   证据：端点、中点、`Ps` 处平坦、单调、与反函数往返（相对误差 1e-9）、NaN 压力按 0、`alpha0=1` 退化。
2. **不可逆压实历史** — `virginCompaction`、`compactStep(curve, state, P)`。`alpha = min(alpha_prev, alpha_crush(P))`，
   记录峰值压力，`elastic` 标记低于当前历史压力的弹性加卸载。证据：卸载与再加载不恢复孔隙；
   500 步随机压力序列中 `alpha` 恒等于峰值压力对应的曲线值且不增；冻结输入未被改写；负压和 NaN 视为 0。
3. **压实功积分** — `compactionWork(curve, ρs, alphaFrom, alphaTo)` 解析式 `(1/ρs)∫P dα`（J/kg 基体），
   `pathWork(P[], alpha[], ρs)` 为任意采样路径的梯形积分。证据：解析式与独立中点积分、梯形积分相对误差 < 1e-6；
   任意拆分可加（1e-12）；全压实功等于 `(alpha0−1)(Ps+2Pe)/(3ρs)`；介于 `Pe` 与 `Ps` 的矩形界之间；无压实时为 0。
4. **基体与整体量** — `poreMatrixPressure`、`poreBulkPressure`、`poreBulkDensity`、`poreBulkModulus`、`poreSoundSpeed`、
   `distensionFromPorosity`、`porosityFromDistension`。证据：`Ps = α P` 往返、`ρ = ρs·0.7`、`φ ↔ α` 互逆，
   弹性声速在所有 `alpha` 下等于基体声速（相对误差 1e-12，这是 P-α 模型自身的性质）。
5. **孔隙坍缩加热** — `poreCollapseHeating(material, alphaFrom, alphaTo)` 返回 `work`、`heat = η·work`、`deltaT = heat/cv`、
   `heatPerVolume`。证据：预设全坍缩 `deltaT ≈ 54.19 K`；部分压实小于全压实；`η=0` 时为 0，`η` 钳制到 [0,1]；
   更硬的骨架（`Ps` 3 GPa）加热超过 2 倍；弹性卸载不加热。
6. **Weibull 缺陷激活** — `weibullActivated(w, V, σ)`、`weibullFailureProbability`、`weibullStrength(w, V, p)`、
   `flawStrengths(w, V, n, seed)`。`N = (V/V0)(σ/σ0)^m`，尺寸效应 `V^(−1/m)`；`flawStrengths` 按单位速率到达过程生成升序强度，
   同种子逐位相同。证据：`N`、失效概率和分位数往返（1e-12）；8 倍体积强度比 `8^(−1/6)`；2000 个种子上低于 1.5σ0 的平均缺陷数与
   `1.5⁶` 偏差 < 3%，最弱缺陷中位数与分位数偏差 < 3%。
7. **裂纹生长** — `stressIntensity`、`griffithFlawSize`、`crackSpeed`、`crackGrow(law, a0, σ, dt, maxLength?)`。
   `K = Yσ√(πa)`；速度取 Charles 次临界律 `v0(K/Kc)^n` 与 Freund 形动态律 `vT(1−(Kc/K)²)` 的较大者，上限为终端速度，在 `Kc` 处连续。
   子步中点法，每步长度增长不超过 5%。证据：Griffith 尺寸回代 `K = Kc`；速度连续、单调、有上限；
   过载缺陷在 1 ms 内贯穿单元（`saturated`，用时约 18 µs 量级）；欠载缺陷 1 s 增长 < 1e-7 相对；
   慢速生长与区间拆分无关（相对差 < 1e-4）。
8. **内聚强度损失** — `cohesiveOpenings`、`cohesiveEnvelope`、`cohesiveDamage`、`cohesiveRetention`、`cohesiveDissipated`、
   `cohesiveLoad(law, deltaMax, delta)`、`griffithEnergy(Kc, E, ν)`。线性升至峰值后线性软化；损伤 `D` 由历史最大张开量决定，
   卸载沿割线 `(1−D)K`，永不愈合；负张开量为弹性接触。证据：峰值与全分离端点、软化中点保留 0.5、
   全分离耗散等于 `Gc`（1e-12）、损伤耗散单调、卸载牵引力等于 `T(δmax)·δ/δmax`、再加载回到包络线。
9. **内聚材料点步进** — `createPorousPoint(material, seed, T?)`、`stepPorousPoint(material, point, {pressure, tension, dt})`。
   顺序：压实曲线与加热 → 从种子最弱 Weibull 缺陷（Griffith 定尺寸）在拉应力下生长 → 裂面张开量
   `4(1−ν²)σa/(E/alpha)` 写入内聚历史。返回新状态和 `info`（弹性与否、功、升温、K、裂纹速度、张开量、损伤、保留率、残余拉承载）。
   `failed` 粘滞。证据：初始缺陷 `K = Kc`；100 步压力斜坡与一步跃升得到同一功和温度（1e-9）；
   仅拉伸不压实；压实后张开量按 `alpha0` 倍缩小；亚临界拉应力部分损伤、超临界贯穿并失效，之后不恢复；
   300 步随机载荷下功、温度、裂长、张开量单调，`alpha` 不增；NaN 载荷等同零；材料与冻结输入不变。
10. **校验、存档钳制与示意预设** — `porousMaterialIssues`（返回问题列表）、`assertPorousMaterial`（抛 `RangeError`）、
    `normalizePorousPoint(material, unknown)`、`illustrativePorousRock()`。存档钳制：形状错误给 `undefined`，数值限到材料允许范围，
    `failed` 由张开量重新推出。预设每次返回新对象。证据：预设无问题；泊松比、体积、受热比例、压力序、比热、
    内聚律脆性不一致均被点名；越界存档被钳制；两次预设互不影响；预设 `Gc` 与 `griffithEnergy` 一致。

## 假设

- 压实曲线是准静态、率无关；压实功全部不可逆，弹性功不计入加热。加热效率 `η` 是设定值，不是由状态方程算出。
- 整体弹性模量 `E/alpha` 与 `K/alpha` 随膨胀度缩放，弹性声速等于基体声速，这是 P-α 模型的结果，不代表真实多孔岩更慢。
- 点内只有一条主导缺陷（体积内最弱者），裂纹为平面应变通孔裂纹，几何因子取 1；孔隙压实不改变缺陷大小。
- 内聚张开量由裂纹长度和拉应力推出，是简化的通孔裂纹开口，不是求解的接触面位移场。
- 压力与拉应力是两个独立驱动，没有应力张量或 Mohr 耦合。

## 未覆盖与限制

- 未标定任何真实岩石；没有与实验压实曲线（如砂岩、玄武岩、浮石的 Hugoniot）或碎裂统计的对照。
- 没有剪切致密化、孔隙度对强度或韧性的影响、率相关性（应变率对 Weibull 强度的提升）、孔隙流体与水。
- 没有多裂纹相互作用、裂纹合并和碎块尺寸分布；`failed` 只表示这个点的界面完全分离。
- 加热不更新温度相关的参数（熔化、比热、强度），也没有熔融或蒸发判据。
- 与弹塑性组合的方式见 [材料点路径](README.md#材料点路径)。
