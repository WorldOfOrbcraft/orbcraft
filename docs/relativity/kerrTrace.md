# Kerr 测地线积分器

`src/physics/relativity/kerrTrace.ts`：真空 Kerr 时空里一般（含倾斜、非赤道）类光与类时测地线的自适应数值积分。
几何单位 G = c = M = 1，坐标是 Boyer–Lindquist (t, r, θ, φ)，θ 为自旋轴 +z 起算的余纬。
长度单位 M 等同于 `kerr.ts` 的 `Rg = GM/c²`，时间单位 M 等同于 `timeS`，所以 `kerrScales(m)` 可直接换算成 SI。
核心不依赖 React、数据库或地球数据集。输入对象不会被修改。

这是对精确 Kerr 测地线的数值求解，适用于孤立黑洞的试验粒子与光子。它不含吸积物质、自引力、辐射反作用或偏振传输；
盘面相交与红移由调用方根据样本里的协变动量和位置自行完成（该模块只提供样本与事件）。

## API

```ts
traceKerr(input: KerrTraceInput): KerrTraceResult
```

| 输入 | 含义 |
| --- | --- |
| `spin` | a/M ∈ [0, 1]；自旋轴 +z，逆行轨道用 `angularMomentum < 0` 表示 |
| `radius`, `thetaRad` | 初始 r（须大于停止半径）与余纬 θ ∈ (0, π) |
| `energy`, `angularMomentum`, `carter` | E = −p_t，L = p_φ，Carter 常数 Q（θ 运动那一个，非 K） |
| `kind` | `'null'`（μ = 0，E 的量纲任选）或 `'timelike'`（μ = 1，E 为比能） |
| `interval` | 数字（Mino 时间上限）或 `{mino?, affine?, time?}`，先到者停 |
| `phi?`, `time?` | 初始方位角与坐标时间，默认 0 |
| `radialDirection?`, `polarDirection?` | 初始 dr/dλ、dθ/dλ 的符号，默认向内（−1）与向南（+1）；在转折点无关 |
| `onSample?`, `record?` | 样本回调；是否在结果里保存全部样本 |
| `tolerance?` | `{relative = 1e-11, absolute = 1e-13}` |
| `initialStep?`, `maxStep?`, `maxThetaStep = 0.2` | 步长控制；`maxStep` 同时决定回调的采样密度 |
| `horizonMargin = 1e-6`, `escapeRadius = 1e4`, `axisSine = 1e-6` | 停止条件 |
| `stopAfterEquatorCrossings?` | 经过赤道面指定次数后停止 |
| `invariantTolerance = 1e-6`, `maxSteps = 1e6` | 不变量漂移与步数保护（`Infinity` 关闭前者） |

结果 `KerrTraceResult`：`stop`、`final`、`samples?`、`steps`、`rejectedSteps`、`evaluations`、`equatorCrossings`、`maxInvariants`、`constants`。
`stop` 取值：`interval`、`horizon`、`escape`、`axis`、`equator-crossings`、`callback`、`max-steps`、`invariant-drift`、`step-underflow`。
初始数据非法或落在禁区（R < 0、Θ < 0、非未来指向、半径在停止半径内等）抛 `RangeError`，物理结局只通过 `stop` 报告。

### 样本与回调（盘面传递用）

`onSample(sample)` 在起点、每个被接受的步、每次赤道面穿越（`event: 'equator'`）和终点调用，返回 `false` 即停止（`stop: 'callback'`）。
传入的对象会被复用，需要保留就复制，或设 `record`。样本字段：

- `mino`、`affine`、`time`、`r`、`theta`、`phi`、`polarOffset`（θ − π/2，在赤道附近分辨率远高于 θ 本身；`position[2] = −r·sin(polarOffset)`）；
- Mino 导数 `dr`、`dtheta`、`dt`、`dphi`；
- 协变动量 `momentum = [p_t, p_r, p_θ, p_φ] = [−E, (dr/dλ)/Δ, dθ/dλ, L]`，可直接与盘物质四速度缩并得红移因子；
- `position`：扁球 Cartesian（√(r²+a²) sinθ cosφ, √(r²+a²) sinθ sinφ, r cosθ）；
- `equatorCrossings`、`step`、`invariants`。

