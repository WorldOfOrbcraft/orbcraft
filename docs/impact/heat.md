# 撞击加热、碎块冷却与羽流灯光

源码：`src/physics/impact/cooling.ts`、`src/physics/impact/plume.ts`。测试：`tests/unit/impact-heat.test.ts`、`tests/unit/impact-heat-plume.test.ts`。

迁移自 Doomsday 的 `engine/heating.ts`、`art/cooling.ts`、`art/plume.ts`（只读参考）。全部改为 SI：时间秒、长度米、温度开尔文、比能量 J/kg、能量 J、质量 kg。
不依赖任何游戏单位（`KM_PER_UNIT`、`SECONDS_PER_UNIT` 等）、内容表或渲染器。天体和碎块用结构类型传入。
长度单位由调用者决定：位置可用任意单位，羽流灯光用 `metresPerUnit`（默认 1）换算。
内部只引用 `../radiativeCooling`、`../shockPlume` 和同目录的 `impactFluid`（熔化能常量）。
公开入口为 @dajiaohuang/orbcraft/physics/impact-heat。

## 十项可复用能力

1. **比冲击能 `specificImpactEnergy(energyJ, totalMassKg)`**（迁移）。碰撞对质心系动能除以总质量，单位 J/kg。质量非正或能量非有限时返回 0。
   证据：`impact-heat.test.ts` 的“space heat…”：等质量 4 km/s 对撞得 v²/8 = 2 MJ/kg。
   限制：能量由调用者按质心系算好。不区分对心与斜撞，法向分量的处理见 `impactFluid`。

2. **熔化份额 `impactMeltShare(specificEnergy, {ejectaShare, meltEnergyJPerKg})`**（迁移，原 `impactHeat` 去掉游戏分支）。
   公式 `min(1, (1−ejectaShare)·e / MELT_ENERGY_J_PER_KG)`。`EJECTA_SHARE = 0.5` 对应 Orbcraft 碰撞解算器的默认值。
   熔化能 1.9 MJ/kg（300 K 升到 1800 K 液相线，加潜热 4×10⁵ J/kg）直接取自 `impactFluid.ts`，两处不重复定义。
   证据：“space heat”“opening Earth–Mars breakup”（3.009 MJ/kg 得 0.792）。
   限制：均匀加热的上限，真实撞击熔体集中在接触点附近（见第 6 项）。只算熔化，不算汽化。街机预设中的“展示响应”分支没有迁移，因为它没有物理单位。

3. **熔化份额的逆运算 `energyForMeltShare(share, options)`**（新增）。给定要熔化的份额，求所需比能量，供按目标反推撞击速度或质量。
   证据：“energy for a melt share inverts the share”（往返误差 1e-12；`ejectaShare = 1` 返回 Infinity；负份额返回 NaN）。
   限制：份额大于 1 按 1 处理。参数不合法返回 NaN，不抛异常。

4. **加热焓到温度与熔体份额 `heatedRock(heatJPerKg, material, startK)`**（新增）。依次是升到固相点的显热、熔化平台、熔体显热。
   与 `radiativeCooling` 共用同一个焓定义。测试断言 `c·ΔT + L` 恰好等于 `MELT_ENERGY_J_PER_KG`，所以加热的终点就是冷却的起点（`MELT_K`）。
   证据：“heat to temperature”（显热、平台、半熔、全熔、过熔、起点高于熔点的情形）。
   限制：单一熔点，没有固相线与液相线之分，不含汽化、相变压力依赖和铁相。热容、潜热取 `IMPACT_MELT` 默认值，可替换。

5. **可见光份额 `visibleShare(temperatureK)`**（迁移）。Draper 点 798 K 以下为 0，上方 120 K 内按 smoothstep 升到 1，两端斜率为 0，灯光淡出时不会突变。只用来乘发光体的发射率，不改它的温度。
   证据：“visible share of a glow fades smoothly”（单调、中点 0.5、NaN 为 0）。
   限制：120 K 宽度是作者设定。依据是 Planck 在 0.6 µm 处 800 到 920 K 间可见带占比约涨 50 倍，不是对眼睛响应的拟合。

6. **按距离分配熔体 `shockMelt(fragments, melt, contact, exponent)`**（迁移）。峰值冲击压随距离按 r^−2 衰减，熔体份额随之按距离分配。
   二分求尺度，使质量加权平均恰为整体 `melt`，能量收支不变，只改落点。无位置、单个碎块、全熔时退回均匀份额。不修改输入。
   证据：“melt of a breakup concentrates…”（均值 1e-9、近处多于远处、已知接触点、不等质量、陡衰减、输入不变）。
   限制：指数 2 和近场下限 0.25 倍均距是作者设定的模型，不是拟合。结果仍是每个破片的单一份额，没有碎块内部的梯度。

