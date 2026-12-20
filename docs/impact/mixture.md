# 机械平衡混合物状态方程

位置：`src/physics/impact/mixture.ts`。测试：`tests/unit/impact-mixture.test.ts`（18 项通过）。
模块只依赖同目录的 `eos.ts`，不引入 DOM、渲染、数据库或游戏代码，不改写输入，不内置任何材料。
由父入口 `@dajiaohuang/orbcraft/physics/impact-continuum` 以命名空间 `mixture` 导出。

## 约定

- 单位全为 SI：密度 kg/m³，压强 Pa，比内能 J/kg，声速 m/s，声阻抗 Pa·s/m。
- 混合物由若干相组成。每相是 `eos.ts` 的 `ideal` 或 `stiffened` 方程（`p = (γ−1)ρ_k u_k − γp∞`，`c_k² = γ(p+p∞)/ρ_k`）加质量分数 `Y_k`。
  `mieGruneisen` 相被拒绝：它的压强方程不再是单调有理函数，平衡根没有唯一性保证。
- 机械平衡：所有相共用一个压强 `p`。混合物量为 `1/ρ = ΣY_k/ρ_k`，`u = ΣY_k u_k`，体积分数 `α_k = Y_k ρ/ρ_k`，`Σα_k = 1`。
- 只有机械平衡不能决定混合物能量在各相之间如何分配。两个闭合都**显式要求调用者给出**额外信息（各相比能，或各相体积分数），
  模块不猜测、不内置分配规则。
- `Y_k = 0` 的相不携带质量，不出现在 `MixtureState.phases` 中，它的密度和能量输入被忽略（可为 NaN）。
- 越界状态抛出 `RangeError`，不夹取。质量分数和体积分数之和的容差为 `1e-9`，不重新归一。
- **适用界限**：科学数据、作者设定和示意模拟分开。模块只是关系式接口，不含任何材料数据。
  测试里的 γ、p∞ 是为检验代数而取的合成数，**不是任何真实材料的数据**。

## 十项能力

1. **混合物描述与校验** — `validateMixture`、`isMixture`、`withMassFractions`，类型 `MixtureSpec`、`MixturePhase`、`MixtureEOS`。
   纯 JSON。`validateMixture` 返回规范化的新对象（丢弃未知字段，每相的 EOS 由 `validateEOS` 重建），不修改冻结输入。
   证据：冻结输入不被改写，JSON 往返恒等，14 类坏输入（空相、和不为 1、分数越界、NaN、γ≤1、p∞<0、Mie–Grüneisen、名称非字符串、缺 EOS）均抛 `RangeError`，
   和偏差 5e-10 时放行且不缩放。限制：只有 `ideal` 与 `stiffened`；和的容差是固定的 1e-9。
2. **由质量求质量分数** — `massFractionsFromMasses(masses)`。`Y_k = m_k/Σm`，与尺度无关。
   证据：手算值、5e-9 尺度不变、零质量相、总和 1 的舍入；空数组、全零、负值、NaN、无穷抛出。限制：只做归一，不检查单位。
3. **质量分数与体积分数互换** — `volumeFractionsFromMass`、`massFractionsFromVolume`。
   `α_k = (Y_k/ρ_k)/Σ(Y_j/ρ_j)` 及其逆。证据：手算值（相对误差 1e-14）、往返 1e-13、零分数相忽略其密度（可为 NaN）；非正密度、长度不符、负分数抛出。
   限制：相密度由调用者给出，函数不检查它是否满足某个 EOS。
4. **混合物密度与能量** — `mixtureDensity`（调和质量平均）、`mixtureEnergy`（算术质量平均）。
   证据：50/50 的 1000 与 1 kg/m³ 给出 `1/(5e-4+0.5)`；单相恒等；零质量相的密度或能量被忽略；非正密度、全零分数、长度不符抛出。
   限制：纯算术，不检验压强是否相等。
5. **压强平衡闭合与审计** — `equilibratePressure(spec, ρ, u_k[])`、`auditMixtureState(spec, state, tol)`。
   给定混合物密度与各相比能，解 `ΣY_k(γ_k−1)u_k/(p+γ_k p∞,k) = 1/ρ`。左端在 `p > max(−γ_k p∞,k)` 上严格递减且为凸，根唯一。
   用牛顿步加二分保护，括号 `[pL, pL + ρΣY_k(γ_k−1)u_k]` 是精确上下界，收敛到数个 ulp。
   审计检查相集合、共同压强、`Σα=1`、`ρΣY/ρ_k=1`、`u=ΣY_k u_k`、`ΣY=1`，返回各残差与原因列表，仅对坏 spec 抛出。
   证据：400 个随机 2–3 相混合物（含 1e-9 的微量相、含拉伸态）由独立手写 EOS 构造后恢复压强，相对误差 ≤ 1e-9，相密度 ≤ 1e-8，审计全通过；
   同 γ 同 p∞ 的两相与闭式 `p = ρ(γ−1)Σ Y_k u_k − γp∞` 一致（1e-13）；压强随密度和能量单调升；
   微量气体（质量分数 1e-9）下稳定收敛；篡改状态时审计逐条给出原因。
   限制：需要各相比能（外部闭合）；`p+p∞ ≤ 0` 的解声速为虚数，抛出而不夹取；各相比能必须为正。
