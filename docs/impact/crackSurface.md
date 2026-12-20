# 撞击断裂面重建

从 `@dajiaohuang/orbcraft/physics/impact-continuum` 导入命名空间 `crackSurface`（由父模块导出，本文件对应 [crackSurface.ts](../../src/physics/impact/crackSurface.ts)）。输入是 offline.ts 的 ImpactCheckpoint，全部使用 SI 单位。所有函数只读检查点，结果不与输入共享引用，不使用墙钟和随机数。证据见 [断裂面测试](../../tests/unit/impact-crackSurface.test.ts)。

核心做法：每根 `broken` 为真的弹簧是一个断裂面元（facet），法向是弹簧轴，位置是弹簧中点。面积、张开、牵引力和能量都由 offline.ts 保存的弹簧律与格点几何估计，没有独立的裂缝网格，也没有材料科学模型。方位的坐标系就是检查点坐标系：+z 为上，方位角从 +x 向 +y 逆时针计，不是地理方位。凡称 `link` 的下标指 ImpactCheckpoint.links，`grain` 指 grains。

## 十项能力

### 1. 断键方位 crackFacets

API：`crackFacets(cp)` 按链接顺序返回 CrackFacet：link、a、b、source、midpointM、directedNormal（a 指向 b 的单位向量）、normal（无符号法向，规范为 z>0，再 y>0，再 x>0，所以 a、b 互换不改变它）、separationM、dipRad、dipDirectionRad（最陡下降方向）、strikeRad（倾向加 π/2，沿走向看向右倾）。

证据：沿 x 的弹簧得法向 [1,0,0]、倾角 π/2、倾向 π、走向 3π/2、中点与手算一致；从格点 0 到 3 的 (0,1,1)/√2 弹簧倾角 π/4、倾向 3π/2；交换两端点后 normal 不变而 directedNormal 反号；沿 −z 的弹簧与沿 +z 的得同一法向，倾角为 0；未断检查点返回空数组；调用前后检查点深度相等。

限制：弹簧轴是格点量化的，只有 18 个方向（6 个面轴和 12 个面对角）。单个面元的方位不等于宏观裂面方位，宏观方位见第 7 项。裂面与弹簧轴垂直是张开型断裂的假设，纯剪切断裂也会被记成按弹簧轴取向的面。两格点重合时抛出 RangeError。

### 2. 面积近似 crackAreas

API：`crackAreas(cp)` 返回 linkAreaM2（每根弹簧，断与否都有）、crackAreaM2、intactAreaM2、damageFraction（断裂面积占总面积）以及按 source 分列的同类汇总。

做法：Crofton 标定。随机平面单位面积穿过的弹簧数取决于格元体积 V 和各弹簧长度 d，对方向取平均后要求 Σ A_k d_k = 4V。取 A_k 正比于 1/rest²，则每个天体的常数为 4/(max_i Σ_k(1/rest)/V_i)，其中最大值取格点中配位完整的粒子，避免外表层粒子因弹簧不全而抬高面积。

证据：8 个格点的立方体，面积常数与手算 4/(3+3/√2) 一致，对角弹簧恰好是边弹簧的一半；全部断开时 damageFraction 为 1，未断时为 0，断裂面积等于全部弹簧面积之和。分辨率 8 的格点球（半径 1 m，中心截面 π m²）沿 x、y、z 平面切开，三个面积在 1e-10 内相同（立方对称）。切面覆盖 x、斜 45°、(0.6,0,0.8)、体对角四个方向，面积落在 0.7π 到 1.1π 之间；实测分辨率 6 到 12、五个方向在 0.76π 到 0.97π 之间，沿坐标轴的平面最低（约 0.77π）。半径加倍面积恰好变为 4 倍，质量不影响面积。

限制：这是面积的统计估计，坐标轴平面偏低约 20%，斜面偏差较小；格点球的粒子中心只覆盖到 r，所以和解析截面 πr² 相比本来就偏小。逐根弹簧的面积不是几何面积。

