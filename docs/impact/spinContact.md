# 三维自旋球体接触

`src/physics/impact/spinContact.ts` 是自包含的全 3D 自旋球体接触层，补足 `debrisContacts` 只能绕深度轴转一个标量、
只处理 xy 面内长椭球的限制。每个球体有任意方向的三轴角速度 `(wx, wy, wz)`，接触会同时交换三个分量。
不依赖 DOM、React、数据库，也不依赖 `debrisContacts`；符号带 `spin` 前缀，不与它重名。长度、时间、质量由调用方统一。
这是示意性的游戏物理：恢复系数、摩擦、滚动阻力是模型选择，不是实测值，不是科学模拟。

测试：`tests/unit/impact-spinContact.test.ts`，`rtk bun test tests/unit/impact-spinContact.test.ts`（10 项，对应下面 10 条）。
所有操作均保留输入，支持冻结对象。从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入 `spinContact`。

## 十项能力

1. **三维自旋球体状态与惯量**
   - API：`SpinBody`（`wx/wy/wz`、可选 `q` 朝向四元数、`inertiaFactor`、`pinned`）、`spinInertia`、`spinEnergy`
     （平动与转动分开）、`integrateSpinOrientation`、`rotateBySpinOrientation`。
   - 证据：测试 1 对 `I=k·m·r²`、有效范围 `(0, 2/3]`、平动 9 / 转动 3.6 的手算值，以及绕 z 转 π/2 把 x 轴转到 y 轴。
   - 假设：实心球各向同性惯量，所以无外力矩时角速度在世界系恒定，自由自转可以精确积分。
   - 限制：只有球；`inertiaFactor` 超出范围或质量、半径非正的物体被当作不合格。

2. **扫掠球 TOI（首次接触时刻）**
   - API：`sweptSphereTOI(a, b, dt)` 返回 `{time, normal, point, closingSpeed, overlapping}`。
   - 解法：相对运动 `|d+u·t|=r1+r2` 的闭式较小根，用 `c/(−b+√disc)` 形式避免相消。起始已重叠且在靠近则 `time=0`。
   - 证据：测试 2——正碰 `t=4` 的手算值；60 组 3D 斜向轨迹与细扫加二分对照（命中数大于 5，`|dist−R|<1e-9`）；
     擦边、远离、超出 `dt` 返回 null；1000 单位速度的小球一步穿过 pinned 球，步末位置不重叠，扫掠仍在 `t=0.0044` 命中。
   - 假设：质心匀速直线运动；自旋不改变质心轨迹。
   - 限制：接近速度小于相对速度的 `1e-9` 倍的擦边和静止接触不算事件。

3. **含自旋的接触点速度**
   - API：`contactPointVelocity(body, point)`＝`v + ω×(point−x)`；`contactVelocities(a, b)` 给出法向、接触点、
     相对速度、法向分量、切向滑移向量与滑移速度。
   - 证据：测试 3——单轴 `(0,−3,0)` 手算值，3 轴自旋 `(−1.3,−5,2)` 手算值，并且与两侧表面点速度之差一致。
   - 假设：杠杆臂取 `±r·n`（球面点）。
   - 限制：只读诊断，不改状态。

4. **法向恢复**
   - API：`spinRestitution(speed, e, restSpeed)`，选项 `restitution`（默认 0.5）、`restSpeed`（默认 `1e-3·(r1+r2)`）。
   - 曲线：`speed ≤ restSpeed` 时为 0，之后 `e·(1−(restSpeed/speed)²)`，在下界连续、随速度单调、趋于 `e`。
   - 证据：测试 4——法向冲量 1.5、相对分离速度 `e·v`、法向损耗 `½μ_red·v²(1−e²)=0.75`、慢接触完全非弹性、
     曲线连续与单调、不等质量动量守恒；分离、远离、同 id 返回 null。
   - 假设：球的法向冲量过两球心，所以不产生力矩。
   - 限制：`e` 是模型值，限制在 0..1。

5. **库仑 stick/slip 切向摩擦**
   - API：`resolveSpinPair(a, b, options)` 的 `report.friction`（`mode: 'none'|'stick'|'slip'`、冲量、滑移速度、方向）；
     选项 `staticFriction`（0.6）、`kineticFriction`（0.4，不超过静摩擦）。
   - 解法：真 3D 切向有效质量 `Kt=1/m1+1/m2+r1²/I1+r2²/I2`；停住所需冲量 `slip/Kt` 落在 `μs·jn` 内为 stick，
     否则 slip，取 `μk·jn`，方向与滑移相反，落在切平面内任意方向。
   - 证据：测试 5——`Kt=7` 的手算值；stick 后接触点滑移小于 1e-12；slip 冲量等于 `0.4·jn` 且滑移降 `7·jt`；
     3 轴斜向滑移的方向向量和降幅逐分量吻合；动量及绕任意原点角动量守恒；动摩擦被截到静摩擦。
   - 限制：一次接触内只做一次摩擦求解，不做迭代；没有各向异性摩擦。

