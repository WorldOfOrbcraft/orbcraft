# 旋转自引力 HydroState 的松弛

从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入 `relaxation`。输入是 hydro.ts 的 HydroState，全部使用 SI 单位。所有函数只读输入，返回的数据不与输入共享引用，不使用墙钟和随机数。证据见 [松弛测试](../../tests/unit/impact-relaxation.test.ts)。

约定贯穿十项：转动量一律相对质心、并先扣除质心漂移，即 L = Σ m (x−c)×(v−v_c)，刚体自转 ω = I⁺L（I 的伪逆，没有惯量的轴不携带自转）。阻尼只作用在“既不是漂移也不是刚体自转”的那部分速度上，所以只带走动能，质量、线动量和角动量不变。这里的“收敛”只表示这组粒子在这个光滑长度下满足所列判据，不证明它是一颗物理意义上的行星。

## 十项能力

### 1. 质心系与刚体自转 frameOf

API：`frameOf(state)` 返回 RigidFrame：质量、质心、漂移速度、角动量、3×3 惯量张量、升序主惯量与主轴、自转角速度 ω = I⁺L、自转动能、非刚体动能、平动动能、二阶矩等效球半径 scaleRadiusM，以及重力不为零时的解体角速度 √(GM/R³) 和 breakupFraction。

证据：偏离原点 [5,−3,2]、带漂移 [0.3,0.1,−0.2] 的 64 粒子旋转球，质心、漂移速度和 ω=[0.2,0.1,0.3] 均复原到 1e-12，非刚体动能小于 1e-12；平移到原点后 L 与 ω 不变；点阵转动惯量与 strata 连续体值之比在 0.9 到 1.1 之间；零重力时解体速率为 null，单个粒子惯量为 0、ω 为零；空粒子集与零质量粒子抛出 RangeError。

假设：粒子质量全为正，位置和速度有限。

限制：scaleRadiusM 是与二阶矩相同的均匀球半径，只是尺度，不是表面。解体速率沿用这个半径，对扁椭球只是估计。

### 2. 去除质心与自转 removeFrame

API：`removeFrame(state, {translation?, rotation?})` 返回 {state, removed}。默认只把质心移到原点并停止漂移；`rotation: true` 再扣除 ω×x，使 L 归零。removed 给出被扣除的质心、速度、ω 以及平动能和自转能。

证据：扣除平移后质心与漂移均为 0（1e-12），动能减少量等于 ½M|v_c|²；再扣除自转后 L 小于 1e-11，动能总减少量等于平动能加自转能，剩余非刚体动能不变；只扣自转时位置和漂移保持不变；热能原样保留；输入深度相等。

假设：时间和步数保留，不改粒子质量与材料。

限制：扣除自转不守恒能量，也改变压力与引力的平衡，只用于对照和制备初值，返回值里给出了被取走的能量。无法表示为刚体转动的那部分 L 不会被扣掉。

### 3. 精确角动量的转动注入 spinUp

API：`spinUp(state, {omegaRadS} | {angularMomentumKgM2S})` 必须二选一，返回 {state, before, after, deltaKineticJ}。只替换速度场中的刚体转动部分，漂移和非刚体运动保留。给定 L 时解 ω = I⁺L。

证据：冷球注入 ω=[0.1,−0.2,0.4] 后复原到 1e-13，动能增量等于自转能；把另一个带扰动和漂移的球注入目标 L，三分量复原到 1e-12，非刚体动能和漂移速度不变，动能增量等于自转能之差；两个质点绕连线轴没有惯量，目标 L 沿连线时抛出 RangeError，两个都给、都不给或含 NaN 同样抛出。

假设：转动绕当前质心。

限制：对已有的刚体转动是“替换”不是“叠加”。目标 L 若不能由这个体的刚体转动携带，直接拒绝，不做近似。

### 4. 转动系力残差 forceResiduals

API：`forceResiduals(state, {omegaRadS?})` 返回每个粒子的转动系加速度、模、均方根、最大值、尺度 GM/R²（零重力时为 c²/R）及其相对值。残差 a_rot = a − 2Ω×v_rel − Ω×(Ω×x)，其中 a 是 inspectHydro 的压力、粘性和引力加速度，v_rel 是相对该转动的速度。默认 Ω 取 I⁺L。