### 3. 张开与剪切 crackKinematics

API：`crackKinematics(cp, {reference?})` 对每个面元返回 apertureM（当前间距减弹簧原长，负值表示比未断时更近）、gapM（间距减两粒子半径和）、contact（gapM<0）、normalSpeedMs（沿弹簧轴的相对速度，正为张开）、shearSpeedMs（垂直于轴的相对速度大小）。给出 reference（与当前检查点粒子数和弹簧完全一致的更早检查点，通常是 seedImpact 的结果）后，另有 openingFromReferenceM、shearDisplacementM、shearVectorM、mixityRad = atan2(剪切, 张开) 和 mode。

mode 取 closed、open、mixed、sheared。无参考时只有 closed（aperture ≤ 0）和 open。有参考时：剪切不超过 1e-9 倍原长且张开不大于 0 为 closed，否则按 mixity 小于 π/8 为 open，小于 3π/8 为 mixed，其余为 sheared。两个角度是约定，不是物理量。

证据：把立方体一根 x 向弹簧的一端移到间距 (1.2, 0.1, 0)，aperture 等于 √1.45 − 1，参考位移张开 0.2、剪切 0.1、mixity 为 atan2(0.1, 0.2)、mode 为 mixed；法向速度与剪切速度和独立手算一致；无参考时剪切量为 null。不动为 closed，张开 0.3 为 open，横向 0.3 为 sheared，压入 0.2 时 aperture 与 gap 均为 −0.2、contact 为真，压入同时有横向位移仍为 sheared。粒子数或弹簧列表不同的参考抛出异常。

限制：检查点没有保存原始弹簧方向，所以不给参考就无法得到剪切位移，只有速度。参考几何的刚体转动没有被去掉，整体转动会计成剪切；shearSpeedMs 同样含刚体转动的 ω×r 项。

### 4. 单面牵引力 crackTractions

API：`crackTractions(cp, {frictionCoefficient?})` 返回 areaM2、stiffnessNpm（完整弹簧刚度 k = μ(c/rest)²）、contactForceN（积分器现在沿轴施加的力，拉为正，只有重叠才推，所以不大于 0）、normalTractionPa、springTractionPa（断弹簧在当前间距若仍存在会承受的牵引力）、strengthPa（k·strain·rest/面积，弹簧断裂时的牵引力）、shearTractionPa 与 frictionCapacityPa。

证据：立方体里 μ=0.5 kg、c=10 m/s、rest=h=1 m，所以 k=50 N/m。压入 0.1 m 时接触力为 −5 N，牵引力为 −5/A，强度为 50×0.05/A；拉开 0.2 m 时接触力为 0，而弹簧牵引力为 50×0.2/A。给摩擦系数 0.6 后摩擦承载力为 0.6×5/A，不给则为 null。独立交叉验证：把分辨率 3 的格点球整体压缩到 0.9 倍并断开所有弹簧，按面元求和的接触能等于 `inspectImpact` 的 elasticJ（1e-10 内）。负摩擦系数抛出异常。

限制：offline.ts 只有中心力，没有切向力，所以 shearTractionPa 恒为 0，这是模型的结论而不是测量。摩擦承载力是外加的库仑假设，不是积分器施加的力。阻尼器的力和引力不在牵引力里。

### 5. 单面断裂能 crackEnergies

API：`crackEnergies(cp)` 返回每面元的 failureEnergyJ（½k(strain·rest)²，弹簧断裂时记账功的下界）、contactEnergyJ、fractureEnergyJm2（对断裂面积，两个面合计）、surfaceEnergyJm2（一半，每个自由面），以及 totalFailureJ、totalContactJ、dissipatedJ（Grain.dissipatedJ 之和，包含阻尼热）、shareOfDissipated、unbooked 和 meanFractureEnergyJm2。

