# 相对论频移与多频段输运

从 `@dajiaohuang/orbcraft/physics/relativity` 导入 `spectralShift`。频率用 Hz，光子能量用 J，速度用局部正交标架下的 v/c。频移因子 g 为接收频率除以发射频率。

1. `createSpectralGrid` 和 `remapSpectralSpectrum` 按对数频率区间的重叠量搬运频谱。
2. `reconstructSpectralProfile` 提供限斜重建。双矩模式单独从光子数和能量约束重建。
3. `computeDopplerShift` 同时返回频移和光行差方向。`remapDopplerSpectrum` 支持角分布近似。
4. `computeLapseShift` 适用于静止观测者的引力频移。存在平移项时应核对 `computeStationaryMetricShift` 所需标架。
5. `evolveCosmologicalSpectrum` 接受尺度因子或均匀平直 FLRW 的 W = 1/a。物理数密度和能量密度分别随 g³、g⁴ 缩放。
6. `computeSpectralBudget` 分开统计能量和光子数，包含频移做功和密度稀释。
7. `estimateWindowTruncation` 估计有限频窗损失。多步预算把各次边界通量换算到末时刻。
8. `remapMultigroupMoments` 对多组 M1 辐射矩做频移并限制通量。M1 无法分辨相交的独立光束。
9. `composeShiftChain`、`invertShiftChain` 和 `applyShiftChain` 支持组合频移。逆因子无法恢复已逸出窗口的光子。
10. `evolveSpectralDrift` 用 Strang 分裂组合漂移和热弛豫。用时间步减半检查分裂误差。

双矩输入必须满足 hν低 N ≤ E ≤ hν高 N。当非负多项式无法拟合频带边缘的尖峰时，按 E/(hN) 处的单色线搬运该带。这保留两个输入矩，但不能恢复带内线宽。精细谱线应细化频率网格并检查收敛。守恒残差只检查收支，不能代替对谱形的验证。

运行 `rtk proxy bun test tests/unit/relativity-spectralShift.test.ts`。覆盖洛伦兹因子 1000 的往返、频带两端的尖峰、五步 FLRW 演化和边界收支。

## 批量处理固定频移

若输入本来就采用分段常数能量重建（PCM），两端都是流出边界，可以在多个不同频谱间复用同一份几何系数。

```ts
import {spectralShift as s} from '@dajiaohuang/orbcraft/physics/relativity'
const sourceGrid = s.createSpectralGrid(s.logFrequencyEdges(1e9, 1e16, 256))
const shift = s.preparePcmEnergyShift({sourceGrid, shiftFactor: 0.89})
const results = [3000, 6000].map(t => shift(s.projectPlanckSpectrum(sourceGrid, t).bandEnergies))
```

每次调用返回独立的能量、光子数数组和收支。输出共用只读网格，调用方不要修改网格数组。网格、频移、稀释因子或普朗克常数改变时重新准备。高阶、双矩、非流出边界仍用 `remapSpectralSpectrum`。这里沿用 FP64，未自动改变任何调用者的重建阶数。

运行 `rtk proxy bun tools/benchmark-spectral-shift.ts`，先逐值核对 32 组输入，再交替测量 9 轮，每轮 512 次从 256 到 192 频带的重映射，单列首次准备耗时。仅测进程内 TS 路径，独立的 Rust/CUDA 周期 M1 内核处理空间输运。
