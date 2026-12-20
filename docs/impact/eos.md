# 参数化状态方程与冲击关系

`src/physics/impact/eos.ts` 给出一组可序列化的状态方程（EOS）和冲击关系。全部量用 SI 单位：密度 kg/m³，压强 Pa，比内能 J/kg，速度 m/s。模块只依赖自身，不引入 DOM、React、数据库或游戏代码，不改写任何输入，也不内置任何材料。每个常数都由调用者给出。

与 [fluid.md](fluid.md) 的关系：`impactFluid.ts` 里的 `eos(ρ, e)` 和 `planarShock(up)` 固定为玄武岩常数，服务于那一个平板求解器。本模块不带材料，三类 EOS 与其他关系对任意参数通用，并且在玄武岩参数下与旧 `eos` 数值一致（见测试）。两者并存，互不替换。

## 类型

```ts
type ImpactEOS =
  | {kind:'ideal', gamma:number}
  | {kind:'stiffened', gamma:number, pInfPa:number}
  | {kind:'mieGruneisen', rho0KgM3:number, c0Ms:number, s:number, gamma0:number, q?:number}

evaluateEOS(eos, rho, u): {pressurePa:number, soundSpeedMs:number}   // u 为 J/kg
```

- ideal：p = (γ−1)ρu，c² = γp/ρ。
- stiffened：p = (γ−1)ρu − γp∞，c² = γ(p+p∞)/ρ。u 含 p∞ 的偏移，所以稳定条件是 u > p∞/ρ，允许 −p∞ < p < 0 的拉伸态。
- mieGruneisen：以线性冲击关系 Us = c0 + s·up 的主 Hugoniot 为参考。χ = 1−ρ0/ρ，pH = ρ0c0²χ/(1−sχ)²，eH = pH·χ/(2ρ0)，p = pH + G(u−eH)，G = Γ0ρ0^q ρ^(1−q)。q 缺省为 1（Γρ 为常数），q = 0 为 Γ 常数。能量零点在参考态（ρ0，p = 0），所以 u 可以为负。

三类方程在固定密度下都满足 p = a(ρ) + b(ρ)·u，正算、两个反算、Hugoniot 和等熵线都由这一结构推出。声速取等熵导数 c² = ∂p/∂ρ|u + (p/ρ²)·∂p/∂u|ρ。

## 十项能力