证据：两个互相软化的等质量点在解析圆轨道上，相对残差小于 1e-12，且 Ω 复原为 √(2Gm/(d²+h²/4)^{3/2})；速度取圆速度 0.7 倍时残差显著；给出错误的 1.2 倍 Ω 后残差超过圆轨道的一千倍；静止体残差等于直接加速度，并等于 −G m d/(d²+h²/4)^{3/2}；NaN 的 Ω 被拒绝。

假设：Ω 恒定，转轴过质心。

限制：粘性项计入加速度，所以带相对运动的体残差含粘性力。SPH 点阵本身不在力平衡，残差下限由离散误差决定，不会趋于机器精度。

### 5. 位力 virial

API：`virial(state)` 返回相对质心的动能、自转能、热能、势能，引力位力 Σ m x·a_g、压力与粘性位力 Σ m x·a_h、加速度项 2K + Σ m x·a（等于 ½ d²I/dt²）、Σ m|x|²、无量纲失衡 imbalance，以及 2K/|W|。

证据：圆轨道的失衡小于 1e-13，加速度项为 0，压力位力为 0；偏心轨道的加速度项为负，且恒等于 2K 加两个位力；整体平移 [7,−2,1] 后加速度项不变；零重力下相距 1.2 的两个受压粒子，只有压力位力且为正，失衡为 1，2K/|W| 为 null；旋转球的引力位力和势能为负。

假设：势能和引力沿用 hydro.ts 的 h/2 软化，位力用的是同一个软化引力。

限制：压力位力只是自由体上 3∫P dV 的 SPH 近似，不是等式。零重力时失衡的分母改用 2K+|压力位力|，与有引力时不可直接比较。软化势能下的引力位力不等于 W。

### 6. 形状 shape

API：`shape(state)` 由惯量张量求同质量同惯量的均匀椭球：半轴 a≥b≥c、各轴方向、扁率 1−c/a、三轴度 (a²−b²)/(a²−c²)（球为 null）、自转轴与最短轴的夹角（无自转为 null）。

证据：六个质点放在 (±3,0,0)、(0,±2,0)、(0,0,±1) 并绕 z 轴转 30°，半轴复原为 √(5/3)·[3,2,1]，扁率、三轴度和长轴方向都与解析值吻合到 1e-12；自转沿最短轴时夹角为 0，沿与最短轴成 45° 的方向时为 π/4；无自转返回 null；单个粒子抛出 RangeError。

假设：只用二阶矩，物体被当作均匀椭球。

限制：分层或不规则的体只得到等惯量椭球，不得到表面。64 个点阵粒子的球体扁率可达 0.08，这是点阵噪声，小于它的形变无意义。

### 7. Maclaurin 解析参照 maclaurinSpin / maclaurinEccentricity / maclaurinSpheroid

API：`maclaurinSpin(e)` 返回 Ω²/(πGρ)；`maclaurinEccentricity(spin)` 在峰值以下的扁平支上反解；`maclaurinSpheroid({massKg, densityKgM3, gravityConstant, omegaRadS})` 返回偏心率、赤道与极半径、扁率、等体积半径、极向和赤道转动惯量、角动量、自转能，以及是否位于 Jacobi 分岔 e=0.81267 之下的 secularlyStable。常量 MACLAURIN_PEAK_ECCENTRICITY 与 MACLAURIN_JACOBI_ECCENTRICITY 导出。

证据：小 e 极限 8e²/15，在 e=0.02 处级数与闭式连续到 1e-9；峰值处 0.449331，峰两侧更低；Jacobi 分岔处 0.37423；反解对 e∈{0,0.001,0.05,0.3,0.6,0.81,0.92} 往返到 1e-9；均匀地球给出扁率 1/232 一带（228 到 236）；质量、体积、惯量、角动量相互一致，超过最大自转或密度为零时抛出 RangeError。

假设：均匀、不可压缩、刚体自转的流体。

限制：这是尺子，不是目标。可压缩或分层的行星扁率更小，不要把松弛后的粒子集强行拉到它。小于 e=0.02 用两项级数，相对误差约 1e-10；大于等于 0.02 用闭式，误差约 1e-8。

### 8. 保动量阻尼 dampRelative

API：`dampRelative(state, factor, {thermalize?})` 把相对“漂移加刚体自转”的速度乘以 1−factor，返回 {state, removedJ, thermalizedJ}。removedJ 恰为 ½(1−(1−factor)²)Σ m|u|²。`thermalize` 把这份能量按每个粒子自己的相对动能还给它的内能。

