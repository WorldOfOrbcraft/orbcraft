# 动态度规三维 GRMHD 与灰色 M1 辐射输运

模块入口：`src/physics/relativity/dynamicMetric.ts`（聚合 `dynamicMetricTypes.ts`、`dynamicMetricBssn.ts`、`dynamicMetricPhysics.ts`、`dynamicMetricSolver.ts`、`dynamicMetricFlrw.ts`）。
全部在 CPU 上用 `binary64`（`Float64Array`）完成，几何单位制 \(G = c = 1\)，度规符号 \((-,+,+,+)\)，Heaviside–Lorentz 电磁单位，零 React、浏览器或外部数据库依赖。本模块复用仓库既有 `spacetime*.ts`、`kerrFluid*.ts`、`kerrRadiation*.ts` 与 `radM1*.ts` 接口，未修改任何分配范围以外的文件。

## 10 项核心能力与公开接口

1. **BSSN 场到物理 3+1 ADM 度规与外曲率转换** — `bssnPointToPhysicalMetric`、`createBssnPhysicalPoint`、`DYNAMIC_METRIC_CAPABILITIES`
   - 将 24 分量 BSSN-W 场 \((W, \tilde{\gamma}_{ij}, K, \tilde{A}_{ij}, \tilde{\Gamma}^i, \alpha, \beta^i, B^i)\) 还原为物理 3+1 空间度规 \(\gamma_{ij} = W^{-2}\tilde{\gamma}_{ij}\)、逆度规 \(\gamma^{ij} = W^2\tilde{\gamma}^{ij}\)、体积元 \(\sqrt{\gamma} = W^{-3}\sqrt{\det\tilde{\gamma}}\) 与物理外曲率 \(K_{ij} = W^{-2}(\tilde{A}_{ij} + \frac{1}{3}\tilde{\gamma}_{ij} K)\)，并检验 Sylvester 正定性。
2. **BSSN 物理度规空间导数与 ADM/规范时间导数重建** — `sampleBssnMetricDerivativesAt`、`sampleBssnDynamicMetricAtIndex`
   - 复用 `bssnD1Centered`（含非周期边界单侧二阶安全差分）与链式法则计算物理空间导数 \(\partial_k\gamma_{ij} = W^{-2}\partial_k\tilde{\gamma}_{ij} - 2W^{-3}(\partial_k W)\tilde{\gamma}_{ij}\)、\(\partial_k\alpha\)、\(\partial_k\beta^i\)，并由 ADM 运动学 \(\partial_t\gamma_{ij} = -2\alpha K_{ij} + \mathcal{L}_\beta\gamma_{ij}\) 与切片/移位规范方程（或双切片有限差分）重建 \(\partial_t\alpha, \partial_t\beta^i, \partial_t\gamma_{ij}\)。
3. **BSSN 与 GRMHD 坐标、索引映射及图卡雅可比拉回** — `spacetimeIndexToFluidIndex`、`fluidIndexToSpacetimeIndex`、`createDynamicGridMapping`、`resampleBssnFieldsToFluidGrid`、`transformStressEnergyChart`
   - 桥接 `SpacetimeGrid` 的 z-major `(k * ny + j) * nx + i` 布局与流体求解器的 x-major `(i * nx2 + j) * nx3 + k`（含 `NG = 2` 幽灵层）及交错面布局；支持子域重采样与空间坐标系拉回变换 \(S'_i = J^a{}_i S_a, \; S'_{ij} = J^a{}_i J^b{}_j S_{ab}\)。
4. **时变 BSSN 切片空间与时间插值器** — `interpolateBssnMetricAt`、`createBssnSliceInterpolator`
   - 提供支持周期边界环绕/非周期钳位的三维三线性空间插值，以及跨离散 BSSN 快照序列的时间插值（支持三次 Hermite 保正定回退与线性插值），输出实现 `DynamicMetricProvider` 接口（兼容 RK 子步任意中间时刻查询）。
5. **流体守恒量中的时变度规做功项** — `fluidTimeMetricWork3D`、`valenciaEulerianWork3D`、`fluidDynamicMetricSource3D`
   - 计算时变度规下 Killing 能量密度 \(e = -\alpha T^t{}_t - D\) 的时间导数源项 \(s_{e,\text{metric}} = -\frac{\alpha}{2}T^{\mu\nu}\partial_t g_{\mu\nu} = E\partial_t\alpha - S_i\partial_t\beta^i - \frac{\alpha}{2}S^{ij}\partial_t\gamma_{ij}\)，并与 3+1 Eulerian / Valencia \(\tau\) 源项交叉校验。