6. **滚动与扭转阻力（可行部分）**
   - API：`report.rollingImpulse`、`report.twistingImpulse`；选项 `rollingResistance`、`twistingResistance`（均 0.02）。
   - 模型：相对自旋分解为沿法向（扭转）与垂直法向（滚动）两部分，各施加等大反向力矩，上限 `μ·jn·r_eff`
     （`r_eff=r1·r2/(r1+r2)`），不会越过零相对自旋；pinned 对方吸收相对自旋。
   - 证据：测试 6——上限情形相对自旋降 `5·cap`，大上限时恰为 0；3 轴自旋下绕任意原点角动量与线动量守恒；pinned 大球上自旋被阻尼。
   - 限制：这是冲击式力偶模型，不是持续滚动接触；没有支撑面、重力和纯滚动的稳态（见缺口）。

7. **任意三轴角动量与守恒诊断**
   - API：`spinAngularMomentum(bodies, origin)`＝`Σ m(x−o)×v + Iω`（三轴），`spinLinearMomentum`；
     `spinCoincidentDirection(idA, idB)`；球体自旋对任意轴都成立。
   - 证据：测试 7——30 组随机 5 体、3 轴自旋，经历多次事件（共 20 次以上），绕 `[0,0,0]` 与 `[2,−3,5]` 的角动量相对误差小于 1e-9，
     线动量一致；自由球体 `ω` 不变，朝向与 Rodrigues 旋转公式一致，一步与两个半步结果相同，输入朝向数组不被改动。
   - 假设：球体惯量各向同性。

8. **能量预算**
   - API：`SpinContactReport.loss`（`normal/friction/rolling/total`，由每阶段前后能量差得到）、`SpinStepResult.budget`
     （`before/after/loss/separation`）。
   - 恒等式：`after = before − loss.total + separation`，其中 `separation` 是初始重叠分离时把轨道角动量退还给自旋所引起的能量变化，带符号。
   - 证据：测试 8——20 组含初始重叠的 6 体，每个阶段损耗 ≥ −1e-12，三项之和等于总损耗，预算在 1e-8 内闭合；
     `e=1`、无摩擦的接触总损耗为 0，平动加转动能量不变；摩擦把平动转成自旋并产生损耗。
   - 限制：只统计事件里的耗散；分离量是带符号的，可能为正。

9. **连续步进**
   - API：`stepSpinContacts(bodies, dt, options)` 返回 `{bodies, events, truncated, skipped, budget}`；选项 `maxEvents`（4096）、`separate`（true）。
   - 流程：找最早 TOI，所有物体（质心线性、朝向精确转动）推进到该时刻，解接触，重复直到用完 `dt`；
     并列时取较低 id 对；事件上限用尽时标记 `truncated` 并把剩余时间自由推进。
   - 证据：测试 9——两个 pinned 球之间弹跳 3 次，时间 0.5、2.5、6.5、终点 5.4375；一步与两个半步结果在 1e-9 内相同；
     `maxEvents:1` 截断；三球链按 `(1,2)@2`、`(2,3)@4` 传递，末球得到速度 1；输入冻结且数组倒序的结果相同；
     `dt` 为 0、负、NaN、Infinity 时不变。
   - 限制：每次事件扫描 O(n²)，最多 `SPIN_MAX_BODIES=256` 个物体（最低 id）；同一时刻的多接触按事件逐个处理，没有联立求解。

10. **重叠分离、资格过滤与最小写回**
    - API：`separateSpinOverlaps(bodies)` 返回 `{bodies, energyChange}`。
    - 行为：重叠对沿球心连线绕质心分开，pinned 不动，改变的轨道角动量等量退还两侧自旋；球心重合时方向由 id 对决定，与数组顺序无关。
      非有限、质量或半径非正、重复 id、超出上限的物体原样通过，并列入 `skipped`。可选字段（`z`、`vz`、`wx/wy/wz`、`q`）
      只在原本存在或被接触改变时写回。
    - 证据：测试 10——质心不变、绕原点角动量守恒、分开后球心距恰为 `r1+r2`；pinned 不动、自由球被推开全部重叠；
      `[7,8]` 与 `[8,7]` 顺序结果一致；2D 输入碰撞后不出现 `z/vz/wx/wy/wz/q`；偏心撞击只写 `wz`。
    - 限制：分离最多 8 轮，密集堆叠不保证完全消除重叠；pinned 参与时不做角动量退还。

## 假设与限制汇总

- 脉冲式、逐事件顺序求解；没有静止接触、持续滚动、重力、支撑面和联立多接触（堆叠、牛顿摆同时碰撞）。
- 杠杆臂取球半径，接触点在重叠区中点仅用于报告。
- pinned 物体静止且不转，不写回；运动学（带速度的）边界尚未支持。
- 所有系数（`restitution`、摩擦、滚动与扭转阻力）是模型选择。

## 验证限制

- 没有与 `debrisContacts` 的数值对照：二者模型不同（椭球对球、单轴对三轴），退化到单轴自旋的球体可以做一致性核对，尚未做。
- 没有跨设备或大规模性能测量；O(n²) 事件扫描，没有宽相。
- 没有持续滚动稳态、静止堆叠的支撑与睡眠判定。
