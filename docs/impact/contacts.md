# 非球形碎片接触

`src/physics/impact/debrisContacts.ts` 由 `doomsday/src/engine/debrisContacts.ts` 迁入（只读复制，原文件未改）。
核心不依赖 DOM、React、数据库和 doomsday 的 `Piece`/`planet` 类型：输入是结构类型 `DebrisBody`，
环境自转用标量 `spin`（`angularVelocity` 未设置时使用），长度、速度、质量用调用方的统一单位。
这是示意性的游戏物理（参数 `E_MAX`、`MU_ROLL`、`MU_BOUND`、`ROLL_RES` 是模型选择，不是实测值），不是科学模拟。

测试：`tests/unit/impact-contacts.test.ts`，`rtk bun test tests/unit/impact-contacts.test.ts`。
“迁移”表示逻辑与原文件逐行一致，“新增”表示本次为 orbcraft 加的导出，两者都有对应测试。

## 十项可复用能力

1. **等体积长椭球形状**（迁移 + 新增导出）：`aspect`（1..2）把半径 `r` 的球变成半轴 `a=r·k^(2/3)`、`b=r·k^(-1/3)` 的长椭球。
   符号：`validAspect`、`ASPECT_MIN/MAX`；新增 `debrisAxes`、`debrisInertia`（`I=m(a²+b²)/5`）。
   证据：测试“same axis ratio touches earlier end-on”、“read-only helpers agree with the solver”。
   限制：只有 xy 平面内的长轴方向，深度轴为短轴，不表示面外朝向。
2. **椭球表面接触几何**（迁移 + 新增导出）：沿球心连线求两表面的深度、法线（两表面法线之差，偏离连线过大时回到连线）和接触点，杠杆臂为真实值，所以偏心撞击会让两块碎片旋转。
   符号：新增只读 `debrisContact`（`DebrisContactInfo`），内部 `contact`。证据：端对端与侧向的接触先后测试、“off-centre glancing blow”。
   限制：用球心连线上的支撑函数近似，不是椭球间的精确最近点。
3. **逃逸速度与束缚判定**（迁移 + 新增导出）：闭合速度低于 `sqrt(2G(m1+m2)/d)` 视为束缚接近，完全非弹性，碎石会聚拢。
   符号：新增 `escapeSpeed`；重力 `0` 或非有限值时关闭聚拢。证据：“slow bound approach aggregates”、`escapeSpeed` 手算对照。
   限制：`G` 由调用方给出，单位须与长度、质量一致。
4. **连续的恢复系数曲线**（迁移，已导出）：`restitution(speed, escape, rho)` 在下界为 0，随后按 `E_MAX·(1−(bound/speed)²)` 上升；下界不低于 `REST·rho`，所以有无重力都连续。
   证据：“restitution grows with speed”、“continuous at the lowest rebound speed, with and without gravity”。限制：`E_MAX=0.6` 是模型值。
5. **库仑摩擦与滚动阻力**（迁移）：摩擦系数随恢复系数从 `MU_BOUND` 平滑降到 `MU_ROLL`；束缚接触用等值反向力矩阻尼相对自转，上限 `ROLL_RES·法向冲量·短半轴`，不会越过零。
   符号：`MU_ROLL`、`MU_BOUND`、`ROLL_RES`。证据：“bound contacts damp relative rolling”、“friction coefficient follows the restitution”。限制：系数为模型选择。
6. **动量、角动量守恒与能量不增**（迁移 + 新增诊断）：冲量等大反向作用于接触点；位置修正绕质心，其改变的轨道角动量退还给自转。
   符号：新增 `debrisMomentum`、`debrisAngularMomentum`（绕原点，含自转）、`debrisKineticEnergy`。证据：“head-on contact conserves…”、“overlap is removed about the centre of mass”。
   限制：仅绕深度轴的角动量，面内轴的力矩未表示；数值上以约 1e-6 量级核对。
7. **非有限结果与超限自转的降级**（迁移）：完整求解得到非有限值或自转超过 `OMEGA_MAX` 时，该对改用沿球心连线的中心冲量，不改变自转，仍守恒两种动量。
   证据：“tiny fast fragment whose spin would exceed the limit”、“non-finite or degenerate pieces cannot poison the others”。限制：降级后该对不再有摩擦与旋转。
8. **确定性宽相与对数预算**（迁移 + 新增导出）：均匀格点（格宽为最大接触距离）、`MAX_SCAN` 次测试预算、超过 `MAX_PAIRS` 时保留最深的接触，按 id 排序，结果不依赖数组顺序。
   符号：新增只读 `debrisPairs`，常量 `MAX_PIECES`、`MAX_PAIRS`、`MAX_SCAN`。证据：顺序无关与重复一致、“deepest ones are kept”、“column … still resolves contacts at its far end”、3000 块碎片耗时小于 3 秒。
   限制：宽相只看 xy 平面格点，深度方向靠精确判定；超过 `MAX_PIECES` 时仅取最小 id 的碎片。
9. **重叠球心的 id 分离方向**（迁移，已导出）：`coincidentAngle(idA,idB)` 由 id 对哈希得出固定角度，新生成的碎堆会扇形散开，且与数组顺序无关。
   证据：“coincident pieces separate in id-dependent directions”。限制：重合只在 xy 平面内分离。
10. **资格过滤与写回约束**（迁移 + 新增非变异入口）：无效 `aspect`、`pinned`、非有限值、同 id 的碎片既不读也不写；未变的自转不会被写成 `angularVelocity`，缺省的 `z`、`vz` 不会凭空出现；多轮扫描交替升降序，使冲量能沿任意 id 顺序的链传播。
    符号：`resolveDebris`（原地，返回是否有改动）、新增 `resolveDebrisCopy`（浅拷贝后求解，输入不被写）。
    证据：“left untouched”、“share an id are skipped”、“three-dimensional contacts … write depth only where it exists”、“spin … not written back”、“impulse travels along a chain”、`resolveDebrisCopy` 输入不变测试。
    限制：`resolveDebris` 为了性能原地修改，调用方若需保留源数据应使用 `resolveDebrisCopy`。

## 迁移说明

- 去掉 `planet`：原先 `angularVelocity ?? planet.spin ?? 0`，现在 `angularVelocity ?? spin ?? 0`，调用方在进入前把 `planet.spin` 映射为 `spin`。
- `resolveDebris` 的参数改为 `readonly DebrisBody[]`；对象上其他字段原样保留，求解器只写 `x, y, z, vx, vy, vz, angularVelocity`。
- 保留原算法和遍历顺序，未进行跨设备性能对照。
