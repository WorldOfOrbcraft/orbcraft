# 通用行星气候实验室

公共入口为 `@dajiaohuang/orbcraft/simulation/planet-climate`。采用经度和纬度正弦等间距的等面积网格，行从北向南，列从西向东，格心东经为正。所有时间为秒，温度用 K，深度用 m，压强用 Pa，液体、冰和蒸气库存用 kg/m²。每列可有不同的物质和层数，不依赖地球地图。

~~~ts
import {climateScenario, advanceClimate, stepClimate, renderClimateGlobe} from '@dajiaohuang/orbcraft/simulation/planet-climate'
const {world,state}=climateScenario('titan',72,36)
const run=advanceClimate(world,state,86400)
const {cloud,airEastMs,airNorthMs}=stepClimate(world,run.state,3600)
const pixels=renderClimateGlobe(world,run.state,{width:512,height:512,cloud,airEastMs,airNorthMs,vectors:'air'})
~~~

## 模块边界

1. [情景](scenarios.md)负责初值。用户可传入地形，或直接构造 ClimateWorld 和 ClimateState。层内体积分数与气体质量分数分别归一。通过 pressurePa = 0 和空 gases 定义真空。没有挥发物时设 volatile = null 并清空三种库存。各层固定热容量，厚度和密度决定热惯性。海洋标记控制水平输运，岩层、内核和深海使用相同的垂直热阻接口。
2. 日照包含偏心率、倾角、近日点、昼夜和同步自转。日均模式按行计算，瞬时模式按格计算。驱动函数可逐格覆盖光照透射率、流函数、反照率、长波光学厚度和外加热量。自转和公转参数独立指定。rotatingStar 将带星斑的恒星盘面积分成半长轴处的辐照度，交给 stepIrradiatedClimate 后只应用一次轨道距离修正。
3. 大气采用单层灰体，挥发物使用定潜热近似，云量取饱和度代理值。地表和空气交换显热与潜热。表层按熔点投影到固液平衡，冰量反馈反照率。冰流按表面高度差扩散，非冰川应力方程。同一个网格可含不同物质，不同挥发物不跨格交换。
4. 速度由参数化流函数和温差诊断，气流和洋流沿格面搬运能量，陆地阻断洋流，极点封闭。没有直接求解三维动量、盐度环流和湍流。内部热源包括体积放射热、潮汐热和底边界通量。stepClimate 返回实际步长，advanceClimate 按稳定步长推进并核算总能量与挥发物残差。高梯度输入仍可能需要调小 maxStepS。
5. [气候化学](chemistry.md)可通过 stepClimateSystem 双向连接温度与气体相对强迫。保持基准不透明度固定，避免重复计算温室效应。实验室中 CO₂ 和 CH₄ 倍数指示意储库的初值倍数，调节时重置化学历史。高级 JSON 修改结构与状态后关闭附加化学。自定义反应由 API 指定。

## 证据边界

[恒星结构与辐照](stars.md)包括多方球和光球模型。旋转星斑改变接收端辐照度，未模拟磁流体发电机。[巨星](giants.md)使用独立的大气柱模型。实验室中推进的是各情景的简化辐射层，不等同于整颗恒星或巨星的三维内部演化。

## 离线界面

在仓库根目录运行 `rtk proxy bun tools/build-climate-lab.ts` 生成 `artifacts/climate/orbClimateLab.js`，下游按需导入同一份浏览器产物。调用 `await window.openOrbClimateLab({scenario:'titan',host:'Solar'})`，关闭后 Promise 完成。配置对象可选 hazeDepth。实验不会改动宿主的地图、化石证据、轨道或存档。运行浏览器回归时检查九种情景的场值和关闭行为。

[成冰纪研究综述](https://pmc.ncbi.nlm.nih.gov/articles/PMC5677351/)与[古元古代氧化和冰期年代研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC5338422/)提供不同事件的背景。地貌和气体库存均为情景参数，不能凭情景输出判断古代冰期的唯一成因、动物存在或化石分布。气体相对强迫参考 [IPCC AR5 补充资料](https://www.ipcc.ch/site/assets/uploads/2018/07/WGI_AR5.Chap_.8_SM.pdf)，远离参考浓度时须另行标定。[NASA 泰坦资料](https://science.nasa.gov/saturn/moons/titan/facts/)提供现实参照，单一有效挥发物没有解析甲烷与乙烷的混合相图。

[渲染说明](globe.md)列出可用场和图例。球面着色只展示格网，地形明暗不参与计算。运行 `rtk proxy bun tools/benchmark-sun.ts` 在相同缓冲复用条件下测量日照，逐格比对八个日期，结果不代表整套系统的加速比。
