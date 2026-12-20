# 撞击冲击波前沿（shock）

位置：`src/simulation/shockField.ts`、`src/simulation/shockLayer.ts`。
来源：Doomsday `src/art/shockField.ts`、`src/art/shockLayer.ts`，逐字迁移，仅把对碰撞类型的引用改成相对路径 `./collisions`。
测试：`tests/unit/impact-shock-field.test.ts`（18 项）、`tests/unit/impact-shock-layer.test.ts`（7 项），
命令 `rtk bun test tests/unit/impact-shock-field.test.ts tests/unit/impact-shock-layer.test.ts`，25 项通过、0 失败。

边界：这是**示意性**渲染模型，不是流体动力学代码。无状态方程、无材料强度，不参与模拟、存档和回放，不能当科学结果引用。
导入时不触碰 DOM、WebGL 或游戏代码；`document`、`OffscreenCanvas`、`webgl2` 都只在创建场或绘制时才查询。
坐标是画布像素（x 向右、y 向下），与地理经纬度无关；半径和距离的世界单位由调用方的 `screen` / `scale` 回调决定。

## 能力

### 一、介质场 `shockMedium(n)`
每格输出 k=(c·dt/dx)²、损耗 σ 和显示窗口 w（RGBA 浮点，a 未用）。
波速 c 随方向变化（下游更强）并叠加平滑的地壳起伏；σ 是弱内部损耗加吸收边框，w 在边框和四角为 0，叠加层没有方形边缘。
证据：迁移测试「介质与初始状态有限且不改源缓冲」（k<½ 的稳定性上界、重复调用不改缓冲）和「边框与四角 alpha 为 0」。

### 二、初始扰动 `shockInitial(medium, n)`
沿冲击方向拉长、略偏上游的主脉冲，加一个较小的蒸气核；返回 (u, u₋)，u₋ 取从静止出发的半步，使首个蛙跳步正确。
证据：同上，状态全部有限。

### 三、CPU 参考步进 `createShockReference(n)`
显式蛙跳 u' = (u + (u−u₋)(1−σ) + k∇²u)(1−σ/4)，既是基准，也是 GPU 失败时的退路。
提供 `advance` / `frame` / `field` / `reset` / `dispose`。固定步数下结果确定，不读随机数或时钟。
证据：迁移测试「参考场确定、有限并向外传播」（分段推进与一次推进逐位相等，波峰半径随步数增长）。

### 四、配色与增益 `shockGain(step)`、`shockHeat(u, window, gain, out, o)`
压缩区为深橙到淡黄的热色带，稀疏尾部是淡冷蓝，输出直通（非预乘）RGBA 字节，与片元着色器算术一致。
增益补偿波峰约 s^-½ 的衰减，使前沿保持接近满亮。
证据：「后随稀疏波画成淡冷色尾而非被截掉」（同幅值下尾部 alpha 小于波峰）、「前沿不对称且只有两种色板」。

### 五、预乘 mip 链 `shockMip(src, n)`、`shockMipLevel(pixels, n)`
2×2 在预乘光中取平均，细亮前沿保留能量和颜色，不被旁边的透明格抹淡；
`shockMipLevel` 选出仍不小于绘制宽度的最小层，最多 4 层。
证据：「mip 按预乘光平均」（颜色、半覆盖、无颜色渗出、总能量误差 ≤ 2 个量化级）与「小前沿采样更小的 mip」。

### 六、WebGL2 乒乓步进与创建时自检（`createShockField` 内部选择）
片元着色器在 RGBA32F 纹理间乒乓，需要 `EXT_color_buffer_float`，并拒绝软件渲染（`failIfMajorPerformanceCaveat`）。
资源一次创建：不可变纹理存储、uniform 位置和采样器单元只解析一次，一步只有绑目标、绑源、绘制三次 GL 调用。
创建时与参考实现对比 20 步（场值到峰值的千分之一，字节差 ≤ 3），不一致则丢弃 GPU。`backend` 报告实际运行的是 `'webgl2'` 还是 `'cpu'`。
证据：「模拟 GPU 上与参考一致，每步仅数次 GL 调用」；「无浮点渲染目标或着色器编译失败则回落 CPU」。