6. **灰色 M1 辐射输运与时变度规做功项** — `evaluateDynamicKerrRadiation`
   - 复用 `evaluateKerrRadiation` 与 `kerrRadiationFrame`（Cholesky 正交标架）计算三向通量、特征波速和空间几何动量源，并补齐时变度规辐射能量做功项 \(s_{e_K,\text{metric}} = -\frac{\alpha}{2}R^{\mu\nu}\partial_t g_{\mu\nu} = E_{\text{rad}}\partial_t\alpha - F_i\partial_t\beta^i - \frac{\alpha}{2}P^{ab}\partial_t\gamma_{ab}\)。
7. **动态切片上的流体 + M1 辐射应力耦合与 BSSN 物质源适配器** — `coupleDynamicFluidRadiation`、`createDynamicMatterSource`
   - 在时变度规切片上调用 `coupleKerrRadiationSource` 进行刚性隐式后向 Euler 能量-动量交换（守恒 \(D, B^i, e + e_K, S_j + F_j\)）并投影联合应力张量 \(T^{\mu\nu}+R^{\mu\nu}\)；同时提供 `createDynamicMatterSource` 将流体+辐射基元量转换为 `SpacetimeEvolution3D` 所需的 `SpacetimeMatterSource`。
8. **给定动态切片上的三维守恒 ideal GRMHD 演化** — `DynamicMetricGrmhd3D`
   - 在每个 SSP-RK 子步时间 \(t_s\) 重新采样体心与交错面动态度规及 \(\sqrt{\gamma}(t_s)\)，演化密化守恒量 \(\sqrt{\gamma}(D, S_1, S_2, S_3, e, B^1, B^2, B^3)\)，结合 PLM 重构、HLL/LLF 黎曼通量、UCT/Flux-CT 散度控制（保持 \(\nabla\cdot(\sqrt{\gamma}\mathbf{B}) = 0\)）、空间几何源、时变度规做功源、原子回滚及包含 `metricWorkEnergy` 的全变量守恒账本。
9. **给定动态切片上的耦合灰色 M1 辐射-GRMHD 三维守恒演化** — `DynamicMetricRadGrmhd3D`
   - 在同一步长内对密化辐射矩 \(\sqrt{\gamma}(e_K, F_1, F_2, F_3)\) 执行 SSP-RK Rusanov 输运与时变度规辐射做功演化，随后在 \(t_{n+1}\) 切片上与 `DynamicMetricGrmhd3D` 执行隐式局域耦合，并给出联合能量账本 `jointEnergyBudget()`。
10. **解析膨胀宇宙（FLRW）动态切片生成与守恒验证基准** — `createFlrwDynamicMetric`、`generateFlrwBssnSlices`、`flrwScaleFactor`、`verifyExpandingUniverseEvolution`
    - 构造空间平坦 FLRW 解析动态度规（尘埃 \(p=3/2\)、辐射 \(p=2\)、指数 de Sitter、自定义 \(a(t)\)）与精确 BSSN-W 切片序列，自动核验磁化流体与辐射的解析标度律：
      \(\rho \propto a^{-3}\)、\(p \propto a^{-3\Gamma}\)、\(b^2 \propto a^{-4}\)、\(E_{\text{rad}} \propto a^{-4}\) 及能量账本残差。

## 守恒方程与约定

在一般时变 3+1 度规 \(ds^2 = -\alpha^2 dt^2 + \gamma_{ij}(dx^i + \beta^i dt)(dx^j + \beta^j dt)\) 下，密化守恒变量 \(\sqrt{\gamma} U\) 满足：
\[
\partial_t(\sqrt{\gamma} D) + \partial_d(\sqrt{\gamma} f_D^d) = 0, \qquad
\partial_t(\sqrt{\gamma} B^k) + \partial_d(\sqrt{\gamma} f_{B^k}^d) = 0,
\]
\[
\partial_t(\sqrt{\gamma} S_j) + \partial_d(\sqrt{\gamma} f_{S_j}^d) = \sqrt{\gamma}\left[\frac{\alpha}{2}T^{\mu\nu}\partial_j g_{\mu\nu} + \alpha G_j\right],
\]
\[
\partial_t(\sqrt{\gamma} e) + \partial_d(\sqrt{\gamma} f_e^d) = \sqrt{\gamma}\left[-\frac{\alpha}{2}T^{\mu\nu}\partial_t g_{\mu\nu} - \alpha G_t\right].
\]
当取平稳度规（\(\partial_t g_{\mu\nu} = 0\)）时，\(s_{e,\text{metric}} = 0\)，方程严格退化为 `kerrFluidPhysics.ts` 中的稳态 Killing 能量形式（可用 `wrapStationaryMetric` 包装任意 `KerrFluidMetric`）。

