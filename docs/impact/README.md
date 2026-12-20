# Orbcraft 撞击计算

全部接口来自 @dajiaohuang/orbcraft。物理模块不需要浏览器、游戏工程、星表或地球数据。物理总入口为 `@dajiaohuang/orbcraft/physics/impact`。下表中的子路径可按需导入。每行链接下有 10 项独立能力，包括迁入的算法和新增的求解、校验与控制接口。测试样例和参数组合不计入总数。

| 编号 | 能力清单 | 子路径 |
| --- | --- | --- |
| 01–10 | [三维离线黏结粒子求解](offline.md) | physics/offline-impact |
| 11–20 | [晶格应力与损伤记忆](stress.md) | physics/impact-stress，方向损伤在 physics/impact |
| 21–30 | [体素分区与两体破裂](voxel.md) | physics/voxel-impact |
| 31–40 | [碎块接触与动量](contacts.md) | physics/debris-contacts |
| 41–50 | [平板 SPH](fluid.md) | physics/impact-fluid |
| 51–60 | [余热与羽流](heat.md) | physics/impact-heat |
| 61–70 | [冲击波绘制](shock.md) | simulation/shock-field |
| 71–80 | [碎片跟踪与可见性](tracks.md) | simulation/impact-tracks |
| 81–90 | [事件与混音](mix.md) | simulation/impact-mix |
| 91–100 | [录制与回放](replay.md) | simulation/impact-replay |

## 第二批 100 项物理能力

统一从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入。下表编号接续第一批，模块间的连接函数不单独重复计数。各页提供实现、检验方法和模型边界。

| 编号 | 能力清单 | 导入名称 |
| --- | --- | --- |
| 101–110 | [状态方程与冲击跃迁](eos.md) | evaluateEOS 等 |
| 111–120 | [三维光滑粒子核与场算子](sph3.md) | sphKernel3、sphPairs3 等 |
| 121–130 | [弹塑性与材料旋转](plasticity.md) | plasticity |
| 131–140 | [固液气相变与传热](phase.md) | phase |
| 141–150 | [三轴自旋和连续碰撞](spinContact.md) | spinContact |
| 151–160 | [引力束缚、逃逸与回落](remnants.md) | remnants |
| 161–170 | [分层行星和静水压力](strata.md) | strata |
| 171–180 | [孔隙压实和裂纹演化](porosity.md) | porosity |
| 181–190 | [一维激波管与有限体积](shockTube.md) | shockTube |
| 191–200 | [三维可压缩流体演化](hydro.md) | stepHydro、integrateHydro、stepThermalHydro 等 |

## 第三批 100 项物理能力

在同一个 `physics/impact-continuum` 子路径下按名称使用。每份清单列出十项，专用模型按需组合。

| 编号 | 模块 | 导入 |
| --- | --- | --- |
| 201–210 | [自适应粒子分辨率](refinement.md) | refinement |
| 211–220 | [分层树引力](treeGravity.md) | treeGravity |
| 221–230 | [机械平衡混合物](mixture.md) | mixture |
| 231–240 | [参数拟合与误差传播](calibration.md) | calibration |
| 241–250 | [自由表面与核修正](surfaceFit.md) | surfaceFit |
| 251–260 | [静水平衡弛豫](relaxation.md) | relaxation |
| 261–270 | [辐射扩散](radDiffusion.md) | radDiffusion |
| 271–280 | [断裂表面](crackSurface.md) | crackSurface |
| 281–290 | [球面冲击基准](blastBench.md) | blastBench |
| 291–300 | [四面体固体动力学](tetra.md) | stepTetra 等 |

### 材料点路径

`seedSolidPoint` 接收骨架本构、孔隙参数、参考构型下的裂纹面法向与随机种子。`advanceSolidPoint` 按给定的空间速度梯度推进，随材料旋转法向，用法向牵引驱动开裂。孔隙压实升温与塑性发热共享温度，损伤降低后续内聚强度。压实功按 J/kg、塑性功按 J/m³ 分报。调用方给定位移梯度的时间变化时应逐段推进。当前没有用孔隙坍塌反算体积，也没有将材料点应力反馈到粒子运动。可运行 [材料点测试](../../tests/unit/impact-solidPath.test.ts) 检查旋转、压实、卸载与开裂。

### 数值复核

构建后运行 `rtk proxy node tools/verify-continuum.mjs`。该脚本对三维粒子做时间步细化和断点续算，对一维 Sod 激波管做网格细化，并分别报告黏结分量与引力束缚团。两种细化测试的结果不能相互替代。材料参数需要单独的实验标定。

## 选择计算路径

- 研究一段碰撞的三维演化，使用 [离线求解器](offline.md)。输入可以是尚未接触的多个物体。逐步演化粒子，自引力和碰撞共同决定运动，残片数由尚未失效的连接决定。
- 已有轨道求解器提供接触姿态，使用 [体素模型](voxel.md) 立即求解破裂，再交给碎块接触。接触函数处理当前姿态下的相交，宿主负责推进时间。体素模型与碎块接触只表示绕 Z 轴的自转。
- 估计局部熔融和气化，使用平板 SPH。它不会自动向三维求解器反馈压力。冲击波显示场不会反向改变运动。所有输出都是模型计算，依赖初始条件和分辨率，未作实验标定。

## 复现

在仓库根目录执行。第一条构建发布入口，第二条用这些入口走完接触坐标、破裂、平板 SPH、熔融分配和二次接触，第三条写出独立的三维离线轨迹。输出文件须为新文件。

~~~powershell
rtk bun run build
rtk proxy node tools/verify-impact.mjs
rtk proxy node tools/offline-impact.mjs docs/impact/encounter.json encounter.jsonl
~~~

查看 [组合示例](../../tools/verify-impact.mjs)、[离线输入](encounter.json)、[离线工具](../../tools/offline-impact.mjs) 和 [浏览器像素与混音测试](../../tests/browser/impact-runtime.spec.ts)。下游游戏的界面、预设、音色和存档适配由宿主维护。本次仅改共享库，没有改动下游引用。
