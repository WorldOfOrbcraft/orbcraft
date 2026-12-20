# 冲击压缩材料标定（Us–up）

位置：`src/physics/impact/calibration.ts`。测试：`tests/unit/impact-calibration.test.ts`（21 项通过）。
模块独立于 DOM、渲染、数据库和游戏状态，保留输入，结果为可序列化的 JSON。
从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入 `calibration`。

## 约定

- 单位全为 SI：速度 m/s，密度 kg/m³，压力 Pa，比能 J/kg。线性关系 `Us = c0 + s·up`，从静止（`p = 0`、`u = 0`）介质出发。
- **模块不带任何材料数据**：没有数据表、没有默认 σ、没有默认 Grüneisen 参数。输出只是调用方传入的点和常数的函数；
  数据不能决定的量返回 `NaN`（零自由度且无 σ 时协方差为 `NaN`），不会补一个猜测值。
- 越界请求抛 `RangeError`，与 `eos.ts` 一致。拟合参数不被钳制：`s < 0`、`c0 ≤ 0` 由 `usUpFitIssues` 报告，不被悄悄修正。
- 科学数据、作者设定和示意模拟在调用方保持分开。测试中的 `ρ0 = 3000`、`c0 = 4000`、`s = 1.5` 是为检验取的**合成常数，不是材料数据**。

## 十项能力

1. **数据与存档校验** — `shockDataIssues(points, {minPoints})`、`assertShockData`、`usUpFitIssues(fit)`、`normalizeUsUpFit(unknown)`。
   点要求有限正速度、`Us > up`、σ 有限且 > 0 且“全有或全无”、`upSigmaMs` 必须伴随 `usSigmaMs`、`weight` 不与 σ 并用、至少两个不同的 `up`。
   `normalizeUsUpFit` 从解析后的 JSON 还原拟合，形状或物理问题（协方差非对称/非半正定、`dof` 越界等）一律返回 `undefined`；
   零自由度时 JSON 的 `null` 才被还原为 `NaN`。
   证据：11 类坏输入各自点名并使拟合抛 `RangeError`；拟合经 JSON 往返后与原值 `toEqual`；17 种损坏记录全部被拒；`NaN` 协方差往返。
2. **加权线性拟合** — `fitLinearUsUp(points, {fixedC0Ms, scale, effectiveVariance, provenance})`、`predictShockSpeed(fit, up)`。
   权重 `1/σ²`；无 σ 时用调用方的相对权重；给出 `upSigmaMs` 时迭代有效方差 `σ² + s²σup²` 至收敛；`fixedC0Ms` 只拟合 `s`。
   返回 `c0`、`s`、2×2 协方差、`chi2`、`dof`、`reducedChi2`、`upRangeMs`。列缩放加 Cholesky 求解，近奇异设计抛错。
   证据：无噪声数据恢复 `c0`、`s` 到 1e-12；与独立闭式加权解相符（参数 1e-11，协方差 1e-10）；有效方差解与以拟合斜率重建的权重自洽（1e-10），
   `upSigma = 0` 退化为普通拟合；400 组带 σ 的种子序列中拉量均值接近 0、标准差在 1 ± 0.1，`chi2` 均值接近 `dof`；
   异方差数据上加权斜率散布小于不加权；冻结输入未被改写。
3. **协方差、标准误差与置信区间** — `fitStatistics`、`fitConfidenceIntervals(fit, level)`、`criticalFactor`，
   以及公开的 `normalQuantile`、`studentTQuantile`、`chiSquareSurvival`、`fSurvival`。
   σ 已知（`scale: 'sigma'`）取正态分位数，残差缩放（`'residual'`）取 Student-t(`dof`)；`goodnessOfFitP` 仅在 σ 已知且 `dof > 0` 时有值。
   证据：标准误差与相关系数等于闭式；分位数与 `chi2` 尾概率对参考值（1.959964、t(0.975, 5)=2.570582、t(0.975, 1)=12.7062、
   χ²₁ 的 3.841459 处为 0.05、F(1, 10) 的 4.964603 处为 0.05）在 1e-8 内；400 组中 95% 区间覆盖率在 0.92–0.98，68% 区间在 0.62–0.74；
   `dof = 3` 时 t 区间覆盖率在名义值，正态区间覆盖率更低。
