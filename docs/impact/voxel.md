# 体素碎裂（两体撞击）

`src/physics/impact/voxelImpact.ts`。把 Doomsday 的 `engine/voxelImpact` 迁成通用、无 DOM、无游戏字段的结构化类型。
单位是米、千克、秒、弧度。强度、自旋、气体常数、能量分配都由调用方明示，模块内不含材质表、行星或场景。
载荷由 `./stress` 的弹簧晶格脉冲求解，断面记忆来自 `./fractureMemory`，二者 API 未改。

```ts
import {voxelImpact, type ImpactBody} from '@dajiaohuang/orbcraft/physics/voxel-impact'

const a: ImpactBody = {id: 1, mass: 1e9, radius: 400, position: [-400, 0, 0], velocity: [0, 0, 0], angle: 0, spin: 1e-4, strength: 1}
const b: ImpactBody = {...a, id: 2, position: [400, 0, 0], velocity: [-8000, 500, 0]}
const parts = voxelImpact(a, b, [3, 4, 5, 6, 7, 8, 9, 10], {splitSpeed: 75, gravity: 6.674e-11, seed: 1, ejectaShare: 0.5})
```

返回的 `ImpactFragment` 是平铺的 `ImpactBody`，另有 `parent`、`core`（存活的完整核心）和 `kick`（相对对心的释放速度）。
`ids.length` 即碎片预算（≥ 2）。输入对象、位置、速度、`scars` 不会被修改。

## 参数约定

- `strength`：相对内聚力，大于 0。1 表示参考岩石。材质到强度的映射由调用方负责，原游戏表（冰 0.55、海洋与岩浆 0.75、气体与恒星 0.2、金属 1.65）不再内置。
- `splitSpeed`（m/s）：比内聚能 `0.35·splitSpeed²·strength`。示意量，非实测。
- `gravity`：引力常数，默认 0，即不计引力束缚。用 SI 时传 6.674e-11。
- `spin`（rad/s）与 `angle`（rad）：绕 z 轴的自旋和六瓣 `scars` 的朝向。
- `ejectaShare`：分给碎片运动的相对动能比例，默认 0.5（Doomsday 的 `EJECTA_SHARE`）。
- `spatial: false`：平面模式，z 丢弃，碎片落在 z = 0。
- `resolution`：直径方向晶格数，整数 3 到 25，默认 11。
- `restitution`：没有断键时的法向恢复系数，默认 0.4。

非法输入（质量、半径、强度非正，状态非有限，id 重复或不足两个，份额越界）抛 `RangeError`，不静默修正。

## 十项可复用能力

1. **等体积球晶格** `impactLattice(n)`。单位球内的立方网格胞心，按 `n` 缓存，使 `./stress` 对每个分辨率只建一次几何。
   证据：迁移并泛化（原为固定 `lattice(11)`）。`tests/unit/impact-voxel.test.ts` 的晶格测试检查体积与 4π/3 相差不到 10%、质心为零、缓存同一引用、非法 `n` 抛错。
2. **接触坐标系** `contactFrame(a, b, spatial)`。从两体的位置与速度得到法向、切向、副法向、法向速度、滑移速度。球心重合时退到相对速度反方向，再退到 +x。
   证据：从原函数体中抽出。测试检查三轴正交归一、法向速度数值、重合退化和平面模式。
3. **加载脉冲** `impactPulse(mA, mB, frame, coupling)`。给出相对动能 ½μv² 和载入晶格的脉冲能量，切向耦合随接触面积在擦过时趋于零。
   证据：抽出，耦合系数 0.035 变成可配置参数。测试覆盖正撞、纯切向、斜撞。
4. **归一化载荷** `impactLoad(body, pulse, splitSpeed, gravity, fatigue)`。脉冲比能除以内聚加引力束缚。疲劳只降低内聚，不降低引力束缚。
   证据：抽出，显式 `strength` 取代按材质查表。测试检查随脉冲上升、随强度下降、疲劳升载，以及引力主导时疲劳影响小于 1%。
