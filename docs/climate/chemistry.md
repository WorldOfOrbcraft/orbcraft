# 地质气候化学：碳循环、CO₂/CH₄/O₂ 与氧化

模块：`src/simulation/climateChemistry.ts`（由 `simulation/planet-climate` 重新导出）。

本模块只属于“示意模拟”层：给出有限储库、守恒的反应网络和辐射强迫，用来检验“如果……会怎样”的假设。
它不是任何真实年代的重建，不内置历史输入，没有地球默认值，也不含同位素。
`illustrativeCarbonCycle()` 返回一组数量级接近地球的假想库存，仅作起点，其来源字段写明“not a reconstruction”。

## 约定

- 时间用儒略年（`CHEMISTRY_YEAR_S = 31557600` s），量用 mol，温度用绝对 K。
- 气候步长是秒、化学步长是年；`stepClimateChemistry` 负责换算。
- 水是未跟踪的储库。氧化还原用电子当量计数：每个碳上 CO₂ = +4、有机碳 = 0、CH₄ = −4；每个 O₂ = +4。

## 储库（全部有限、非负）

| 名称 | 含义 |
| --- | --- |
| `co2` `ch4` `o2` | 大气中的量（mol） |
| `oceanC` | 海洋溶解无机碳 |
| `carbonate` | 地壳碳酸盐中的碳 |
| `organic` | 埋藏有机碳 |
| `mantleC` | 地幔碳 |
| `reducedCrust` `oxidizedCrust` | 地壳还原剂库及其被氧化后的量（电子当量） |
| `escapedH` | 逃逸到太空而不再可得的还原剂（电子当量） |

背景气体 `background`（如 N₂）不参与反应，只决定摩尔分数和气压。

## 反应

每个过程只在配置里给出该过程时才启用，可任意组合。

| id | 计量关系 | 速率 |
| --- | --- | --- |
| `oceanExchange` | CO₂ ⇌ 海洋 C | 向平衡比 `oceanToAtmosphere` 弛豫，可选温度溶解度尺度 |
| `silicateWeathering` | CO₂ → 碳酸盐 | `molPerYr · 可风化性 · (CO₂/ref)^β · exp((T−Tref)/尺度)` |
| `carbonateMetamorphism` | 碳酸盐 → CO₂ | 一阶，乘火山活动 |
| `carbonateSubduction` | 碳酸盐 + a·还原壳 → 地幔 C + a·氧化壳 | 一阶，乘火山活动；a = 4 − 地幔氧化态 |
| `mantleDegassing` | 地幔 C → (1−f)CO₂ + f·CH₄ | 一阶，乘火山活动；f = (4 − 氧化态)/8 |
| `organicBurial` | CO₂ → 有机碳 + O₂ | `molPerYr · (CO₂/ref)^γ` |
| `organicWeathering` | 有机碳 + O₂ → CO₂ | 一阶，乘 `(O₂/ref)^δ` |
| `methanogenesis` | 2 有机碳 → CH₄ + CO₂ | 一阶，被 O₂ 抑制 |
| `methaneOxidation` | CH₄ + 2 O₂ → CO₂ | 一阶，随 O₂ 饱和 |
| `methanePhotochemistry` | CH₄ → CO₂ + 8 `escapedH` | 一阶，被 O₂ 遮蔽（缺氧大气的甲烷损失，氢逃逸记账） |
| `crustOxidation` | 还原壳 + ¼ O₂ → 氧化壳 | 一阶，随 O₂ 饱和；还原壳耗尽后氧才积累 |

另可通过 `reactions` 追加自定义反应。构造时会检查每条反应的碳守恒与氧化还原守恒，不守恒的直接抛 `RangeError`。
速率非有限、或不可逆反应出现负值时同样抛错。

## 守恒与有限性

- 每个反应的反应度按顺序施加，并被反应物余量限制，储库不会为负。
- 外部输入只能经 `addExternal(id, mol)`（例如撞击物），并记入账本。
- `inspect()` 给出碳与氧化还原的总量、相对“初始值 + 外部输入”的误差（应只有舍入误差）、各反应累计反应度。
- `snapshot()` / `restore()` 可逐位复现。

## 时间步

采用带自适应子步的中点法：净变化与周转时间都限制子步，中点越界时退回欧拉斜率。
`advance` 返回 `limited`，表示子步数上限迫使步长超出精度要求，此时结果仍守恒但精度下降。

子步只依据储库的量选取。随时间变化的输入（`volcanicActivity`、可风化性函数、温度函数）如果变化得比储库快，
须设置 `maxStepYr` 小于其变化时间尺度。

## 辐射强迫与气候驱动

强迫相对基线（默认为初始大气，可用 `forcing.baselineMol` 覆盖），基线处恰为 0。

- CO₂：`5.35 · ln(x/x₀)` W/m²（Myhre 等，1998）。系数可改，设 0 关闭；基线没有 CO₂ 时默认关闭。
- CH₄：`0.036 · (√M − √M₀)`，M 为 ppb（同上，不含 N₂O 重叠项）。
- 自定义气体：`forcing.custom` 中给出 `wm2(现值, 基线)`，各项相加。

拟合只在 `calibration` 范围内可靠（默认 CO₂ 100–2000 ppm，CH₄ 0.05–5 ppm）；超出时 `outsideCalibration` 为真，不做截断。
摩尔分数含背景气体，因此补充任何气体都会稀释其他气体。

`chemistryDriver(chem, {base, scale})` 返回 `ClimateDriver`：把当前气体强迫加到宿主通量的 `externalWm2` 上，
其余字段原样透传。驱动器只读，不推进化学；宿主在气候步之间调用 `advance`，或用
`stepClimateChemistry(chem, state, dtS, {world, land})`。后者取等面积网格的平均地表温度（可只取陆地列）。

```ts
const chem = createClimateChemistry(illustrativeCarbonCycle())
const driver = chemistryDriver(chem, {base: myDriver})
// 每个气候步之后：
stepClimateChemistry(chem, state, dtS, {world, land: true})
chem.addExternal('co2', 5e16)      // 假想的一次性 CO₂ 脉冲，进入账本
```

## 适用界限

- 强迫是全球均匀的外部热通量，没有区域、季节或云反馈。
- 风化温度依赖、火山活动、各速率常数都是可调假设，不是实测。示意库存使初始状态在参考温度下恰为稳态，
  其甲烷源仅指地质净源。
- 没有同位素、没有海洋酸碱平衡细节、没有水的收支；这些如需要，应以自定义反应或后续模块加入。
- 地球“假说”应由使用者明确给出输入与来源，本模块不提供未经证实的历史时间序列。