6. **体积分数闭合的正算** — `stateFromVolumeFractions(spec, ρ, p, α[])`。
   `ρ_k = Y_kρ/α_k`，`u_k = (p+γp∞)/((γ−1)ρ_k)`。`α_k > 0` 当且仅当 `Y_k > 0`。
   证据：状态通过审计，各相压强回算等于 `p`（1e-12），相声速与 `evaluateEOS` 一致；
   把该状态的各相比能交给第 5 项，恢复同一压强（1e-10）和同一体积分数。这是两种闭合之间的交叉校验。
   体积分数和不为 1、支撑集不一致、长度不符、非正密度、`p+p∞<0` 都抛出。限制：体积分数由调用者给出，不演化。
7. **热力学反算（固定体积分数）** — `pressureFromEnergyVolume(spec, ρ, u, α[])`。
   闭式 `p = (ρu − Σα_kγ_kp∞,k/(γ_k−1)) / Σ(α_k/(γ_k−1))`，即混合物 stiffened-gas 形式，再用第 6 项构造完整状态。
   证据：与第 6 项在五个压强（含 1e3 Pa 与 4e9 Pa）上往返，压强相对误差 1e-9，能量 1e-12；与手写闭式一致（1e-14）；
   压强对能量线性（等间距三点）；纯 stiffened 混合物的拉伸态 `−p∞ < p < 0` 往返成功；能量低于刚度偏移时抛出。
   限制：只对固定 `α_k` 成立，不是 `(ρ,u)` 的完整热力学反算；`(ρ,u)` 单独不能决定压强，见约定。
8. **混合声速** — `woodSoundSpeed(state)`、`frozenSoundSpeed(state)`。
   Wood：`1/(ρc²) = Σα_k/(ρ_k c_k²)`，压强瞬时松弛、各相等熵、无热和质量交换。
   冻结：`c² = ΣY_k c_k²`，体积分数保持不变。Reuss ≤ Voigt，故 Wood ≤ 冻结。
   证据：stiffened 相下 Wood 的闭式 `Σα_k/(γ_k(p+p∞,k))`（1e-12）；
   与各相沿 `(p+p∞)ρ^−γ=常数` 等熵线的混合密度中心差分比较（相对误差 1e-7）；200 个随机三相状态里 Wood ≤ 冻结，且不超过最快相声速；
   气液混合物（质量分数 0.999/0.001，ρ=1000 与 1 kg/m³）的 Wood 声速低于两个相各自的声速；两个相同相与单相逐位一致（1e-13）。
   限制：不含热平衡版本、相变、阻尼和频散；两个声速是两个极限，不是任意频率下的色散关系。
9. **声学混合物与界面** — `acousticMixture(state)`、`acousticInterface(Z1, Z2)`。
   返回密度、两种声速、阻抗 `ρc`、Wood 体模量 `ρc_w²`、比值 `c_w/c_f`；界面给出正入射平面波的压强反射 `(Z2−Z1)/(Z2+Z1)`、压强透射 `2Z2/(Z1+Z2)` 和强度透射 `4Z1Z2/(Z1+Z2)²`。
   证据：恒等式 `ρc`、`ρc²`、`T=1+R`、`T_I=1−R²`、反向界面反射反号，阻抗匹配时 `R=0`、`T=1`；轻混合物进入致密相时 `R > 0.9`；非正或非有限阻抗抛出。
   限制：线性、平面、正入射、无吸收；不是时域波传播求解器。
10. **纯相极限** — `pureLimit(spec, index, ρ, u)`。把全部质量给第 `index` 相，走完整混合物路径，与直接调用 `evaluateEOS` 对照，返回压强误差、Wood 误差与冻结误差。
    证据：三相各自的四组状态，三个误差均 ≤ 1e-13，且体积分数为 1，只含该相；其他相的能量不被读取（传 NaN）；
    微量气体（质量分数 1e-4 到 1e-9）下，固定混合物密度与两相比能，压强偏差除以致密相体模量随质量分数递减且小于 `1000ε`（一阶），
    Wood 声速偏差同样单调递减并在 1e-9 时小于 1e-3（气体柔度约为致密相的 200 倍，所以声速收敛比压强慢）；
    `Y_k=0` 的相不出现在状态中，路径精确。限制：只验证与自身 EOS 的一致性，不验证任何材料。

## 用法

```ts
import {mixture} from '@dajiaohuang/orbcraft/physics/impact-continuum'

const spec = mixture.validateMixture({phases: [
  {name: 'A', eos: {kind: 'stiffened', gamma: 4, pInfPa: 2e8}, massFraction: 0.999},
  {name: 'B', eos: {kind: 'ideal', gamma: 1.4}, massFraction: 0.001},
]})
const state = mixture.equilibratePressure(spec, 1000, [3e5, 2e5])   // ρ 与各相比能由调用者给出
const audit = mixture.auditMixtureState(spec, state)
const acoustic = mixture.acousticMixture(state)
```

## 范围说明

- 不含热平衡闭合、相变、质量交换、表面张力、强度、孔隙或辐射；这些在 `phase.ts`、`porosity.ts`、`plasticity.ts` 等模块里分开处理。
- 没有来自任何材料的数据，也没有与实验对照。证据全部来自代数恒等式、独立构造的往返和极限行为。
- 测试在 Bun 下运行，未测量性能。类型检查与构建由调用方的 `bun run check` 负责，本次未运行。