1. **可序列化联合类型与校验 `validateEOS` / `isImpactEOS`。** `ImpactEOS` 是纯 JSON 对象。`validateEOS` 返回规范化的新对象（丢弃未知字段，补 q = 1），参数越界抛出 `RangeError` 并指出字段。证据：JSON 往返与 9 类坏输入测试。
2. **正算 `evaluateEOS(eos, rho, u)`。** 返回压强和绝热声速。证据：ideal 与 stiffened 的闭式、p∞ = 0 时 stiffened 恒等于 ideal、Mie–Grüneisen 在参考态 p = 0 且 c = c0、在自身 Hugoniot 能量上与 pH 重合（相对误差 < 1e-12）。
3. **压强反算比能 `energyFromPressure(eos, rho, p)`。** 由 u = (p−a)/b 得出，b = 0（如 γ0 = 0）时抛出。证据：五组状态的往返误差 < 1e-10。
4. **压强与比能反算密度 `densityFromPressureEnergy(eos, p, u)`。** ideal 与 stiffened 取闭式，Mie–Grüneisen 在括号内二分求根，并用残差复核。假设固定能量下压强随密度单调上升。无根时抛出。证据：五组往返误差 < 1e-9，无根与负压的抛出测试。
5. **由 (ρ, p) 求声速 `soundSpeedFromPressure(eos, rho, p)`。** 给用压强作状态变量的调用者。证据：与 `evaluateEOS` 的声速相对差 < 1e-9。声速本身再用等熵线数值差分核对：dp/dρ|s 与 c² 相对差 < 1e-7（五个状态，含 q = 0.5 和负能量）。
6. **主 Hugoniot 状态 `hugoniotState(eos, ref, rho)`。** 由参考态（静止、在 EOS 面上）和压缩后密度，用 Rankine–Hugoniot 能量跃变给出压强、比能，并由质量与动量守恒得 Us = √(Δp/Δv)/ρ0、up = √(Δp·Δv)。证据：Mie–Grüneisen 精确满足 Us = c0 + s·up 与 p = ρ0·Us·up（< 1e-12）；理想气体满足 p2/p1 = 1 + 2γ(M²−1)/(γ+1) 与 ρ2/ρ1 = (γ+1)M²/((γ−1)M²+2)。
7. **按活塞速度求冲击态 `shockFromParticleSpeed(eos, ref, up)`。** 对 `hugoniotState` 的密度做括号二分，假设粒子速度随压缩单调上升，并以残差复核。up = 0 时返回参考态，冲击速度取声速。证据：与能力 8 的闭式在四个 up 上一致（< 1e-9），理想气体 600 m/s 的回算。
8. **线性 Us–up 闭式 `linearUsUpState(rho0, c0, s, up)`。** 只需三个常数：Us = c0 + s·up，p = ρ0·Us·up，ρ = ρ0·Us/(Us−up)，u = ½up²。Us−up ≤ 0 时密度发散，抛出。证据：与能力 7 对 q = 1 和 q = 0.5 的 Mie–Grüneisen 一致。
9. **冲击跃变审查 `checkShockJump(eos, pre, post, tol)`。** 返回守恒量推出的 Us 与 up、能量残差、两个状态到 EOS 面的距离、Lax 条件（前方超声速，后方亚声速）和原因列表。跃变本身有错时不抛出，只在 `ok = false` 中说明。证据：Hugoniot 态通过；能量被改 10% 时同时报能量不闭合与偏离 EOS 面；前后对调报“非压缩”。
10. **等熵压缩与膨胀 `isentropicProcess(eos, start, rhoEnd, steps)`。** ideal 与 stiffened 取精确幂律（pρ^−γ 与 (p+p∞)ρ^−γ 为常数），Mie–Grüneisen 用定步长四阶 Runge–Kutta 积分 du = p/ρ² dρ（缺省 256 步）。返回末态与声速。证据：幂律误差 < 1e-12；步数 8 与 16 的误差比大于 8，高于二阶收敛；压缩使比能和压强上升。

## 假设与限制

- **没有材料。** 模块不含任何材料常数。测试里的参数是合成值，只用于数学检验。唯一例外是一项交叉核对，它调用 `impactFluid.ts` 导出的玄武岩常数（来源见 fluid.md），确认两个实现在 χ < 0.9/s 的范围内给出同一压强与声速。
- **科学数据、设定与示意分开。** 本模块只提供关系式。参数是否对应真实材料，由使用者负责，并须自备出处。
- **适用域。** Mie–Grüneisen 的线性 Hugoniot 在 χ ≥ 1/s 发散，超出时抛出 `RangeError`，不像旧 `eos` 那样沿切线延续。理想与 stiffened 气体的单次冲击压缩有上限 ρ/ρ0 < (γ+1)/(γ−1)，超出时抛出。
- **不抛出静默值。** 密度不为正、能量非有限、声速平方不为正的状态都抛出 `RangeError`，不裁剪、不返回 0。
- **没有的物理：** 相变、熔融和汽化、强度、孔隙、电离与辐射、温度（没有热容模型，因此没有温度）。stiffened 的 γ 与 p∞ 在液体里只在窄压强范围内适用。
- **单调性假设。** 能力 4 和 7 的二分依赖单调性，参数异常（例如 q 很大）时可能失败，失败以 `RangeError` 报出而不是返回错误根。
- **只有一次冲击。** 参考态必须静止且在 EOS 面上。多次冲击、再冲击和释放波需要调用者逐段组合，能力 10 提供释放的等熵段。
- **验证范围。** 合成输入和数学一致性检查，尚缺实验 Hugoniot 数据或外部 EOS 库对照。

## 接入

从 `@dajiaohuang/orbcraft/physics/impact-continuum` 直接导入 `evaluateEOS` 等函数。