4. **残差诊断** — `fitResiduals(points, fit, {studentizedLimit})`。每点给出残差、标准化残差、杠杆、学生化残差、Cook 距离、留一预测误差 `r/(1−h)`，
   以及 `chi2`、拟合优度概率和被标记的点。残差缩放的拟合采用外部学生化（用去掉该点的残差尺度），不受内部学生化 `(n−1)/√n` 上限限制。
   权重取基础权重，所以稳健拟合也能显示离群点。
   证据：杠杆之和等于 2，各点等于 `1/n + (x−x̄)²/Sxx`；残差和为 0；植入的 +400 m/s 点被标记且 Cook 距离最大；σ 已知时坏点的拟合优度概率 < 1e-3；
   两点拟合杠杆为 1，学生化残差为 `NaN` 而不是伪造的数。
5. **稳健拟合** — `robustFitUsUp(points, {loss: 'huber' | 'bisquare', tuning, fixedScale, ...})`。IRLS，尺度取标准化残差的 `1.4826·MAD`（或 `fixedScale`）；
   bisquare 从收敛的 Huber 解起步；协方差为 Huber H1 估计 `κ²·E[ψ²]/E[ψ′]²·(XᵀWX)⁻¹`（残差缩放）。返回 `robustWeights`、`outliers`（权重 < 0.5）、`iterations`、`converged`。
   证据：两个粗差点（+1500、−1200 m/s）下 Huber 斜率误差小于最小二乘的一半，bisquare 小于四分之一，且与无粗差基线相差 < 0.05；
   bisquare 点出恰好是 `[1, 6]` 并给权重 0；无噪声数据与真值一致（1e-9）；60 组干净高斯数据中斜率与普通拟合相差 < 0.08，协方差比值均值在 0.7–1.5。
6. **留一法** — `leaveOneOut(points, {method: 'wls' | 'huber' | 'bisquare', ...})`。逐点去掉后用同样选项重拟合并预测被去掉的点，
   给出 `dfbeta`、预测残差、预测 σ（拟合线不确定度加该点自身噪声）、`z`、`press`、`rmsPredictionMs`、`mostInfluentialIndex`、`c0`/`s` 的取值范围。
   证据：预测残差与帽矩阵公式 `r/(1−h)` 在 1e-8 内一致；每行参数与手工去点重拟合逐位相同；植入的高杠杆点被指为最有影响力且 |z| > 5；
   150 组共 1200 个预测的 `z` 标准差在 1 ± 0.08；点数不足抛 `RangeError`。
7. **向 Hugoniot 传播不确定度** — `hugoniotUncertainty(fit, ρ0, up, {rho0SigmaKgM3, level})`（一阶 delta 法）、
   `hugoniotMonteCarlo(fit, ρ0, up, {samples, seed, ...})`（带种子；残差缩放的拟合采多元 t，其余采正态）。
   输出 `Us`、`p = ρ0·Us·up`、`ρ = ρ0·Us/(Us−up)`、压缩比、`½up²`，含 σ、区间和 `extrapolated` 标记；`up` 是调用方选的自变量，`½up²` 不带标定不确定度。
   蒙特卡洛丢弃 `Us ≤ up` 的抽样并报告 `rejected`。
   证据：与 `linearUsUpState` 逐项一致（1e-13）；σ 与独立有限差分 delta 法在 1e-5 内；`up = 0` 时 `σp = 0`、`σρ = σρ0`；只有 ρ0 不确定时 `σp = Us·up·σρ0`；
   400 组中 `p`、`ρ` 的 95% 区间覆盖真值的比例在名义值附近；20000 抽样的标准差与一阶结果差 < 4–5%；同种子逐位相同；t 采样比同协方差的正态采样宽 20% 以上。