7. **共享冷却曲线 `createFragmentCooling().curve(fragment)`**（迁移，新增 `material`、`curveLimit` 选项）。
   `radiativeCooling` 'crust' 表面，初温 `MELT_K`，材料 `IMPACT_MELT`（密度 3300、热导率 3、发射率 0.95）。
   曲线按半径四分之一倍频程和十六分之一熔体份额分桶并共享，LRU 淘汰（默认 128 条）。
   证据：“curves are shared by melt step and size and kept LRU”“shared curve is the library curve of the bucketed size”。
   限制：表面温度在数小时尺度上基本不依赖半径，所以分桶可行；长到内部冷却起作用的时间尺度上，分桶会带入误差。没有半径的碎块、熔体份额低于 1/32 的碎块，不给曲线。

8. **暴露时钟与热记录生命周期 `add / exposed / sync / size / meltOf / melt`**（迁移）。
   碎块在母体破裂面打开（`REVEAL_ALLOWANCE_S` = 3600 s，可调）后才对外辐射。`exposed` 标志用于部分破碎、碎片立即暴露的情形。
   `exposed(f)` 给出表面温度和显示热度（熔体份额乘 Draper 点到熔点之间的位置）。
   `sync` 回卷时丢弃之后才诞生的记录，已冷却的记录保留以便回看，不计入 `size`，表满时最先被淘汰。
   证据：“cooled fragments leave the count”“partial disruption exposes hot ejecta immediately”“opening of a shell waits for the reveal allowance”“bad times and melts add nothing”。
   限制：碎块上限 256、母体上限 64。揭示余量是作者设定，不求解断裂前沿。

9. **冲击羽流表 `impactPlume(hit, struck, impactor)`、`groundOf(material)`、`plumeTables`**（迁移，输入改为 SI）。
   接触点能量与速度、被撞天体半径与质量（重力 `G·M/R²`）、撞击体密度，生成 `shockPlume` 表（含弹道回落和落地毯）。
   相同输入共享同一张表（LRU，32 张）。气态巨行星和恒星没有地面，返回 undefined，非法输入也返回 undefined。
   证据：“plume tables of identical impacts are shared and bounded”“breakup of a gas giant or a star draws no silicate plume”。
   限制：平直重力、无大气、无拖曳、无横向扩展。当 u²/2g 与天体尺度相比不可忽略时，结果偏离真实（见 `shockPlume` 模块说明）。“有无地面”只看材料字符串，不判断表面是否被海洋覆盖。

10. **羽流灯光时间线 `createImpactPlumes({limit, metresPerUnit})`，以及 `domeEnd / blanketEnd / plumeEnd`**（迁移，新增 `metresPerUnit`）。
    输出圆顶与落地毯两类点光源，发射率乘 `visibleShare`，在 Draper 点附近平滑熄灭。
    接触点随碎块质心轨迹 `track` 移动，轨迹消失后停在最后位置。
    回卷会丢弃尚未诞生的羽流，已熄灭的保留并在时钟回到其生命期内时重新点亮。重放同一次破碎只留一个羽流。表满时淘汰当前辐射功率最小的，而不是最旧的。
    证据：“lights fade smoothly”“full plume table gives up the plume that radiates least”“rewind relights a cooled plume…”“the light follows its pieces…metresPerUnit”“plume ends”。
    限制：只用于显示，不接模拟或存档。接触点位于被撞天体中心（法线为零）时不生成羽流。不含大气散射、光照遮挡、多次撞击叠加的相互作用。

## 与 Doomsday 的差别

- 去掉：`SECONDS_PER_UNIT`、`KM_PER_UNIT`、`MASS_UNIT_KG` 等换算，`planetMaterial` 和 `Planet`、`Glow`（`starlight`）类型，`OrbitalImpact` 和 `DebrisCoolingCurve` 的依赖。
  `radiativeCooling` 返回的 `CoolingCurve` 本身就满足调用方的“`at().surfaceK` 加 `secondsTo`”。
- 新增：第 3、4 项，以及 `createFragmentCooling` 和 `createImpactPlumes` 的选项参数。
- 数值行为保持不变，端口测试按 SI 重写后全部通过。
- 范围声明：这里是示意性的显示模型，能量收支与辐射定律是物理，空间分配、淡出宽度和揭示余量是作者设定，不能当作科学结论引用。

## 验证

```
rtk bun test --timeout 60000 tests/unit/impact-heat
```
