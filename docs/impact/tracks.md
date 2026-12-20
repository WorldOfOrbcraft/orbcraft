# 碎片轨迹、可见性与接触突发

本页记录从 doomsday 的 `src/art/{debrisTrack,fragmentVisibility,burst}.ts` 迁入的三个渲染侧模块。三者只依赖 `simulation` 内部的
`impactRock`、`impactCamera`、`impactOverlay`，不含游戏类型。输入的世界、碎片列表和事件都不被修改，也不写入存档或回放。

| 模块 | 文件 | 说明 |
| --- | --- | --- |
| 碎片轨迹 | `src/simulation/debrisTrack.ts` | `piecesTrack`，结构类型 `TrackedPiece`、`TrackedWorld` |
| 碎片可见性 | `src/simulation/fragmentVisibility.ts` | `createFragmentOcclusion` 及若干纯函数 |
| 接触突发 | `src/simulation/impactBurst.ts` | `createBursts`、`salvageTiming` |

测试：`tests/unit/impact-tracks.test.ts`（轨迹与突发）、`tests/unit/impact-tracks-visibility.test.ts`（可见性）。
聚焦命令：`rtk bun test tests/unit/impact-tracks`（16 项通过）。
“迁入”指逻辑与断言来自 doomsday 同名测试，仅改了导入；“新增”指本次补写的断言。

## 十项能力

1. **破裂体质心轨迹**：`piecesTrack(world, ids)` 读取实时世界，返回仍存在的碎片的质量加权质心；查询时刻与世界时钟不同，
   就按共同速度直线外推。碎片全部消失后返回 `undefined`。结构类型 `TrackedWorld`/`TrackedPiece` 的 `z`、`vz` 缺省为 0，平面世界可直接用。
   证据：迁入，`impact-tracks.test.ts` 的 “1. a lost piece…” 与 “2. … bit for bit”。

2. **碎片丢失时轨迹连续**：被吸收或抛出的碎片不会让质心跳变。轨迹从上一次的位置和速度接续，再跟随剩余碎片；时间回退或碎片回来时，
   偏移清零，回到真实质心。证据：迁入，同一条 “1. a lost piece…”，含重绕和清空后的 `undefined`。

3. **槽位缓存与逐位一致求和**：被跟踪碎片在列表中的位置只扫一次，列表长度、引用或 id 变化时才重新定位，求和顺序与整表扫描相同，结果逐位相等。
   原位重排、插入无关碎片、换引用都能正确重定位；每次查询读取 id 的次数不超过 3×被跟踪数，整表扫描则为 300。
   证据：迁入，“2. the tracked pieces are found once…”。

4. **坏数据隔离与列表顺序无关**：非有限坐标或质量不大于 0 的碎片不进入任何和；同一集合的另一种排列不算变化；时间为 `NaN` 时取世界时钟。
   证据：迁入，“1. the carried track is the same in any list order…”。

5. **拉长碎片的足迹延伸**：`footprintStretch(aspect)` 按 `min(aspect,2)^(2/3)` 估计长轴，`createFragmentOcclusion().draw` 据此放宽遮挡测试范围，
   所以在球体边缘的长碎片不会被削掉两端。`aspect` 缺省、不大于 1 或非有限时为 1。证据：迁入，“3. an elongated fragment at a limb…”。

6. **画布外剔除与余烬拖尾范围**：`outsideCanvas(ctx, rect)` 计入画布变换（DPR、抖动）判断矩形是否整体在画布外；`emberRect(p, r, from)` 给出朝向接触点的余烬拖尾包围盒。
   整体在外的碎片既不测试也不绘制，拖尾能进入画布的仍然绘制。上下文给不出画布尺寸或变换时按“在内”处理。证据：迁入，“4. a fragment wholly off its canvas…”，以及 `ember bounds` 一项。

7. **过淡或过薄的层不绘制**：`layerWorthPainting` 丢弃 alpha 小于 1/255 的层，或可见多边形面积小于 0.25 像素的层；`polygonsArea` 对多个多边形取绝对面积求和。
   在球体边缘滑动碎片时，真实场景会产出这类碎片层，这里都被拦下。证据：迁入，“5. a layer too faint or a clipped sliver…”。

8. **近处碎片遮挡远处碎片**：先画的不透明碎片登记其内切核心（半径的 `CORE_FRACTION=0.5`，拉长件按短半轴缩小），后画的更远碎片只在该核心内被偶奇规则裁掉。
   半透明、太小（核心不足 1.5 像素）、平面沙盒或相反的绘制顺序都不产生遮挡；同时裁剪的核心至多取最近的 6 个，登记总数上限 256。
   证据：迁入，“6. a nearer fragment painted first…”。

9. **球体、破裂壳与透视镜头的遮挡**：`add(body, fracture?)` 登记本帧画过的不透明球体和破裂壳；`draw` 把碎片裁到未被遮挡的部分，
   并只在破裂壳打开的缺口处按面纱透射率淡化。同一场景也支持正交帧（`frame/k/x/y`）和带反冲缩放、抖动的透视镜头（`camera/factor/dx/dy`），
   `enabled=false` 保持旧的“碎片压过一切”顺序。证据：迁入，`impact-tracks-visibility.test.ts` 的 space view、flat sandboxes、breaking shell、close lens 四项。
   本次把 doomsday 的 `Viewport` 换成 `orbitalFrame(25,-30)`，几何断言不变。

10. **接触突发的入口守卫**：`createBursts(options)` 包装 `createImpactOverlay`。`salvageTiming` 只保留可用的数字：坏时长回到默认，
    坏漂移分量按 0，坏时间交给覆盖层自己的时钟。带时间的同一接触（相同种子、位置、速度、时刻）再次提交算一次突发；
    回退到出生前再提交，则可重新登记。证据：突发行为（方向、暂停重放、预算、离屏、淘汰、`clear`）为迁入，
    `adds directional collisions…` 等三项；`salvageTiming` 与重复/回退重新提交为新增，`salvageTiming keeps usable numbers…`。

## 限制

- `createFragmentOcclusion().impactView`、`stats` 的完整场景复用，仅 `stats` 在 “4.” 中有断言；`impactView` 没有专门测试。
- 遮挡的是 2D 特效画布上的碎片，对应的球体层须由宿主按相同相机空间绘制；这里不拥有深度缓冲，只在包围盒与多边形裁剪上近似。
- 核心遮挡保守：只遮住肯定是岩石的部分，核心外的边缘不遮挡；同帧登记过多时只取最近的 6 个。
- `piecesTrack` 的外推是直线漂移，只在一个步长内成立；它不积分引力，也不推断碎片的来源。
- 重复判定的键包含时间、种子、类型、位置、速度、半径和速度大小；无时间的接触不去重。记录至多 64 条，超出时先淘汰最早的。
- 公开入口为 @dajiaohuang/orbcraft/simulation/impact-tracks。
- 测试里的画布是记录用的替身，没有真实像素对照。
