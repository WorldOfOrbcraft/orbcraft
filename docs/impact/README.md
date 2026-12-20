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