证据：factor=0.5 时质心速度、L、ω 在 1e-11 内不变，非刚体动能降到四分之一，动能减少量等于 removedJ，也等于 0.75 倍原非刚体动能；factor=1 后非刚体动能小于 1e-12，自转能不变；factor=0 与输入相等；thermalize 下动能加热能不变，每个粒子内能不减；factor 超出 [0,1] 抛出 RangeError。

假设：阻尼是数值松弛手段，不是物理耗散模型。

限制：默认丢弃动能，总能量不守恒，这笔账由 Ledger 单列。thermalize 改变热状态和压力，松弛的目标因此不同。

### 9. 收敛判据 convergence

API：`convergence(state, criteria?, previous?)` 返回 {converged, checks, residual, virial, frame, shape, relativeMotion}。判据有 residualRms（默认 0.05）、residualMax（默认关）、virialImbalance（默认 0.02）、relativeMotion（非刚体动能除以 max(|W|,U)，默认 1e-4），以及给出上一个形状时的 shapeChange（扁率变化，默认 1e-3）。每条检查带数值、上限和是否通过。

证据：圆轨道通过全部判据，检查名依次为 residualRms、residualMax、virialImbalance、relativeMotion；偏心轨道的失败项含 residualRms；上限取 Infinity 关闭判据；给出前一形状后多出 shapeChange，差异为 0.5 时失败、上限放宽到 1 时通过；未知判据名、负值和 NaN 抛出 RangeError；纯旋转球的 relativeMotion 小于 1e-12，扰动后大于 1e-6。

假设：默认上限是约定，不是物理量。

限制：通过表示满足这几条，不表示达到流体静力平衡。形状判据需要调用方保存上一次的形状。

### 10. 带预算的动力松弛 relax 与账本 ledger

API：`relax(state, options)` 每步执行一次 stepHydro，再用 factor=1−exp(−κdt) 做 dampRelative，`angularMomentum: 'exact'`（默认）每步把 L 重设为初值，`'track'` 只记录漂移。连续 `consecutive` 次检查全部通过则 converged，否则按预算停止并返回原因。预算有 maxSteps、maxTimeS、maxAngularMomentumDrift、maxMomentumDrift、maxEnergyResidual。返回 state、status、reason、steps、timeS、dampedJ、correctedJ、thermalizedJ、初末收敛报告、历史样本和账本。`ledger(before, after, flows)` 单独给出质量、动量、角动量漂移，以及 (终−初)+dampedJ−thermalizedJ−correctedJ 即积分器自身误差。

证据：偏心轨道（d=5，0.7 倍圆速度）松弛后分离度与同一 L 的解析圆轨道相差小于 1%，相对 L 漂移小于 1e-12，动量漂移小于 1e-10，质量不变，能量残差小于 2%，输入深度相等，ledger 重算与结果一致；已收敛的圆轨道 0 步返回；maxSteps=7 在第 7 步以 'maxSteps' 停止；maxTimeS=1 精确停在 1 s；'track' 模式下极小的角动量预算以 maxAngularMomentumDrift 停止且 correctedJ 为 0；扰动旋转球 40 步后 L 与漂移守恒，阻尼运行的非刚体动能低于同一运行不加阻尼，thermalize 的 thermalizedJ 等于 dampedJ；错误选项、没有动力学时间的体和空状态抛出 RangeError。

假设：阻尼率默认 1/t_dyn，步长上限 t_dyn/20，t_dyn = √(R³/(GM))（零重力时用声速）。

限制：时间预算用模拟时间，不用墙钟，因此可复现。每步 O(N²) 引力和一次 structuredClone，粒子数大时昂贵，不适合实时。'exact' 模式每步的修正能量在 correctedJ 中给出，但它掩盖积分器的 L 漂移，需要诊断时用 'track'。松弛从偏心轨道到圆轨道已有解析对照；松弛到 Maclaurin 扁率尚无测试，见下。

## 未覆盖

- 没有把真实粒子行星松弛到旋转平衡并与第 7 项比对的测试，成本是 O(N²) 加数百步，且 SPH 点阵本身不在力平衡。
- 分层、多材料或可压缩行星只有 shape 的等惯量椭球，没有对应解析解。
- 内部带一份 Jacobi 本征分解，与 remnants.ts 中未导出的 eigenSym 重复，待该文件导出后可合并。
- 阻尼松弛不保证单调，只保证 L 与动量，不保证能量下降到全局极小。
