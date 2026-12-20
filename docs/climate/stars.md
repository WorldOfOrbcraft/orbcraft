# 恒星结构、辐射与表面斑：类太阳气候场景

从 `@dajiaohuang/orbcraft/simulation/planet-climate` 导入。
测试：`tests/unit/stellar-climate.test.ts`。

本模块属于“示意模拟”层：多方球结构、理想气体加辐射压、灰大气临边昏暗、示意黑子与光斑。
它**不是**恒星演化、核反应或磁流体模型，也不含任何观测星的参数。默认值是类太阳的量级，三个斑都是假想的。

## 约定

SI 单位，温度为绝对 K，组分为质量分数。成分 `{hydrogen, helium, metals}` 之和必须为 1。
常数集中在 `STELLAR_CONSTANTS`（CODATA 2018 / IAU 2015 名义值）。网格与 `planetClimate.ts` 相同：
经度/sin(纬度) 等面积、北到南、东经为正。所有函数不改输入；`stellarSpec` 返回新对象。

## 结构（Lane-Emden）

- `laneEmden(n)`：积分 θ″ + 2θ′/ξ + θⁿ = 0，四阶 Runge-Kutta，ξ→0 用级数起步，表面用步长二分求零点。
  `n∈[0,5]`；n=5 无有限表面，`finite=false`，在 `xiMax` 处停止。`laneEmdenAt` 用三次 Hermite 插值。
- `stellarStructure(spec, points)`：给定 M、R、n、成分，输出
  ρ = ρcθⁿ，P = Pcθⁿ⁺¹，m = 4πa³ρc(−ξ²θ′)，其中 ρc/ρ̄ = ξ₁/(3|θ′₁|)，
  Pc = GM²/R⁴ · 1/(4π(n+1)θ′₁²)，a = R/ξ₁。同时给出 K、重力束缚能 −3GM²/((5−n)R)。
- 温度由 `gasRadiationTemperature` 解 P = ρkT/(μ mᵤ) + aT⁴/3（牛顿法，从上界单调收敛），
  `beta` 是各点气体压分数。成分给出完全电离的 μ：1/μ = 2X + 3Y/4 + Z/2。
- 表面处 ρ = P = T = 0：多方球不分辨光球，光球由 `photosphere` 另外给出。

### 解析与表值检验

| 量 | 解析/参考 | 测试 |
| --- | --- | --- |
| n=0 | θ = 1−ξ²/6，ξ₁=√6 | 相对误差 1e-9 |
| n=1 | θ = sinξ/ξ，ξ₁=π | 1e-9 |
| n=5 | θ = (1+ξ²/3)^(−1/2)，−ξ²θ′→√3 | θ 1e-8，终值 2% |
| n=1.5、3 | ξ₁ = 3.65375、6.89685；−ξ²θ′ = 2.71406、2.018236；ρc/ρ̄ = 5.99071、54.1825 | 1e-5 |
| 流体静力平衡 | dP/dr = −Gmρ/r² | 5e-4（1000 点） |
| 质量与束缚能 | ∫4πr²ρ dr = M；∫−Gm dm/r = −3GM²/((5−n)R) | 1e-5、2e-3 |
| 常数 β | n=3 时每点 β 等于 Eddington 标准模型 β | 1e-6 |

## 辐射与梯度

- `eddingtonBeta(M, μ)`：n=3 标准模型，解 (1−β)/β⁴ = aμ⁴mᵤ⁴K³/(3k⁴)，K = πG(M/(4πM₃))^(2/3)。
  小质量时 1−β ≈ 0.003μ⁴(M/M☉)²；大质量时 β→0，光度趋于 Eddington 光度。
- `diffusionLuminosity`：L = −16πac r²T³ (dT/dr)/(3κρ)。常数 κ 的标准模型满足 L(r) = 4πGm(r)c(1−β)/κ，
  测试用结构表上的有限差分与之对照（2e-3）。
- `radiativeGradient`、`adiabaticGradient(β) = 2(4−3β)/(32−24β−3β²)`（β=1 为 0.4，β=0 为 0.25）、
  `radiativeProfile`：逐点 Schwarzschild 判据。L(r)∝m 的标准模型处处 ∇rad = 1/4，已作测试。
  给定常数 L 时得到的是外区近似，内区会被判为对流。
- `stellarOpacity`：电子散射 0.02(1+X) m²/kg + Kramers 自由-自由 + 束缚-自由，简单相加。

## 谱、临边昏暗