赤道穿越点由单步 RK 的 Illinois 搜索定位到约 4 ulp，`theta` 与 π/2 的偏差在 1e-11 以内，因此盘面（赤道面或其高度已知的薄盘）相交可直接用 `equator` 事件。
同样的方法给出视界边缘、逃逸半径、轴、仿射参数与坐标时间上限的精确落点。

附带导出：`kerrRadialPotential`、`kerrPolarPotential`（R(r)、Θ(θ)）和 `kerrSphericalPhotonConstants(spin, r)`（球面光子轨道的 ξ = L/E 与 η = Q/E²，需要 a > 0）。

## 方程与算法

令 Σ = r² + a²cos²θ，Δ = r² − 2r + a²，P = E(r²+a²) − aL，K = μ²r² + (L − aE)² + Q，Mino 时间 dλ = dτ/Σ：

- (dr/dλ)² = R = P² − ΔK
- (dθ/dλ)² = Θ = Q − cos²θ[a²(μ² − E²) + L²/sin²θ]
- dφ/dλ = L/sin²θ − aE + aP/Δ，dt/dλ = a(L − aE sin²θ) + (r²+a²)P/Δ，dτ/dλ = Σ

一阶形式在转折点处改号，所以积分的是等价的二阶系统 d²r/dλ² = R′(r)/2、d²θ/dλ² = Θ′(θ)/2，并与 t、φ、τ 一起推进，转折点不需要特殊处理。
θ 以赤道偏移 δ = θ − π/2 储存，避免近赤道运动被 π/2 附近浮点间距（2e-16）吞掉。
步进器为 Dormand–Prince 5(4)（FSAL），步长控制取安全系数 0.9、放大不超过 5、缩小不低于 0.2，起步步长用 Hairer–Nørsett–Wanner §II.4 的启发式。
单步 |Δθ| 超过 `maxThetaStep` 时拒绝，使每步至多一次赤道穿越。

### 不变量

E、L、Q 是右端项参数，因此不会漂移。可以漂移、也是衡量积分质量的量，在每个样本里按“项的绝对值之和”归一化报告：
`normalization`（g_μν u^μ u^ν + μ²）、`radial`（(dr/dλ)² − R）、`polar`（(dθ/dλ)² − Θ）、`energy`（由度规重算的 p_t + E）、`angularMomentum`（p_φ − L），以及最大值 `max`。
`maxInvariants` 是整个轨迹中的最大值。`invariantTolerance` 超出时以 `invariant-drift` 停止。

## 核验

测试 `tests/unit/relativity-kerrTrace.test.ts` 的参照值与积分器相互独立：

- Schwarzschild 极限：r = 10 圆轨道的 Ω = r^(−3/2)、τ = t√(1 − 3/r)；倾斜圆轨道的共面性、θ ∈ π/2 ± i、赤道穿越间隔恰为半个周期。
- 偏心 Schwarzschild 轨道（p = 10, e = 0.3）：沿第一个径向半周期逐点对照 Cutler–Kennefick–Poisson 的 dφ/dχ = [p/(p − 6 − 2e cosχ)]^{1/2} 求积。
- Kerr 赤道圆轨道（a = 0.9 顺行、逆行，a = 0.5）：E、L、Ω 取自 `kerr.ts` 的闭式。
- 球面光子轨道：R = R′ = 0；r 保持；θ 转折点对应 Θ 的根；赤道穿越的 Mino 间隔等于椭圆型积分的数值求积。
- 一般倾斜 Kerr 类时轨道：用测试自己的度规与 Carter K = p_θ² + (aE sinθ − L/sinθ)² + μ²a²cos²θ 重算，E、L、K、范数保持到 1e-8。
- Schwarzschild 光子散射：r = 200 进出的 Δφ 对照转折点求积分，默认容差下 1e-8，rtol = 1e-13 时约 1e-10；容差变小漂移单调减小。
- 停止条件、回调、仿射参数与坐标时间的精确落点、非法与禁区输入。