证据：立方体一根弹簧的 failureEnergyJ 恰好是 0.5×50×0.05² = 0.0625 J，每面积与面元面积一致。真实无阻尼碰撞（两个分辨率 2、失效应变 0.02 的天体，积分到 0.6 s）全部 48 根弹簧断开，unbooked 为假，下界之和不大于 dissipatedJ，占比 0.974，检查点内没有别的耗散来源。手工设 broken 而未积分时 dissipatedJ 为 0，unbooked 为真，报告“能量没有被记账”而不是编造数字。无断裂时 meanFractureEnergyJm2 为 null。

限制：积分器记账的是断裂那一步 dx 超出阈值的功，大于等于这里的下界，真实值无法从检查点恢复，所以只给下界。它是弹簧模型的格点能量，不是材料的断裂韧性；数值依赖分辨率和波速设定。

### 6. 连通断裂块 crackPatches

API：`crackPatches(cp, {joinFactor?})` 返回 patches 与 patchOf（每个弹簧所属块，未断为 −1）。每块有 id（面积降序，同面积按最小 link）、source、links、grains、areaM2、面积加权 centroidM、方向张量主轴 meanNormal 和 boundsM。

做法：两个面元共享粒子，或中点距离不超过 joinFactor（默认 1.5，与 seedImpact 的连线阈值相同）乘两弹簧平均粒子直径，则相连；只在同一 source 内相连；用空间哈希求近邻，不做 O(n²) 配对。

证据：沿 x=0 切开格点球得到一块，面积等于逐弹簧面积之和，质心 x 为 0，meanNormal 与 x 轴夹角小于 1e-6，边界在 x 方向为 0、在 y 方向超过 ±0.7；相距四个格距的两道平行切口是两块，面积大者排第一；两个互相接近的天体用同一平面切开，得到 source 为 0 和 1 的两块，未断弹簧的 patchOf 为 −1；joinFactor 为 0 抛出异常。

限制：间距小于 joinFactor×直径的两条平行裂缝会并成一块，这是分辨率极限。不同天体之间的接触面不在内。块是弹簧级的连通，不是几何曲面的连通。

### 7. 块最佳拟合平面 patchPlanes

API：`patchPlanes(cp, {joinFactor?})` 返回每块的 patch、areaM2、centroidM、normal（z>0）、basis、residualRmsM、inPlaneRmsM（大者在前）、flatness（残差除较小面内展宽，0 为平整）和 normalDeviationRad（面积加权的单面元轴与块法向的平均夹角）。

做法：面积加权的中点协方差，最小主轴为法向。非共线中点少于三个时退回面积加权平均面元法向（basis 为 facet-normals，inPlaneRmsM 与 flatness 为 null）。

证据：分辨率 10 的格点球沿 x、(1,1,0)/√2、(0.6,0,0.8)、(0.5,0.5,√½) 四个方向切开，拟合法向与真值的夹角分别为 0°、0°、1.2°、0.6°（测试阈值 3.4°）；残差 rms 不大于 0.05 m，flatness 不大于 0.11。同样切口里的单面元轴最多偏 45°、60°、82°、82°，平均偏 29° 到 46°，所以拟合是第 1 项的实质改进。单个弹簧的块使用 facet-normals，得 [1,0,0]。

限制：中点云的厚度由格点决定，残差 0.03 到 0.05 m 约为格距的 0.3 到 0.5 倍。曲面裂缝会被拟合为切平面，flatness 变大才是曲面的标志。

### 8. 碎片界面图 fragmentInterfaces

API：`fragmentInterfaces(cp)` 返回 FragmentGraph：fragments（下标同 remnants 的 bondedFragments，含 source、粒子数和质量）、interfaces（碎片对、面积、面元数、从前一碎片指向后一碎片的单位 meanNormal）、internalFacets 与 internalAreaM2（两端仍属同一碎片、没有分开任何东西的断键）、components 和 cycles = 界面数 − 碎片数 + 连通分量数。

