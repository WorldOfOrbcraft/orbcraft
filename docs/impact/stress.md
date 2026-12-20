# 撞击应力与方向疲劳

位置：`src/physics/impact/stress.ts`、`src/physics/impact/fractureMemory.ts`。测试：`tests/unit/impact-stress.test.ts`（35 项通过）。
两个文件不依赖 DOM、渲染器、数据库或游戏状态，输入不被修改，结果是纯数据。

## 假设与适用界限

- 这是**示意模拟**，不是科学数据，也未对任何材料标定。脉冲 `[.5,1,.55,.12]`、屈服 `.32`、塑性 `.24`、
  损伤 `.36`、强度散布 ±14%、记忆常数 `.06 / .22 / 1.8` 都是无量纲取值。
- 晶格坐标以体半径为单位（半径 = 1），接触点固定在 `(1,0,0)`；轴对齐立方晶格，间距由数据自动取最小真实间隔。
  非有限坐标的格点不承载、不连键、不失效。
- 载荷是预设的辐射源，不是状态方程。载荷截断在 ±1e12，`NaN` 载荷按 0，非有限种子按 0。
- 方向疲劳是体固定的六瓣（+x、-x、+y、-y、+z、-z）历史，值在 [0,1]，不是已解析的裂纹网格。
  调用方负责把撞击方向旋入体坐标系。
- 数值默认与 Doomsday 原实现逐位一致（迁移代码未改物理常数），保持与旧存档的碎裂结果相同。

## 保持的命名 API（供体素求解器使用）

`solveStress`、`stressDamage`、`stressStats`、`resetStressStats`、`validScars`、`footprint`、`localDamage`、
`scarAfterStrike`、`accretedScars`、类型 `Scars`。

## 十项可复用能力

1. **【迁移】晶格应力求解** — `solveStress(cells, load, seed, steps?)`。迟滞压缩脉冲加载标量弹簧晶格，
   弹簧屈服、累积塑性应变并不可逆软化，返回 `failed / peak / plastic / damage / failedAt / duration`。
   证据：「elastic loads…」「strong loads…」「different material seeds…」及 `n=7/11/15` 系列（损失质量随载荷单调、与解析失效体积偏差 < 0.04）；测试 8 覆盖非有限载荷与种子。
2. **【迁移】整数晶格索引与键合** — 内部 `Sites` 开放寻址哈希，只连面邻居，与输入顺序无关，浮点噪声（1e-12）不改键合。
   证据：测试 1（与 O(n²) 暴力参考逐位一致）、测试 2。
3. **【迁移】唤醒调度与断键出队** — 弹簧和格点在脉冲到达前休眠，断裂弹簧离开工作列表，固定求和顺序保证可复现。
   证据：测试 6、7（访问量低于全量 70%，且与暴力参考逐位一致）。
4. **【迁移】几何缓存与过期检测** — 按数组身份、内容指纹和最多 8 份共享几何复用，原地改动的晶格自动重读，
   各接触之间不共享损伤。符号：`stressStats.{builds,identityHits,sharedHits,stale}`。证据：测试 4、5。
5. **【迁移】结果记忆与私有副本** — 每个几何保留最近 4 个解（按载荷、种子、步数），命中时返回副本，调用方改写不污染缓存。
   符号：`stressStats.{solves,memoHits}`。证据：测试 10。
6. **【迁移】裂纹前沿时序** — `failedAt` 记录每个格点首次失效的子步，`steps` 截断得到前沿快照，截断结果是完整历史的前缀。
   证据：测试 9，以及「a contact pulse starts near the impact face」（接触面先失效、背面稍后）。
7. **【迁移】六瓣方向足迹与局部损伤** — `footprint(n, spinAngle, sign)` 用方向余弦平方在八分体间连续插值，
   `localDamage(scars, weights)` 取加权损伤；旋转随地壳、两极可区分。证据：「a scar rotates with the crust」测试。
8. **【迁移】疲劳累积与吸积稀释** — `scarAfterStrike(scars, weights, load, lostShare)`：低于屈服不留伤，
   指数饱和，挖掘质量份额额外加剂量，历史不被改写；`accretedScars(host, infall)` 按质量稀释并保留宿主轴向，
   `validScars` 校验存档。证据：「cyclic loading saturates」「fallback averages infall」「scar validation」测试。
9. **【新增】接触点任意化与结果摘要** — `solveStressAt(cells, contact, load, seed, steps?)` 在副本上平移晶格，
   使接触点可在晶格坐标系任意位置；`summarizeStress(solution)` 给出失效比例、断键数、平均键损伤、峰值、最晚失效步；
   `failedBy(solution, step)` 取某步已失效掩码。证据：测试 11、12。
10. **【新增】疲劳流水线与清理工具** — `strikeScars`（足迹 + 累积一步完成）、`healScars`（向零弛豫，全零回到 `undefined`）、
    `normalizeScars`（不可信输入钳制到 [0,1]）、`meanScar`、`weakestFace`；并有 `materialStrength(index, seed)`
    暴露确定性强度散布、`clearStressCache()` 释放几何与记忆。证据：测试 13 与「strike, heal and inspect scars」测试。

## 未覆盖

voxelImpact 已调用晶格求解和方向损伤。依赖游戏沙盒存档的用例保留在下游。
`solveStressAt` 只平移接触点，不改变各向同性的脉冲形状，也不支持非立方晶格。
