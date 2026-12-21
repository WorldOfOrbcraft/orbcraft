# Kerr 黑洞解析诊断

`src/physics/relativity/kerr.ts`：真空、不带电、稳态旋转黑洞的闭式量，全部用 SI 单位。
它只是精确解的求值，不含数值积分，也不含吸积盘、自力或物质场。
核心不依赖 React、数据库或地球数据集。`G` 和 `c` 均取自 `core/physicalConstants`，光速别名为 `SPEED_OF_LIGHT_M_S = 299 792 458`（SI 精确定义值）。

## 约定

- 质量 `massKg`，无量纲自旋 `spin` = χ = cJ/(GM²)，取 [0, 1]。自旋轴为 +z，自旋的符号不单独表示。
- 轨道方向用 `sense`：`'prograde'`（轨道角动量与黑洞自旋同向）或 `'retrograde'`。
  顺行轨道的 `L`、`Ω` 为正，逆行为负，以 +z 为准。
- 半径是 Boyer–Lindquist 坐标 r，单位米；`Rg = GM/c²`，`timeS = GM/c³`。
- 特定能量 `E/(μc²)` 无量纲，特定角动量单位 m²/s，频率单位 rad/s 与 Hz，周期是无穷远处的坐标时间。

## API

| 函数 | 返回 |
| --- | --- |
| `kerrDomain(m, χ)` | `'subextremal' \| 'extremal' \| 'naked-singularity' \| 'invalid'`，不抛错 |
| `kerrScales(m)` | `{gravitationalRadiusM, timeS}` |
| `kerrBlackHole(m, χ)` | 内外视界、赤道静态极限、视界面积、不可约质量、表面引力、视界角速度、J、a |
| `kerrStaticLimitRadiusM(m, χ, θ = π/2)` | 静态极限（能层外缘）半径 |
| `kerrPhotonOrbitRadiusM(m, χ, sense)` | 赤道圆光子轨道 |
| `kerrMarginallyBoundRadiusM(m, χ, sense)` | 边缘束缚圆轨道（E = 1） |
| `kerrIscoRadiusM(m, χ, sense)` | 最内稳定圆轨道 |
| `kerrCircularOrbit(m, χ, r, sense)` | 赤道圆类时测地线：E、L、Ω、频率、周期、径向本轮频率²、稳定性、是否束缚；r ≤ r_ph 时为 `null` |
| `kerrCharacteristicOrbits(m, χ, sense)` | 三个特征半径、ISCO 处轨道与辐射效率 1 − E_isco |

## 公式

ρ = r/Rg，s = +1 顺行、−1 逆行，D = 1 − 3/ρ + 2sχρ^(−3/2)。

- 视界 r± = Rg(1 ± √(1−χ²))；赤道静态极限 2Rg，一般 θ 处 Rg(1 + √(1−χ²cos²θ))。
- 光子轨道 r_ph = 2Rg{1 + cos[(2/3)·arccos(−sχ)]}。
- 边缘束缚 r_mb = Rg(2 − sχ + 2√(1 − sχ))。
- ISCO：Z₁ = 1 + (1−χ²)^(1/3)[(1+χ)^(1/3) + (1−χ)^(1/3)]，Z₂ = √(3χ² + Z₁²)，
  r_isco = Rg{3 + Z₂ − s√[(3−Z₁)(3+Z₁+2Z₂)]}。它是 ρ² − 6ρ + 8sχ√ρ − 3χ² = 0 的根。
- 圆轨道：Ω = s/(ρ^(3/2) + sχ)·c/Rg，E = (1 − 2/ρ + sχρ^(−3/2))/√D，
  L = s(ρ² − 2sχ√ρ + χ²)/(ρ^(3/2)√D)·Rg·c。
- 径向本轮频率² κ_r² = Ω²(1 − 6/ρ + 8sχρ^(−3/2) − 3χ²/ρ²)，大于 0 为稳定，等于 0 恰在 ISCO。
- 视界面积 4π(r₊²+a²)，不可约质量 M√[(1+√(1−χ²))/2]，表面引力 κ = c²(r₊−r₋)/[2(r₊²+a²)]，视界角速度 Ω_H = c·a/(r₊²+a²)。

## 来源与核验状态

主来源：J. M. Bardeen, W. H. Press, S. A. Teukolsky, 1972, ApJ 178, 347, DOI 10.1086/151796
（<https://adsabs.harvard.edu/pdf/1972ApJ...178..347B>），其 §II 给出上述视界、光子、边缘束缚、ISCO 与圆轨道公式。
代码注释里的公式编号（2.9、2.12–2.16、2.18、2.20–2.22）按印刷版编号写出。

核验状况如实说明：

- 本次联网检索确认了 DOI、期刊信息，也在二手来源核对了光子轨道与边缘束缚公式的形式和符号：
  Abramowicz & Fragile, “Foundations of Black Hole Accretion Disk Theory”（<https://arxiv.org/pdf/1104.5499>）
  与 Abdikamalov 等关于薄盘的综述（<https://arxiv.org/pdf/1108.0396>）。
- 没有取到 BPT 扫描页的正文，所以公式编号是未逐条对照原文的定位，引用前请以印刷版为准。
- 公式正确性靠测试独立保证，不依赖编号：E、L 与由 Ω 和 Boyer–Lindquist 度规推出的值逐点一致，
  dE = Ω dL，ISCO 满足稳定性多项式且是 |L| 的极小点，r_mb 处 E = 1，
  还对照了 Schwarzschild（6、3、4 Rg，E = √(8/9)）、极端 Kerr（顺行 Rg 与 E = 1/√3，逆行 9 Rg 与 E = 5/(3√3)）
  及文献数值（χ = 0.9 顺行 ISCO ≈ 2.3209 Rg，χ = 0.998 时效率约 0.32，Thorne 1974, ApJ 191, 507）。
- 径向本轮频率的闭式是 ISCO 稳定性多项式乘 Ω²，由 BPT 的稳定性条件推出；没有再单独引用本轮频率文献。

## 领域与限制

- χ === 1 才算极端（不加容差）。极端时视界退化（r₊ = r₋ = Rg，κ = 0），顺行 r_ph、r_mb、r_isco 在
  Boyer–Lindquist 坐标里都等于视界半径，但固有距离无限远。此时 `kerrCircularOrbit` 对 r = Rg 返回 `null`，
  `kerrCharacteristicOrbits` 的 `isco` 用 E = 1/√3、L = 2/√3·Rg·c、Ω = c/(2Rg) 的极限值。
- χ → 1 时顺行各半径趋于 Rg，条件数随之恶化，绝对误差约 ε^(1/3)，不是实现缺陷。
- χ > 1 无视界（裸奇点），χ < 0、非有限值或非正质量属无效输入。分类函数 `kerrDomain` 不抛错，其余函数抛 `RangeError`。
- `kerrCircularOrbit` 在 r > r_ph 的任何半径都返回圆测地线；r_ph 与 ISCO 之间的轨道不稳定，r_ph 与 r_mb 之间 E > 1。
- 这是科学解析解，不是示意模拟。适用于孤立黑洞的试验粒子与光子，不含质量比修正、吸积物质自引力和辐射反作用。