5. **碎片名额分配** `splitQuota(budget, loadA, loadB)`。按两体载荷（各封顶 4）把碎片预算分给两边，每边至少 1 个。
   证据：抽出。测试扫过多个预算与载荷组合，检查上下界和单调性。
6. **远点 Voronoi 分块** `partitionBody(cells, load, limit, seed, spatial, frame, sign, angle, resolution)`。
   失效胞按预算做最远点 Voronoi 划分，完整块保留为核心，其余按二阶矩给出长宽比（1 到 2）和主轴角。份额之和为 1，没有随机权重和隐藏尘埃质量。
   证据：迁移。胞宽项随 `resolution` 变化，原为写死的 121。测试检查份额和、预算上限、长宽比界限、零载荷与预算 1 时只返回一块。
7. **转动惯量** `bodyInertia(body)`。体积等效半径下带轴比的椭球式惯量，球时为 0.4·m·r²。
   证据：迁移，原函数读行星自旋，现在只读 `aspect`。测试检查球值与拉长时变大。
8. **角动量闭合度** `angularClosure(a, b, parts)`。对心系中绕 z 的角动量相对误差，含自旋项。
   证据：迁移。Doomsday 的撞击矩阵测试移植为 27 个组合（强度 0.55、1、1.65，质量比 1、0.1、0.001，入射角 0°、50°、89°），每个都要求闭合度小于 1e-8。
9. **两体碎裂管线** `voxelImpact(a, b, ids, options)`。把以上串起来：
   未断键时只对法向做恢复系数反弹并保留切向速度；断键时恢复对心、移除漂移、把动能缩放到 `ejectaShare·½μv²`，并把残余角动量均分为附加自旋。
   证据：迁移并改成通用类型。移植的守恒测试检查每体质量与 Σr³、质心、线动量、平动能分配、确定性重复结果、弱材料损失更多质量、小而快的弹丸不会抹掉靶体。
   新增：`ejectaShare` 取 0、0.2、1 时能量按比例变化，动量不变；输入冻结后不被修改；平面模式；`scars` 在核心上累积、在碎石上均匀削弱。
10. **碎屑避让** `separateFromCores(position, radius, axis, cores)`。体积等效球比体素外形更大，把碎石沿释放方向推到离每个核心多出 1% 间隙，返回推进距离。
    证据：从 `voxelImpact` 内部循环抽出。测试检查已分离时返回 0、推进距离的解析值、无核心时返回 0。小弹丸测试检查碎片与核心的间距不小于半径之和。

## 与原实现的差异

- 碎片是平铺结构，不再包一层 `piece`，也不复制 `planet`、`strokes`。强度由父体继承。
- 核心保留父体的 `angle` 和 `aspect`。原实现经 `collisionPiece` 给核心加了 `index·0.8` 的角度偏移，这是游戏侧的外观处理，没有迁入。
- 平面模式下碎片 z 和 vz 恒为 0。原实现是省略这两个字段，等价于 0。
- 没有迁移"现场接触报告"测试，它依赖沙盒、星表和 `impactSubject`，不属于本模块。

## 限制

- 示意模型，不是流体或冲击波物理。系数（0.35、0.55、0.6、0.38、0.035、阈值 0.8）是示意量，未对撞击实验或陨击坑数据标定。科学数据、作者设定和示意模拟在此保持分开：不要把输出当作观测或预测。
- 晶格是各向同性的单一均质球，不含分层、孔隙度、温度或相变。强度只有一个标量。
- 只有绕 z 的角动量精确闭合，x、y 分量不闭合。三维下 `angularClosure` 也只度量 z。
- 只处理一次接触的两体。多次接触、碎片再碰撞、后续轨道演化不在此处，需要调用方的刚体或 N 体积分器。
- 碎片数不超过 `ids.length`，细碎尘埃不会单独出现，质量守恒靠把失效胞合并进已有碎片来保证。
- 晶格分辨率限制了最小碎片，`resolution` 为 11 时每体 739 个胞。未做耗时基准，不声称性能。
- `./stress` 的几何按晶格数组的引用缓存。请勿修改 `impactLattice` 返回的数组。
公开入口为 @dajiaohuang/orbcraft/physics/voxel-impact。