### 七、丢失与中途失效的降级
`webglcontextlost` 事件、`isContextLost()` 或绘制抛错都会让运行切到 CPU：已产出的帧全部保留，
CPU 只静默追赶步数（不重做颜色通道），`stats().fallbacks` 记一次。
证据：「上下文丢失后交给 CPU，不重算已有帧」（`advanced = 24+24+24`、`frames = 49`）和「中途死亡的上下文在停下处被替换」。

### 八、共享运行池与统计 `ShockStats`、`releaseShockRuns()`
同时创建的场通过引用计数共享一个运行（一个 GL 上下文、一份步缓存），后创建的场直接用先前已算好的步。
最后一个 `dispose` 才销毁上下文；`releaseShockRuns()` 用于卸载、热更新和测试。
`stats()` 给出 backend、users、advanced、frames、fallbacks、cached。
证据：「场共享一个 GL 上下文与一次运行，最后一个释放它」（`texStorage2D` 4 次、`loseContext` 1 次）。

### 九、叠加绘制 `createShockField().draw(ctx, x, y, radius, age, strength, pose?)`
在调用方的当前变换下用 `lighter` 叠加：age、strength 取 0..1，越界、NaN、半径 ≤ 0、alpha ≤ 0.002 都不画。
各步只渲染一次到小画布并缓存，任意顺序、任意数量的爆发共享同一次前进；年龄落在两步之间时按距离交叉淡化。
可选 `pose`（`heading` 弧度，`obliquity` 0..1）把下游转向并最多拉长到 1.6，同时按反比挤压垂直方向，面积和总光量与正撞相同；
`shockElongation` 单独导出。
证据：「年龄在两步之间交叉淡化」、「姿态转向并拉伸而不增光」（面积行列式 ≈ 1，下游轴落在 heading 上）、
「年龄缓存、可乱序、不重复计算」、「无强度、无半径、接触或已结束则不画」。

### 十、`shockLayer()` 多前沿管理
`add(hit: OrbitalImpact, start, radius, power, expansion)`：从撞击的两个入射体算出质心速度、
下游方向（较轻者相对较重者的运动方向）和倾角（1 − 法向速度 / 总速度），前沿随质心速度漂移。
同一接触重复输入（回放）刷新该前沿；同时同地的级联接触合并为 `1−(1−p₁)(1−p₂)` 的光量，二者都不占新槽位。
容量 4，满时丢掉剩余光最少者（已结束的先走），不是最老者。
`draw(ctx, time, screen, scale, viewport?)`：未开始或已结束的前沿只跳过不丢弃，所以倒回时钟能再次看到；
航向由屏幕上沿下游方向走一小步的落点读出，沿视线方向时塌成一点，既不转也不拉；按逻辑视口裁剪，与后备像素分辨率无关；
后端名只在变化时写入画布的 `dataset.shockBackend`，离屏画布无 dataset 也不出错。
`clear` / `active` / `dispose` 管理生命周期。
证据：`impact-shock-layer.test.ts` 全部 7 项（视口裁剪、转向与拉伸、视线方向、回放、重复与级联、容量淘汰、后端写入一次）。

## 迁移的限制

- 网格固定为 96×96、96 步，不可配置参数（常量 `SHOCK_GRID`、`SHOCK_STEPS` 导出，介质形状、方向 0.55 rad 等内部常数写死）。
- `shockLayer` 的 `CAP=4`、合并阈值（时间 5%、距离 0.5 半径）、前沿寿命夹在 0.12–1.5 为写死的显示参数。
- 运行池是模块级单例；`releaseShockRuns()` 之后仍存活的场不再绘制。
- `shockLayer` 在 `draw` 中读写 `ctx.canvas.dataset`，仅在存在 dataset 时写入。
- 前沿只画色彩分布，不给出压力数值、超压半径或毁伤判据，不可作为科学输出。

## 新增限制（本次核对）

- 单元测试使用 WebGL2 替身。tests/browser/impact-runtime.spec.ts 另行在 Chromium WebGL2 上验证非空像素、波前变化和回放一致性。
- 本次只做了迁移，没有做任何性能基准（冷启动、复用、内存），不作性能结论。
公开入口为 @dajiaohuang/orbcraft/simulation/shock-field。
- 颜色和不对称方向是 Doomsday 的视觉选择；跨站点复用前需要决定是否参数化，当前能力声明只覆盖“已迁入并有测试”的部分。