证据：沿 x=0 切开的格点球得两个碎片、一个界面、没有内部断键，界面面积与第 2 项一致，法向为 +x（碎片 0 含最负 x 的粒子 0）；x=0 与 y=0 两刀得四个象限，因为面对角弹簧穿过象限对角，六对碎片全部相邻，cycles 为 3；分辨率 4 的两个天体，其中一个切成两半，碎片 source 为 0、1、1，components 为 2、cycles 为 0；单根断弹簧而整体仍连通时界面为空、内部断键为 1。

限制：碎片只由未断弹簧连通性定义，引力束缚见 remnants 的 boundClusters。cycles 反映的是格点相邻关系，在对角弹簧存在时象限图是完全图，不是几何拓扑不变量。

### 9. 块的拓扑分类 classifyPatches

API：`classifyPatches(cp, {joinFactor?})` 对每块返回 kind、facets、separatingFacets、separatedAreaM2、separatedFraction、fragmentPairs 和 exposedFacets。separating 表示块中有面元的两端分属不同碎片；surface-breaking 表示没有分开任何东西但触及配位不全的粒子；internal 表示都没有。

证据：贯穿的 x=0 平面是 separating，分离占比恰好 1，碎片对 [[0,1]]；只切 y>0.3 的半平面时球体仍连通，是 surface-breaking，分离面积为 0 且 exposedFacets 大于 0；球心附近半径 0.3 的小圆片是 internal，没有触及表面粒子；半平面再加一刀 y=0.6（x>0）切下一个角，得到单个 separating 块，分离占比严格在 0 和 1 之间，只分开一对碎片。无断裂返回空数组。

限制：“暴露”用配位数不足判断，即粒子的弹簧总数（含已断）少于该天体的最大值，是格点启发式，不是真实的表面检测。表面粒子恰好配位完整的格点点（极少）会被当作内部。

### 10. 裂缝组构与强度 crackFabric

API：`crackFabric(cp, {dipBins?, azimuthBins?})` 返回 facets、areaM2、volumeM3（Σ(2r)³，格点体积估计）、intensityPerM（P32 = 面积/体积，1/m）、面积加权方向张量 tensor（迹为 1）、principal（降序特征值和轴）、anisotropy（最大减最小特征值）、dominantNormal 和 dip×azimuth 面积直方图（默认 6×8）。

证据：x=0 切面的张量迹为 1，主方向与 x 轴夹角小于 1e-9，anisotropy 约 0.52（分辨率 10；斜面为 0.25 到 0.31），特征值之和为 1，面积等于第 2 项，直方图总面积与之相等；面积在倾角较小的三个桶里不到一半。全部弹簧断开的格点球因立方对称，三个特征值各为 1/3（1e-10），anisotropy 小于 1e-9。只有一根 z 向弹簧时 anisotropy 为 1、dominantNormal 为 [0,0,1]。没有断裂时 tensor 与 principal 为 null、强度为 0；dipBins 为 0 抛出异常。

限制：水平面倾角为 0，倾向无定义，记作 0。体积是格点估计，球体偏差随分辨率减小。方向张量是二阶统计，不能区分两组相交的裂缝和一组弯曲的裂缝。

## 便捷入口

`analyzeCrackSurfaces(cp, options)` 在同一次重建上运行第 1 到 10 项，返回 facets、areas、kinematics、tractions、energies、patches、planes、interfaces、topology、fabric；每个字段与单独调用的结果相等（测试用 toEqual 核对，并检查块面积之和等于断裂总面积，结果修改后不会影响再次计算）。非法检查点（版本、质量、原长、重复弹簧、负耗散、重合粒子）和非法选项一律抛出 RangeError。

## 整体边界

这是示意性的弹簧晶格力学分析，不是已验证的行星撞击断裂模型。面积来自统计标定，坐标轴平面偏低约 20%；能量是下界；剪切只在有参考或速度时才可测，并含刚体转动；检查点没有温度、孔隙、熔体和各向异性强度，所以不涉及任何材料科学结论。多天体并列时每个天体独立标定面积，不同天体的碰撞接触面不被当作裂缝。
