# 三维灰色辐射磁流体

`CoupledKerrRadiation3D` 接管已初始化的 `KerrFluid3D` 的时间推进。以下算例在固定旋转黑洞外取一小块笛卡尔网格。采用 G = c = 1 的几何单位，温度尺度、辐射常数和不透明度为演示输入，未针对具体类星体标定。

```ts
import {
  KerrFluid3D, CoupledKerrRadiation3D, idealGasEos3D,
  cartesianKerrSchildMetric, constantOpacityModel,
} from '@dajiaohuang/orbcraft/physics/relativity'

const gas = new KerrFluid3D({
  metric: cartesianKerrSchildMetric(1, 0.85),
  eos: idealGasEos3D(4/3), cells: [6,6,6],
  domain: {x1:[3,4], x2:[0,1], x3:[0,1]},
})
gas.initialize(() => ({rho:1, p:0.4, v1:0, v2:0, v3:0, b1:0.01, b2:0, b3:0}))
const opacity = constantOpacityModel({kappaA:3, kappaS:1, radiationConstant:1})
const run = new CoupledKerrRadiation3D(gas, opacity,
  (x,y,z) => ({E:1+0.2*Math.sin(2*Math.PI*(x+y+z)), fx:0, fy:0, fz:0}))
for (let n=0; n<5; n++) run.step()
console.log(gas.time, run.energyBudget(), gas.diagnostics().radiationTotals)
```

## 数据约定

- 初值回调返回局部欧拉正交标架中的能量密度和三分量通量。空间度规按 γ = LLᵀ 分解，向量变换为 Lᵀv，协向量变换为 L⁻¹p。
- `radiation(i,j,k)` 返回单位固有体积的守恒量副本。时间分量为 Killing 能量密度 αE − βⁱFᵢ，空间分量为坐标协变动量。推进时按 √γ 加权。
- 第四参数为三个辐射周期边界开关，默认全部采用零梯度外推。周期方向的度规也应周期一致。流体边界单独指定。外推边界允许入射，不是真空条件。
- 第五参数设置隐式求解及闭合关系，默认 Levermore。不要给同一交换过程再指定流体外源。接管后只调用 `run.step()`，重新初始化流体后需重新创建耦合器。

## 误差与边界

三向通量使用一阶 Rusanov 离散，各面两侧共享同一通量。采用固定背景的坐标光速上界选步。输运后按局部固有时间 αΔt 做后向欧拉交换，物质承受相反的能量和动量增量。整体分裂为一阶，流体使用更高阶积分器也不会提高分裂阶数。时间步失败时撤销该步，可用更小的步长重试。

`energyBudget()` 的残差是当前辐射能量减初始值，再加累计净流出量和传给物质的能量。流体侧的外部源项、边界和密度下限修正需分别核对。固定背景不包含时空反作用。没有频谱、偏振、AMR 或厚介质扩散极限的准确性保证。面向小网格离线实验，大网格的内存与性能尚未标定。

运行 `rtk proxy bun test relativity-kerrRadiation` 验证正交变换、解析通量、刚性交换、光束网格加密、周期守恒和回滚。光束测试只验证平直背景的单方向透明输运。

运行 `rtk proxy bun tools/benchmark-kerr-radiation.ts` 检查 8³ 网格的首次初始化、每步耗时和 7 次重复测量的中位数。每轮推进 8 步，比较最终辐射能量，并检查流体与辐射侧的交换量是否一致。