8. **派生材料特征** — `derivedFeatures(fit, ρ0)`、`particleSpeedFromPressure(fit, ρ0, p)`、`toMieGruneisenEOS(fit, ρ0, gamma0, q?)`。
   给出体声速 `c0`、体模量 `K0 = ρ0c0²`、线性模型 `up → ∞` 的极限压缩比 `s/(s−1)`（`s ≤ 1` 为 `Infinity`），均带一阶 σ；
   压力反解用无抵消形式 `up = 2p/(ρ0(c0 + √(c0² + 4sp/ρ0)))`，σ 由隐函数求导。
   `toMieGruneisenEOS` 必须由调用方给出 `gamma0`（Us–up 数据测不出 Grüneisen 参数），并经 `validateEOS` 校验。
   证据：`K0` 的 σ 与有限差分相符；压力往返恢复 `up`（1e-12）；`s = 0` 极限正确；`up = 1e9` 时压缩比从下方逼近 `s/(s−1)`；
   生成的 EOS 与 `hugoniotState` 的压力和粒子速度与闭式结果一致（1e-9）；缺 `gamma0` 或 `s < 0` 抛错。
9. **平面阻抗匹配** — `impedanceMatch({fit, rho0KgM3}, {fit, rho0KgM3}, impactSpeedMs, impactSpeedSigmaMs?)`。飞片以 `v` 撞静止靶，
   解 `ρt(ct+st·u)u = ρf(cf+sf(v−u))(v−u)` 的二次根，给出靶和飞片的粒子速度、压力、激波速度、密度，对两个拟合、两个密度和撞击速度做隐函数一阶 σ，
   并报告 `pressureMismatch` 与两侧是否外推。
   证据：同种材料对撞 `u = v/2`、压力等于闭式；解与独立二分法一致（1e-10）；压力连续（失配 < 1e-12）；σ（`u`、`p`、`Us`）与七输入有限差分在 2e-5 内；
   更密的靶获得小于一半的速度；撞击越快压力越高；速度超出飞片标定范围时置 `flyerExtrapolated`；撞击速度为 0、ρ0 为 0、负 σ 抛错。
10. **模型充分性检验** — `compareUsUpModels(points, {alpha})`。比较直线与 `Us = c0 + s·up + q·up²`：σ 已知用 Δχ² 对 χ²₁，
    否则用 F 检验（二次残差方差），同时给 AIC 与 BIC；p < `alpha`（默认 0.05）才偏向二次。σ 已知至少 3 点，否则至少 4 点，不足时 `preferred: 'undetermined'`。
    证据：精确直线得 `p = 1`、选直线；精确曲线恢复 `q`、`c0`、`s`（1e-8）且 `p = 0`；加 5 m/s 噪声的曲线 `p < 1e-3` 且 AIC/BIC 均偏向二次；
    400 组纯直线噪声数据上误判率在 0.02–0.09（名义 0.05），σ 已知的 χ² 检验同样；`pValue` 与 `fSurvival` 在 1e-12 内一致。

## 假设

- 关系是线性 `Us–up` 单段；测量噪声独立、近似高斯。有效方差法是对两变量均有误差的近似，不含两种误差之间的相关。
- 一阶传播假定相对不确定度小；接近 `Us → up`（无限压缩）或 σ 很大时用 `hugoniotMonteCarlo` 对照。
- 阻抗匹配假定两侧拟合相互独立，一维平面、无强度、无稀疏波、无相变，且靶与飞片的主 Hugoniot 即其反射/卸载曲线。
- 稳健拟合协方差（H1）在点数很少时只作指示。
- 标定只在 `upRangeMs` 之内有意义；`extrapolated` 标记只提示，不阻止计算。

## 未覆盖与限制

- 没有任何真实材料的标定，也没有与公开 Hugoniot 数据（如实验室冲击表）的对照；合成恢复只证明估计器自洽，不证明某材料的数值。
- 只有直线和二次曲线两种形式，没有分段线性（相变处折线）、`Us–up` 的其他参数化、`Pressure–density` 或冲击温度的标定。
- 没有由 `Us–up` 推出的 Grüneisen、熔化或汽化判据，也没有卸载（等熵释放）曲线的标定。
- 不处理共同的系统误差（如整台仪器的刻度），也没有 `up` 与 `Us` 测量误差之间的相关性、`ρ0` 与拟合的相关性。
- 稳健拟合的 σ 已知情形仍用残差缩放，不使用 σ 的绝对值；离群点判据（权重 < 0.5）是约定，不是检验。
- 没有 `bun run check`、类型检查或浏览器测试的结果；本页只记录上述聚焦单元测试。
