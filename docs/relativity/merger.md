# 数值相对论波形回放（合并阶段）

实现位置：`src/physics/relativity/merger.ts`，检验：`tests/unit/relativity-merger.test.ts`，
源码检出的 [SXS:BBH:0305](https://zenodo.org/records/13182440) 数据节选保存在 `tests/fixtures/mergerSxsSample.ts`，不随库分发。下例从仓库根目录运行。
纯 binary64，不依赖浏览器、天体目录或地球数据。输入一律复制，不改写。
入口由上层 `physics/relativity` 导出时需要加 `export * from './relativity/merger'`（本任务按分工没有改动索引文件；标识符已核对无重名）。

## 回放不是演化

`binary.ts` 的 Peters 模型是**演化**：点质量，四极阶，轨道平均，在 a→0 前的任何时刻都由方程积分得到，近合并只给量级。
`merger.ts` 是**回放**：读入别处用数值相对论求解爱因斯坦方程得到的记录波形，按需要缩放、旋转观察者、取样。两者的区别由类型和测试固定。

| | Peters 演化（`binary.ts`） | NR 回放（`merger.ts`） |
| --- | --- | --- |
| 来源 | 方程积分 | 记录数据（SXS 目录等） |
| 参数可改 | 质量、轨道、偏心率任意 | 质量比与自旋固定在记录里；只能缩放总质量、距离和观察方向 |
| 合并与铃宕 | 不含，截止于分离界 | 含，直到铃宕衰减 |
| 记录窗外 | 可继续演化到截止 | 不外推；`sample` 返回 `status: 'before-record' \| 'after-record'` 与 NaN |
| 类型标记 | `evolveBinary` 的返回 | `kind: 'numerical-relativity-playback'`，`evolved: false`，`NR_PLAYBACK_CAPABILITIES`（冻结） |

`NR_PLAYBACK_CAPABILITIES` 里 `evolvesSpacetime`、`extrapolatesBeyondRecord`、`changesMassRatioOrSpinInRecord` 恒为 `false`，
`rescalesTotalMassAndDistance`、`rotatesObserver` 为 `true`。UI 标签用 `playback.describe()`。

## 约定（核对自 Boyle 等 2019，arXiv:1904.04831，式 11 与附录 C）

- 应变 h = h₊ − i h× = Σ h_ℓm(t) ₋₂Y_ℓm(θ,φ)，自旋权重 s = −2。`h₊ = Re h`，`h× = −Im h`。
- 时间以总质量 M 为单位（G = c = 1，t/M），应变为 h·r/M。物理缩放：时间单位 GM/c³，应变乘 GM/(c²r)。
- 谐函数符号与 SXS 一致：₋₂Y₂₂ = √(5/64π)(1+cosθ)²e^{2iφ}，₋₂Y₂₁ = √(5/16π) sinθ(1+cosθ)e^{iφ}，₋₂Y₂₀ = √(15/32π) sin²θ。
  测试逐点对照，另验证 s = 0 极限、₋₂Y₃₃ 以及 ℓ ≤ 8 的正交归一（Gauss–Legendre × 均匀 φ，偏差 < 1e-12）。公式用 Goldberg 等 1967 的有限和，用 sin、cos 的非负整数幂书写，无除法。支持 ℓ ≤ 20。
- θ 从数据惯性系的 +z（轨道角动量方向）量起，φ 为该系内方位角，**φ 的零点由数据框架决定，不是固定的物理方向**。
- 辐射量（G = c = 1）：dE/dt = (1/16π)Σ|ḣ_ℓm|²；dJ_z/dt = (1/16π) Im Σ m h_ℓm ḣ*_ℓm；dP/dt = (1/16π)∮ n |ḣ(θ,φ)|² dΩ。
  线动量用谱带限定的角向求积，对给定模态是精确的，不需要 Clebsch–Gordan 表。反冲速度为 −P_rad/M_f。

## 接口

- 导入：`createNrWaveformModes({times, modes, provenance})` 校验（严格递增、有限、等长、无重复、2 ≤ ℓ ≤ 20、|m| ≤ ℓ）并复制；
  `importNrModesJson(json)`（可带整数量化 `scale`）；`parseNrAsciiSeries(text, {format:'re-im'\|'amp-phase', conjugate})` 与
  `importNrAsciiModes([{ell,m,text}])`（共用时间网格，网格不同则抛错，不会静默重采样）。
- 对称性：`expandEquatorialSymmetry(w)` 用 h_{ℓ,−m} = (−1)^ℓ h*_{ℓm} 补出 m<0 模态（仅适用于非进动系统，返回新对象，`symmetry` 标为
  `'equatorial-reflection-derived'`）；`nrEquatorialSymmetryDeviation(w)` 报告已有成对模态的最大相对偏差。
- 取样：`nrModesAt(w, t, 0|1, {points})` 局部 Lagrange（默认 6 点，非均匀网格，值与一阶导数）。记录窗外抛 `RangeError`，不外推。
- 谐函数：`spinWeightedHarmonic(s, ℓ, m, θ, φ)`、`spinWeightedPolar`。
- 物理缩放：`nrPhysicalScale({totalMassKg \| totalMassSolar, distanceM})` → `timeUnitS`、`lengthUnitM`、`strainScale`；`nrAngularFrequencyToHz`。
  太阳质量用 IAU 2015 B3 名义 GM☉ = 1.3271244×10²⁰ m³/s²（`NOMINAL_SOLAR_GM`），与 G 的取值无关。
- 偏振：`nrPolarizations(w, {inclination, azimuth, polarizationAngle?}, {timesM?, scale?})`、`nrStrainAt`。偏振角 ψ 作 h → h e^{2iψ}。默认在记录节点上取值（无插值）。
- 诊断：`nrPeak`（Σ|h_ℓm|² 的峰值，在插值上细化）、`nrModeFrequency`、`nrFitRingdown`（ln|h| 与展开相位对 t 的最小二乘）、
  `kerrFundamentalQnm22`（Berti、Cardoso & Will 2006 拟合）、`nrRadiatedQuantities`（E、J_z、P；每个时间格 5 点 Gauss–Legendre）、
  `nrRemnantFromBalance`（M_f、χ_f、反冲，仅守恒估计）、`nrQuadrupoleChirpComparison`（NR 的 dΩ/dt 与 Peters 圆轨道比值）。
- 回放：`createNrPlayback(w)` → `{kind, evolved:false, capabilities, startM, endM, peakM, sample(t, orientation), describe()}`，
  阶段 `inspiral`/`merger`（峰前后 `mergerHalfWidthM`，默认 10 M）/`ringdown`。

```ts
import {importNrModesJson, expandEquatorialSymmetry, createNrPlayback, nrPhysicalScale, nrPolarizations} from '@dajiaohuang/orbcraft/physics/relativity'
import {SXS_BBH_0305_EXCERPT} from './tests/fixtures/mergerSxsSample'
const wave = expandEquatorialSymmetry(importNrModesJson(SXS_BBH_0305_EXCERPT))
const scale = nrPhysicalScale({totalMassSolar: 65, distanceM: 410 * 3.0857e22})
const strain = nrPolarizations(wave, {inclination: 2.0, azimuth: 0}, {scale})        // h₊(t)、h×(t)，timesS 为秒
const playback = createNrPlayback(wave)
const now = playback.sample(playback.peakM, {inclination: 0.5, azimuth: 0})
console.log(now) // 峰值时刻的无量纲应变，窗外为 NaN
```

## 真实数据与许可

SXS:BBH:0305（Lev6，外推 N=2 应变），目录来源 Zenodo 记录 10.5281/zenodo.13182440，记录许可字段为 CC-BY 4.0。
下载文件 `Lev6:Strain_N2.h5` 的 md5 与 Zenodo 登记值一致（c61354482324edcb12a4720d1e52a5f7，1 708 696 字节）。使用时须署名 SXS Collaboration 并引用：
Boyle 等 2019（CQG 36, 195006，arXiv:1904.04831）、Lovelace 等 2016（CQG 33, 244002，arXiv:1607.05377，元数据 `simulation_bibtex_keys` 列出 Lovelace:2016uwp）。引用已写入节选的 `provenance`。
系统参数（`Lev6:metadata.json`）：q = 1.2212，χ₁ = (0, 0, 0.330)，χ₂ = (0, 0, −0.440)，约 15.17 圈，参考偏心率 8.4×10⁻⁴，
遗迹 M_f = 0.952033、χ_f = 0.692085、反冲速度约 4.475×10⁻⁴ c。记录跨 t = −107.9 M 至 3844.4 M，13 869 个节点。

节选不是整份数据：t ≥ 200 M（初始杂质辐射在约 150 M 内结束，含杂质时 E_rad 为 0.04204 > M_ADM − M_f = 0.04032，所以必须截掉），
截止于峰后 90 M；只保留 ℓ ≤ 4、m ≥ 0 的 10 个模态（没有 (3,0)、(4,0)）；从原始节点中抽取子集（不重采样，ω₂₂·Δt ≤ 0.45，578 个节点）；
数值量化为每个模态最大值的 10⁻⁵。约 70 kB 源码。保留模态占全数据 t ≥ 200 M 辐射能量的 99.926%。

`.h5` 无法在 TS 内读取：SXS 现行格式是 `rotating_paired_diff_multishuffle_bzip2`，需要先用 Python 的 `sxs` 包解码（旁边必须有 `metadata.json`）。本次转换：

```python
import sxs, json
w = sxs.load("Lev6_Strain_N2.h5")           # WaveformModes，data_type 'h'，spin_weight -2，frame_type 'inertial'
keep = [(2,0),(2,1),(2,2),(3,1),(3,2),(3,3),(4,1),(4,2),(4,3),(4,4)]
out = {"times": w.t.tolist(),
       "modes": [{"ell": l, "m": m, "re": w.data[:, w.index(l, m)].real.tolist(), "im": w.data[:, w.index(l, m)].imag.tolist()} for l, m in keep]}
json.dump(out, open("modes.json", "w"))     # 然后 importNrModesJson(JSON.parse(...))
```

## 验证

下列数字在 2026-12-21 由测试复现。「全数据」指原始 77 模态、全分辨率，用 SciPy 三次样条和 Gauss–Legendre 在 Python 中另行计算，不经过本模块。

| 量 | 本模块（节选） | 对照 | 来源 |
| --- | --- | --- | --- |
| 峰值时间 | 3692.795 M | 3692.748 M | 全数据 Σ\|h\|² |
| t ≥ 200 M 辐射能量 | 0.040160 | 0.040194（节选只含 99.926% 能量；比值 0.99916） | 全数据 |
| 辐射 J_z | 0.44982 | 0.44999（差 0.04%） | 全数据 |
| 反冲速度 | 4.397×10⁻⁴ c | 4.475×10⁻⁴ c（差 1.7%；方向差 0.4°，z 分量 0） | 元数据（视界） |
| M_f = M_ADM − E_rad | 0.952194 | 0.952033（差 1.6×10⁻⁴；t < 200 M 的辐射尚未计入） | 元数据 |
| χ_f = (J_ADM − J_rad)/M_f² | 0.6983 | 0.6921（差 0.9%） | 元数据 |
| 铃宕 ω₂₂ | 0.5547 /M | 0.5584 /M（差 0.7%） | Berti 等 2006 拟合 |
| 铃宕衰减率 | 0.08538 /M | 0.08581 /M（差 0.5%） | 同上 |

全数据的同口径值：反冲 4.472×10⁻⁴ c（与元数据差 0.1%，方向差约 1.5°）、铃宕 0.5555 与 0.08526。节选的反冲偏小 1.7% 来自省略的模态与稀疏网格。
元数据、遗迹质量与自旋来自视界数据，与波形无关，所以反冲、M_f、χ_f 是对格式、符号与谐函数约定的独立检验。

Berti、Cardoso & Will 2006（PRD 73, 064030，arXiv:gr-qc/0512160）表 VIII（ℓ = m = 2，n = 0）：f₁ = 1.5251，f₂ = −1.1568，f₃ = 0.1292，
q₁ = 0.7000，q₂ = 1.4187，q₃ = −0.4990；拟合误差在 j ∈ [0, 0.99] 内频率最多 1.85%，Q 最多 0.88%。已对照原文 PDF 核对。

解析检验（合成模态）：面向观察者（θ = 0）h₊ = √(5/4π)A cos 2Φ、h× = √(5/4π)A sin 2Φ；侧向（θ = π/2）h× = 0、h₊ = 2√(5/64π)A cos(2Φ−2φ)；
ψ = π/4 把 (h₊, h×) 变为 (h×, −h₊)；单色 (2,±2) 对给出 E = 2ω²A²T/16π，J = 2E/ω，P = 0。真实数据在 θ = π/2 处 h×/h₊ < 10⁻¹³，面向观察者时 |h| 与 √(5/4π)|h₂₂| 相差 < 2%（高阶模态）。

NR 对 Peters 四极演化的比较（本数据，`nrQuadrupoleChirpComparison`，Kepler 关系 a = (M/Ω²)^{1/3}，该关系在高阶 PN 是规范相关的，所以只作诊断）：

| t | x = (MΩ)^{2/3} | dΩ/dt（NR / Peters） |
| --- | --- | --- |
| 450 M | 0.068 | 1.07 |
| 1500 M | 0.075 | 1.09 |
| 3200 M | 0.105 | 1.22 |

从 t = 450 M 的 Ω 出发，Peters 圆轨道 a→0 的合并时间为 3643 M，NR 到峰值为 3243 M（Peters 偏长 12%：自旋轨道项和最后几圈的 PN 加速没有被四极公式计入）。
这给出 `evolveBinary` 与 NR 回放在量上的差距，二者不能互相当作对方。

全数据的 m<0 对称性偏差（相对各模态自身最大值）：(2,1) 2.0×10⁻³、(2,2) 1.3×10⁻⁴、(3,1) 1.3×10⁻²、(3,2) 3.5×10⁻⁴、(3,3) 1.2×10⁻³、(4,1) 7.9×10⁻⁴、(4,2) 4.2×10⁻³、(4,3) 1.2×10⁻³、(4,4) 5.5×10⁻⁴。
所以 `expandEquatorialSymmetry` 对本系统（自旋垂直分量约 10⁻⁸）可用，但小模态有 10⁻³–10⁻² 的残差，不能当作精确恒等。

## 限制与未覆盖

- 只实现应变 h（自旋权重 −2）。不读 Ψ₄ 或 news，也没有 fixed-frequency integration；Ψ₄ 数据需要先转成 h。
- 没有 HDF5 读取。SXS 压缩格式要用 `sxs` Python 包转成 JSON 或逐模态文本；仓库里没有跑过其他目录（RIT、Georgia Tech、CCE）的格式。ASCII 导入只假设三列（t、Re、Im 或 t、振幅、相位），共用同一时间网格。
- Boyle 等 2019 指出现行 SXS 文件的虚部与 NINJA 格式（其文献 [126]）相差一个负号，且旧目录版本的应变整体差一个符号。`conjugate: true` 可取反虚部，但本仓库没有拿真实 NINJA 或旧版文件对照过，整体符号差也未提供选项。
- 数据假定为渐近外推或 CCE 的无限远应变。对未外推的有限半径数据，本模块只做同样的数学，物理上不成立。
- 方位角零点依赖数据框架；没有把观察方向对准某个固定的天空方位或探测器。不含天线响应、红移（`totalMass` 须是探测器系质量，宇宙学红移由调用方处理）、噪声或探测器带宽。
- `nrRadiatedQuantities` 只计入所给模态与窗口：缺失模态、杂质、窗口之前的旋近都会使结果偏小。`nrRemnantFromBalance` 是守恒估计，不是对新系统的预测。
- 对称性展开只对非进动系统成立。进动系统须提供全部 m 模态（本节选不够）。
- 6 点局部 Lagrange 在 ωΔt ≲ 0.5 时可靠。节选的节点取自原始数据，在 Python 中用同一 6 点公式、以原始节点为真值测得：(2,2) 在节点之间相对局部振幅的最大误差 1.0×10⁻⁴（平均 2×10⁻⁵）；
  (4,4) 最大 0.6%，(3,2) 最大 1.8%，(2,1) 最大 2.5%（出现在振幅接近零的位置，平均误差 2×10⁻⁴–1.4×10⁻³），因为这些模态的网格相对其频率更稀。
  隔点丢弃（ωΔt ≈ 0.9）时 (2,2) 误差上升到约 1.6%（测试断言 < 3%）。能量与角动量主要由 (2,2) 决定，所以对上表影响小。
- ℓ ≤ 20，ℓ 越高阶的谐函数用交错和，精度逐步下降（ℓ ≤ 8 经测试在 10⁻¹² 内）。
- GW150914 数量级核对只用到总质量 65 M☉、距离 410 Mpc 的缩放，得到的峰应变在 10⁻²¹ 量级。这是数量级检验，不是对 GW150914 事件的拟合：0305 的元数据引用 Lovelace 等 2016（GW150914 的目标模拟论文），但 q = 1.22、χ 取值与事件后验并不等同，这里没有核对过它与该论文模拟列表的对应关系。
- 本节选只是测试与演示用，不是完整的 0305 波形。需要完整数据时按上面的方法从 Zenodo 取原文件。
