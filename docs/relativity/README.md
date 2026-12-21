# 黑洞与大质量天体

[稳态相对论薄盘](thinDisk.md) · [类星体组合示例](../examples/quasar.ts)

[协变辐射转移](transfer.md) 支持指定介质的发射与吸收。示例给出五条光线各自的四频比强度，未做整幅图像的立体角积分。

[同步辐射、自吸收和电子冷却](synchrotron.md) 可作为介质接入同一转移接口。

[热康普顿散射](compton.md) 可对各向同性光子占据数或比强度演化。comptonizeIntensity 接受频率单元算术中心的 SI 比强度，返回光子数密度和固定电子热浴供给的能量密度。单条定向光线需先进行角平均。

独立入口 `@dajiaohuang/orbcraft/physics/relativity`。所有求解在 CPU 上用 binary64 完成。没有全局精度开关、天体目录、渲染器或数据库依赖。库调用返回数值，观测数据与模型输出分开保存。

```ts
import {schwarzschildScale, traceSchwarzschild, bendSchwarzschild, kerrShadow,
  solveTov, polytropicEos, binaryTimeToCutoff, binaryValidity} from '@dajiaohuang/orbcraft/physics/relativity'

const scale = schwarzschildScale(1.989e31)
const fall = traceSchwarzschild({kind:'particle', radius:8, radialRate:-0.5,
  angularMomentum:0, interval:20})
const elapsedSeconds = fall.elapsed * scale.timeS
const ray = bendSchwarzschild(5.2)
const silhouette = kerrShadow(0.94, 1.3)
const image = silhouette.maskInto(new Uint8Array(1024 ** 2), 1024, 16)
const star = solveTov(polytropicEos({K:0.01, gamma:2}), 1e34)
const pair = {m1Kg:2.8e30, m2Kg:2.6e30, semiMajorAxisM:2e9, eccentricity:0.5}
const validity = binaryValidity(pair)
const decay = validity.level === 'valid' ? binaryTimeToCutoff(pair) : null
```

源码检出可执行以下命令。四个 inspect 请求互相独立，不修改场景。

```powershell
rtk bun run build:agent
rtk proxy node artifacts/agent/scripts/agent.mjs batch docs/examples/agent-relativity.jsonl
rtk proxy bun tools/benchmark-relativity.ts
```

## 非旋转外部时空