文献核对状态（如实）：

- Dormand & Prince, J. Comput. Appl. Math. 6, 19–26 (1980), DOI 10.1016/0771-050X(80)90013-3：书目信息已在多个目录核对。系数表按标准 DP5(4) 写出，并由上面的收敛测试间接验证。
- Carter, Phys. Rev. 174, 1559 (1968)：书目信息已核对（第 1559–1571 页）；R、Θ 与二阶守恒量的形式由独立重算的 K 与度规范数测试验证。
- Cutler, Kennefick & Poisson, Phys. Rev. D 50, 3816 (1994)：书目信息已核对；dφ/dχ 公式以 e → 0 的 2π/√(1 − 6/p) 和 p → ∞ 的牛顿极限自检，并被积分器逐点复现。
- Teo, Gen. Relativ. Gravit. 35, 1909 (2003)：书目信息已核对（NUS 主页与全文 PDF 列出）。ξ、η 的公式没有取到正文逐式对照，由测试直接验证 R = R′ = 0。
- Mino, Phys. Rev. D 67, 084027 (2003)，arXiv:gr-qc/0302075：arXiv 条目确认 Mino 时间 dτ = Σ dλ；未取到期刊页确认卷页号。
- Bardeen 1973（Les Houches，《Black Holes》，第 215 页起）：仅作 Kerr 测地线的一般来源引用，未联网核对原文。
- Hairer, Nørsett & Wanner, *Solving Ordinary Differential Equations I*, §II.4：步长控制与起步步长，仅按标准教材做法实现，未再联网核对。

## 限制

- 坐标：Boyer–Lindquist 在视界处奇异，t 与 φ 在视界处对数发散。积分停在 `horizonMargin`，不穿过视界；黑洞阴影一类用法应在 r₊ + 1e-6 前截断并视为被捕获。极端 χ = 1 允许，但视界退化，积分在其附近很慢。
- 轴：轨道含 L ≠ 0 时永远避开轴；L = 0 的轨道会经过轴，BL 坐标在那里奇异，积分在 sinθ ≤ `axisSine` 时以 `axis` 停止，不做穿轴延拓。
- 初始速度由 R、Θ 的平方根给出。若电位只是舍入量级（≤ 16ε 倍其各项），取 0，否则平方根会把舍入噪声放大成速度；因此对 R′ = 0 的精确圆轨道，E、L 输入的舍入只引起远小于 1e-8 的径向偏移（测试断言 < 1e-8），而不是被噪声放大的振荡。
- 全局误差约为局部容差的 10²–10³ 倍（5 阶方法，见散射测试）。默认 `1e-11` 给出约 1e-9 的相对精度；不稳定轨道（球面光子轨道、不稳定圆轨道）的初始误差按 e^{γλ} 增长，这是物理上的指数敏感性，与步进器无关。
- 赤道穿越检测：每步 |Δθ| ≤ `maxThetaStep`，所以相邻两次穿越不会落在同一步内；但如果竖直振幅小于一步所能分辨的尺度（近赤道且 Q 极小的轨道，θ 在两步之间来回却不在步端点改号），可能漏检。这类轨道应减小 `maxStep`。
- 回调密度等于步数。需要等间隔采样时用 `maxStep`；没有稠密输出插值。
- 时间方向只支持未来指向：初始 dt/dλ ≤ 0（例如 E < 0 的光子在能层外）抛错。没有向 λ < 0 积分的选项。
- `escapeRadius` 的默认 1e4 对类时束缚轨道无影响；对逃逸光线，r → ∞ 在有限 Mino 时间内到达，不要把它设为 ∞。
- 未接入 `relativity.ts` 的聚合导出；需要时由所有者加一行 `export * from './relativity/kerrTrace'`。