## 聚焦测试与可复现验证

运行单元测试：
```powershell
rtk bun test --timeout 30000 tests/unit/relativity-dynamicMetric.test.ts
```

10 项聚焦测试覆盖：
1. `bssnPointToPhysicalMetric` 在规范波与 Brill–Lindquist 数据上验证 \(\gamma_{ik}\gamma^{kj}=\delta_i^j\)、\(\text{tr}(K_{ij})=K\) 与 \(\sqrt{\gamma}\)。
2. `sampleBssnMetricDerivativesAt` / `sampleBssnDynamicMetricAtIndex` 在非线性规范波上验证空间导数 4 阶收敛与时间导数精确匹配。
3. 网格索引双向转换、子域重采样与球面→笛卡尔图卡拉回守恒 \(E\) 和 \(\gamma^{ij} S_i S_j\)。
4. `createBssnSliceInterpolator` 三次 Hermite 时间插值在尘埃 FLRW 上实现 4 阶时间收敛。
5. `fluidTimeMetricWork3D` 与 `valenciaEulerianWork3D` 在含非对角度规与非零移位下代数一致至 \(< 10^{-14}\)，均质时变度规下 Killing 能量守恒残差 \(< 10^{-12}\)。
6. `evaluateDynamicKerrRadiation` 在膨胀宇宙中给出精确 \(-HE\) 做功与带移位/lapse 时间导数校验。
7. `coupleDynamicFluidRadiation` 跨刚性区间守恒总能量与动量至 \(< 10^{-13}\)；`createDynamicMatterSource` 接入 `SpacetimeEvolution3D` 后与 Hamiltonian/Momentum 约束一致至 \(10^{-13}\)。
8. `DynamicMetricGrmhd3D` 在 BSSN 演化微扰切片与非均匀规范波切片上均保持 \(\max|\nabla\cdot(\sqrt{\gamma}\mathbf{B})| < 10^{-13}\) 及全 8 变量预算残差 \(< 10^{-11}\)。
9. `DynamicMetricRadGrmhd3D` 在含不透明度耦合的膨胀背景中实现联合能量交换失配 \(< 10^{-13}\)，无碰撞相对论光束保持 \(|\hat{F}|/E\) 并满足 \(E \propto a^{-4}\)。
10. `verifyExpandingUniverseEvolution` 在尘埃、辐射、de Sitter、BSSN 插值切片及实时 `SpacetimeEvolution3D` FLRW 切片上分别核验 \(\rho \propto a^{-3}\)、\(p \propto a^{-3\Gamma}\)、\(b^2 \propto a^{-4}\)、\(E_{\text{rad}} \propto a^{-4}\) 与 SSP-RK3 3 阶时间收敛。

## 局限性与适用边界

- **非全双向自洽爱因斯坦–GRMHD 演化**：`DynamicMetricGrmhd3D` 与 `DynamicMetricRadGrmhd3D` 在**预先给定的**动态 3+1 度规或 BSSN 切片序列上演化物质与辐射（`supportsSelfConsistentTwoWayBackreaction: false`）。虽提供了 `createDynamicMatterSource` 将流体+辐射投影回 `SpacetimeEvolution3D`，但未实现爱因斯坦约束初值联立求解，也未在 BSSN 内部 RK4 每个子步内同步积分流体/辐射偏微分方程。
- **单层均匀网格与无 AMR**：不支持自适应网格加密（`supportsAdaptiveMeshRefinement: false`）；当流体网格与 BSSN 网格不重合时依赖三线性空间插值（\(O(\Delta x^2)\)）。
- **无静态/动态视界内流或极轴特殊处理**：在强场动态穿刺附近若采用 `DynamicMetricGrmhd3D`，需保证切片内 \(\alpha > 0, W > 0, \det\gamma_{ij} > 0\)，未自动提供视界内切除（excision）。
- **辐射与状态方程范围**：沿用单群灰色 M1 闭合（不含频谱或偏振）和理想气体状态方程 \(1 < \Gamma \le 2\)；极冷高磁化区（\(p/\rho \lesssim 10^{-8}\)）在 `binary64` 原变量恢复下存在有限精度退化。