采用 [Tong 的 Schwarzschild 测地线方程](https://www.damtp.cam.ac.uk/user/tong/gr/grhtml/S1.html)。设 L=GM/c²，时间单位 L/c，x=r/L。球对称允许旋转到轨道平面。对有质量试验粒子 κ=1，参数 s 为以 L/c 为单位的固有时，h 为比角动量除以 Lc。光子 κ=0，s 是仿射参数，缩放 s 会改变能量及角动量，h/E 保持不变。不能把光子参数换算为观测者计时。radialRate 是 dx/ds，传入局部三速度前须先做坐标转换。

- x″ = −κ/x² + h²/x³ − 3h²/x⁴，φ′ = h/x²。
- E² = x′² + (1−2/x)(κ+h²/x²)。maxRelativeDrift 是接受步上 E² 的最大相对偏差。没有用投影强行恢复能量。
- 变步长 RK4 用整步和两半步之差估计误差。offline 默认局部控制量 2×10⁻¹²，realtime 为 2×10⁻⁶。两者均采用同一方程，容差不保证全程误差，尤其是光子球附近。返回未取模的方位角。
- horizon 和 outer 在首次检测到跨越的步内二分定位。outer 是指定外边界，不能据此判断永久逃逸。budget 与 resolution 表示积分提前停止。只计算外部区域，恒星表面以外的真空条件由调用方保证。

## 局部测量

schwarzschildField(massKg, radiusM) 计算静止钟相对无穷远的走时率、静止发射到无穷远的红移、维持悬停的固有加速度，以及[径向自由落体系的潮汐主值与曲率](https://cosmo.nyu.edu/yacine/teaching/GR_2019/lectures/lecture22.pdf)。两个横向主值相同。潮汐主值乘以小尺度分离距离得到相对加速度，仅适用于线性测地偏离。视界上没有静止观测者。Agent 在 spin=0 时接受 radiusM 参数。

localLaunch(radius, angleRad, speedFraction) 以几何单位半径和局部静止标架中的方向角生成初态，向外径向为 0，正切向为 π/2。省略速度表示光子，局部能量归一为 1。提供速度时使用 0 到 1 之间的光速比例（不含 1）。将结果与 interval 合并后交给 traceSchwarzschild。不同局部归一化的光子仿射参数不能直接比较。

## 光线与阴影

bendSchwarzschild 的冲量参数 b 以 L 为单位，光从无穷远入射。b=√27 为临界渐近轨道，更小的值被捕获。散射支的转折点 u=L/r 满足 u²(1−2u)=1/b²。在积分中以 u(1−t²) 消除转折点奇性，并有理化扣除平直空间积分，减少弱偏折的相消。离线和实时用自适应 Simpson 积分，局部绝对误差目标分别不大于 10⁻¹¹ 和 10⁻⁵ 弧度。最接近临界值时输入本身的舍入会放大为偏折角不确定性。

createShadowMap(size, span, profile) 计算中心对齐方形平面的偏折角，span 为完整宽度，以 L 为单位。完全相同的整数平方半径只计算一次，未插值。copyInto 写入调用方的 Float64Array。NaN 表示捕获，正无穷表示临界。图的几何、视场或档位变化后重新构建。可随背景更新反复读取固定映射。

[kerrShadow 的远场坐标约定](https://arxiv.org/abs/2105.07101)采用 Bardeen 屏幕坐标 α、β，单位 L。自旋幅度 a∈[0,1]，倾角 i 自自旋轴起算，单位弧度。对每个 α，令 Δ=r²−2r+a²，在外视界之外取 (r²+a²+aα sin i)²/Δ 的最小值，再减 (α+a sin i)²，得到临界 β²。以 x=r−1 和 d=1−a² 化为三次方程 x³−(2+d+aα sin i)x−2d=0。极端自旋单独处理视界处的极限。halfHeight 返回非负半高，阴影外为 null。maskInto 对像素中心取样，包含临界边界，输出 0 或 1。每列只解一次，利用行内连续性填充，对象仅复用行端点缓冲。它给出捕获轮廓，不能直接预测吸积盘亮度。

## 模型边界

1. [Kerr 解析量](kerr.md)含顺逆行赤道圆轨道、ISCO、能层与视界。[三维测地线](kerrTrace.md)和辐射转移通过库组合。自旋非零时 Agent 拒绝使用 Schwarzschild 轨迹或偏折角。盘面示例没有自洽求解散射、喷流或磁场演化。
2. [TOV](tov.md)解非旋转球对称流体平衡。库允许自定义状态方程，Agent 的 star 用示例多方模型，K 用 SI 单位。检查 causal 和 limits。该示例不代表已测核物质。
3. [双星](binary.md)用 Peters 轨道平均辐射损失。先检查 validity，强场无效时 Agent 只返回诊断。[并合和铃宕](merger.md)通过导入数值相对论应变模态回放。两者没有自动拼接，也不演化双黑洞时空。
4. [理想磁流体](grmhd.md)在给定的静态或平稳度规上演化一维流体。辐射反馈可使用下方的一维 M1 求解器。
5. [三维时空](spacetime.md)从初值直接演化 BSSN 方程，支持[物质源与均匀宇宙](spacetimeMatter.md)。穿刺坐标依赖规范，尚未提取收敛的并合波形。
6. [三维 Kerr 磁流体](kerrFluid.md)在固定度规上演化磁化流体，支持显式辐射源项。流体不会反向改变时空或黑洞自旋。
7. [相对论喷流](jet.md)提供一维喷流演化、相对论束射和同步辐射传输。Blandford–Znajek 功率是解析诊断，喷流没有从三维吸积盘自洽产生。
8. [一维灰色 M1 辐射输运](radM1.md)与一维理想磁流体双向交换能量和动量。
9. [三维 Kerr 辐射磁流体](kerrRadiation.md)在固定度规上进行三向输运与局部隐式交换。两种 M1 求解器都只演化频率积分量，无法分辨交叉光束。
10. [多频段辐射](radiationBands.md)按频段独立输运并与同一气体交换能量和动量。[磁化吸积环示例](../examples/radiating-torus.ts)同时测量[视界附近与极区通量](kerrTorus.md)。
11. [自适应八叉树网格](adaptiveRadiation.md)支持固定背景下的透明辐射输运。它与均匀网格的气体耦合器分别使用。

12. [周期 M1 批处理](periodicM1.md)提供平直时空专用的双精度输运内核和离线对照工具。
13. [含物质约束初值](matterConstraints.md)支持球对称最大切片、有限半径质量诊断和笛卡尔网格映射。
14. [偏振输运](polarizedTransfer.md)演化 Stokes 向量，支持旋转、转换与有序介质分段。
15. [波形观测量](waveObservables.md)从有限半径曲率模态推算应变、通量和探测器响应。
16. [动态度规](dynamicMetric.md)从给定的时空切片演化磁流体与灰色 M1 辐射，可把应力投影回 BSSN。双向演化见第 24 项。

17. [热康普顿频谱演化](kompaneets.md)支持光子数守恒、受激散射、电子温度反馈和稳态求解。适用于非相对论热电子的小能量交换近似。

18. [吸积与喷流诊断](accretionDiagnostics.md)检查磁场分辨率、外流持续性、极区功率及守恒误差。短时间的正能流不足以证明喷流形成。
19. [等离子体不透明度](plasmaOpacity.md)提供频率相关的吸收与散射、多频段平均和热平衡适配器。使用前检查温度、简并度和耦合强度的适用范围。
20. [相对论频移](spectralShift.md)通过 `spectralShift` 计算多普勒、引力和宇宙学频移，分别核算光子数和能量。
21. [磁场自适应网格](magneticAmr.md)通过 `magneticAmr` 在粗细网格间传递单元量和面磁通，校正不同时间步累积的通量差。
22. [双温等离子体](twoTemperature.md)通过 `twoTemperature` 分别计算离子与电子的热力学状态、能量交换和辐射冷却。
23. [非球形视界](distortedHorizon.md)用二阶星形曲面求解外向膨胀率为零的候选曲面。需同时检查求解状态、最大残差和网格收敛。
24. [双向时空演化](coupledSpacetime.md)在规则周期网格的每个 SSP-RK3 阶段同步更新 BSSN-W、理想磁流体和可选的灰色 M1 辐射。局部热交换采用一阶分裂，暂不包含穿刺或网格加密。

25. [强场收敛诊断](strongFieldConvergence.md)在共同物理采样点比较多级网格，支持穿刺排除区和外边界留白。已验证单穿刺初始数据的外部哈密顿约束。
26. [双穿刺收敛](binaryConvergence.md)在同一坐标时刻核对三档网格外部约束。短时演化不代表完整并合。
27. [自适应辐射网格交换](radiationAmrBridge.md)在共享坐标系内守恒转移能量与三维动量。支持快照双向交换，尚未实现同步多级时间演化。
28. [灰色辐射阶段性能](radiationStagePerf.md)记录不同闭合、状态和度规的对照结果。
29. [数值波形播放](mergerPerf.md)与[辐射收支](waveObservables.md)共享观察方向的球谐系数计算。后者另有批量时间窗口接口。

第 20 至 22 组从 `@dajiaohuang/orbcraft/physics/relativity` 按命名空间导入。使用各模块自己的组分和常数，尤其注意区分 SI 数值与几何单位。相同名称的物理量可能使用不同版本的常数或推导方式。

## 可复现验证

运行 `rtk proxy bun test relativity` 及上述基准。基准在同一进程中预热，对 Kerr 掩码取 7 次中位数，对 Schwarzschild 偏折图取 5 次中位数。前者比较逐像素求解与逐列求解，均写入已有掩码，逐字节验证。后者比较逐像素求解、建立并复制偏折图、已有图复制，逐值按 Object.is 核对。复制不代表新视角的求解耗时。结果不覆盖渲染、移动设备、GPU 或端到端帧率。

另用 mpmath 1.3.0、65 位十进制精度验证六个偏折角。对精确的 binary64 输入 b 求 2u³−u²+1/b² 的三个实根 lo < u₀ < hi。换元 u=u₀ sin t 后，在 [0,π/2] 上积分 √(2u₀(1+sin t)/((u−lo)(hi−u)))，减去 π。测试覆盖临界值上方相邻浮点数至 b=10⁶。六点的离线相对误差均小于 10⁻¹²，这不是整个定义域的误差界。