- `planck`、`blackbodyBandFraction`（复合 Gauss-Legendre）：Wien 峰、σT⁴、太阳常数 1361 W/m²、
  Rayleigh-Jeans 极限都已检验；λ<λ_max 的能量份额约 0.2501。
- 临边律 `limbIntensity`：`none`、`linear`、`quadratic`、`power2`、`claret4`，I(1)=1。
  `limbMean(law) = 2∫I μ dμ`：线性 1−u/3，二次 1−u₁/3−u₂/6，power2 1−cα/(α+2)。
  `EDDINGTON_GRAY_LIMB` 是 u=0.6，即 (2+3μ)/5。
- `grayLimbIntensity(Teff, μ, λ?)`：灰大气 T⁴ = ¾Teff⁴(τ+⅔) 的出射强度。不给 λ 为解析式
  3σT⁴(μ+⅔)/(4π)；给 λ 则对 τ 数值积分，蓝光临边比红外更暗。
- `spectralIrradiance(spec, λ, d, 'blackbody'|'gray')`：全波段积分回到 σTeff⁴(R/d)²。

## 斑与观测

- `stellarSpec` 的 `spots`：中心、角半径、cos² 渐变边宽和区内有效温度；温度高于 Teff 即光斑。
  斑与光球按 σT⁴ 通量混合，多个斑按顺序覆盖，不会出现负通量。
- `stellarTemperatureMap`：等面积有效温度图。`stellarMapLuminosity = 4πR²⟨σT⁴⟩`。
- `stellarIrradiance(map, w, h, spec, phase, options)`：对前半球求和 I(μ)μ dΩ。
  `limb:'law'` 用规格里的经验律并保持每格通量；`'gray'` 用灰大气强度；给 `wavelengthM` 得到谱辐照度。
  相位 +1 周回到原值；周期为负为逆行；`inclinationDeg` 为 0 时只见北半球。
- `stellarLightCurve`：相位序列上的曲线。
- 解析检验：无斑 F = σT⁴(R/d)²（4e-3）；中心黑子（T→0，角半径 α）无昏暗时亏损 sin²α，
  线性昏暗时 2[(1−c²)/2 − u((1−c²)/2 − (1−c³)/3)]/(1−u/3)，c = cosα（2%）。

## 气候场景

`stellarScenario(width, height)` 返回 `{world, state}`（`ClimateWorld`、`ClimateState`），
`stellarWorld(spec, width, height)` 可自定义恒星。

- 没有大气（`pressurePa=0`）、没有外部光照（`solarConstantWm2=0`），发射率 1，反照率 0。
- 每列底部通量 `basalWm2 = σT_map⁴`，初始 `temperatureK[0] = T_map`，所以表层是稳态：
  `stepClimate` 净通量只剩舍入（<1e-3 W/m²）。`temperatureK[0]` 即表面有效温度图，可直接可视化。
- 表层厚度 = `layerScaleHeights`（默认 10）个光球标高，密度取光球值、均匀；`photosphere` 给出
  P = 2g/(3κ)、ρ、标高、cp = 5k/(2μmᵤ) 和弛豫时间 C/(4σT³)（太阳约百秒量级）。扰动 +200 K 后在
  约 20 个弛豫时间内回到图上温度，能量账闭合。
- 弛豫时间随 T³ 变，斑内更慢；`maxStepS` 取 min(3600 s, 0.2τ)。

## 限制

- 多方球只有一个 n；真实恒星是分层的（核、辐射区、对流区、外壳），中心温度与压力偏低
  （太阳 n=3 约 1.2×10⁷ K，真实约 1.57×10⁷ K）。结构不含核反应、不守恒光度、不演化。
- 不透明度是 Kramers 近似加电子散射，没有 guillotine 因子，太阳中心束缚-自由偏高约一个量级；
  只用于量级和标度检验，不要当作 Rosseland 表。
- 气候表层是单层均匀厚板，只有辐射失衡，没有对流、色球、磁场、自转剪切或斑的演化；斑固定在体坐标。
- 灰大气只给出强度的形状；真实光球是非灰的（H⁻ 等），经验临边律的系数是示意值，不是拟合。
- `stellarWorld` 中 `yearS` 取自转周期、轨道参数为占位，别用它们做气候驱动。
- 测试覆盖格点离散误差在 0.2–2% 量级；更高精度需要更细的网格。
- 天文单位、太阳量采用 IAU 名义值，不是测量更新值。
