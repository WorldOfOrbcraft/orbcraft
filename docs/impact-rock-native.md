# 撞击碎块烘焙的 WASM 内核

`native/compute/impact_rock.rs` 是硬质碎块（岩石、洋壳、熔岩、金属、冰）逐像素烘焙的 Rust/WASM 内核。
用 `bun native/build.ts build impact_rock` 生成 `src/native/impact_rockBinary.ts`，加载器在 `src/native/impactRock.ts`。
接入点只有 `src/simulation/impactRock/pixels.ts` 的 `rockFieldJob`。公开 API、生成器的产出序列、固定种子下的布局和像素都不变。
`rockField`、`litPixels`、`heatPixels` 与 `createImpactRockPainter` 也不变。

## 分工

R220（边长 555 px，约 20 万覆盖像素）冷烘焙先按阶段计时，再决定迁移哪些阶段。下表是 JSC、P 核、同输入、含拷贝的中位数。

| 阶段 | TS ms | WASM ms（含拷贝） | 后端 | 理由 |
| --- | --- | --- | --- | --- |
| 第一遍（断裂面下包络、噪声、层理、坑、裂纹 → 高度与属性） | 26–52 | 17–31 | Rust `pass1` | 热点，快 1.45–1.7 倍 |
| 第二遍（法线、遮蔽、反照率、光泽、温度） | 20–30，JSC 混合材质去优化时 94–114 | 11–19 | Rust `pass2` | 快 1.5–1.9 倍。JSC 去优化时快 5 倍以上，见下文 |
| 覆盖率（四子行解析覆盖） | 1.6–2.4 | 未迁移 | TS | 占比小，含逐行排序 |
| 两次倒角距离 | 6.3–8.7 | 7.7–11.7 | TS | 曾实现 Rust 版，拷贝后不快，已删除 |
| 两尺度盒式模糊 | 2.7–6 | 未迁移 | TS | 滑动和在 JIT 中已足够快，拷贝会吃掉收益 |
| 受光 `litJob`（每个方位） | 7.4–9.5 | 9.1–13（场常驻、只传光照参数） | TS | 曾实现 Rust 版，两种引擎都更慢，已删除 |
| 热层 `heatPixels` | 2.3–4.1 | 未迁移 | TS | 每像素回调宿主的配色函数，内核替代不了 |
| RNG、噪声层、裂纹、陨坑、层理带、噪声瓦片 | <2 | 未迁移 | TS | 有种子的输入一律在 TS 中生成，数值传给内核，种子消耗顺序和位置不会漂移 |

受光还试过一处精确的提前退出：遮挡度达到 1 后跳出步进，结果逐字节不变。
两种引擎上 8 方位耗时变化都在噪声内（0.92–1.25 倍），按无实证收益撤回，TS 受光保持原样。

## 精度

内核逐运算复刻 TS 参考：Float64 运算、Float32 存储，运算顺序相同。`Math.round` 按半数向正无穷取整，`Uint8Array`/`Int8Array` 按模写入。
位运算的操作数都是远小于 2^31 的像素、瓦片或散列坐标，此时 `as i32` 与 ToInt32 一致。
`Math.hypot` 换成 `sqrt(x²+y²)`，`**2` 换成乘积，`Math.sin` 换成 std `sin`。回归集上没有任何值因此改变。

- `tests/unit/impact-rock-native.spec.ts` 记录了接入内核前 TS 实现的 FNV 哈希，覆盖 12 例 5 种材质、R5–R150。
  每例包括全部场数组、两个受光方位和一个热层。两种后端都必须复现这些哈希。
- 两种形状逐个用 `Object.is` 对比 TS 与 WASM 的所有场数组：一种带原星表皮（壳层、陨坑、表皮微坑），一种不带。
  每种形状覆盖 5 种材质和 R3、2^(14/3)、31.7、101.6 四个半径，含小数半径。全部一致。
- 基准每个热态用例先做同样的逐位校验，R6–R220、五种材质在 JSC 与 V8 下全部一致。
- 生成器每步产出的工作量逐项相同，交错推进两个作业、中途丢弃一个作业后结果仍与串行 TS 一致，输入形状和外观对象不被改动。

## 后端选择

`'auto'`（默认）：实例已驻留时任何尺寸都用内核。未驻留时，精灵像素达到 `IMPACT_ROCK_NATIVE_COLD_PIXELS = 128 × 128`
（半径约 51 px）且 `hasWasm()` 为真时才编译。没有 WebAssembly 或实例化失败时走 TS，结果相同。
`setImpactRockBackend('auto' | 'wasm' | 'ts')` 供测试和基准强制指定，目前只在 `src/native/impactRock.ts` 中，未进公开入口。

冷启动是独立进程首次烘焙的 7 次中位数，单位 ms，含模块编译。原始输出见 `.local/impact-rock-native/out/cold-{jsc,v8}.txt`。

| R | 边长 | JSC TS | JSC WASM | V8 TS | V8 WASM |
| --- | --- | --- | --- | --- | --- |
| 6 | 16 | 13.8 | 20.1 | 15.4 | 18.0 |
| 19 | 48 | 12.9 | 20.0 | 22.2 | 21.9 |
| 38 | 96 | 25.0 | 31.5 | 33.6 | 27.7 |
| 48 | 121 | 30.2 | 31.6 | 40.1 | 34.2 |
| 64 | 162 | 35.8 | 29.7 | 52.4 | 41.5 |
| 96 | 242 | 47.4 | 42.7 | 58.7 | 58.6 |
| 220 | 555 | 124.4（另一轮 127.2） | 84.5（另一轮 125.6） | 167.9（另一轮 147.4） | 109.4（另一轮 96.1） |

小尺寸首烘焙约 14 ms，主要花在 TS 噪声瓦片和 JIT 预热上。WASM 编译在 JSC 上另加约 6 ms。
JSC 在边长 121–162 持平，V8 在 96 左右持平，阈值取两者之间的 128。JSC 上 R220 冷启动收益不稳定，两轮分别为 1.47 倍和 1.01 倍，
原因是 WASM 分层编译需要时间。V8 两轮稳定在 1.5 倍左右。

## 内存

- 每次调用只拷入一个分块：第一遍 8 行，第二遍一个覆盖像素块及其上下各一行。只有噪声 mip 链（约 341 KiB）按实例常驻一次。
  R220 时线性内存峰值 2.7–4.3 MiB，与精灵数量和交错作业数无关。
- 线性内存超过 32 MiB 时，调用结束后丢弃实例并交还宿主。下次使用重新实例化已缓存的模块，默认尺寸下不会触发。
- JS 侧分配与 TS 路径相同，仍是同一组 `RockField` 数组。另有每个作业约 2 KiB 的参数块，以及分块拷贝时的临时视图。
- 生成模块 57.2 KiB（base64），wasm 本体 43 732 字节，含 std 的 `sin` 与 panic 支持。0.44 起它是单独的分块，按需导入，见下文“加载”。
- `impactRockKernelStats()` 返回当前与峰值内存、调用次数和丢弃次数。`releaseImpactRockKernel()` 立即丢弃实例。

## 加载（0.44、0.45）

0.44 起内核不在 `./simulation/impact-rock` 的首次加载中。`src/native/impactRock.ts` 及其 base64（约 26 kB gzip）
是单独的分块，按需导入：

- 精灵边长平方不小于 `IMPACT_ROCK_NATIVE_COLD_PIXELS`（128 × 128）且后端为 'auto' 或 'wasm' 时，第一次烘焙开始导入，
  本次仍走 TS 各遍，结果逐位相同。分块加载后的烘焙改用内核，第一次使用时同步编译。
- `loadImpactRockKernel()` 导入分块。有 WebAssembly 时解析为 true，没有时为 false。分块取不到时拒绝，之后再调用会重试。
  `impactRockKernelLoaded()` 报告是否已加载。想让第一次特写就用内核的页面，在烘焙前等待它一次。
- 0.45：`loadImpactRockKernel({compile: true})` 还会异步编译并实例化（`WebAssembly.compile`），第一次烘焙不再在调用线程上编译。
  它解析为实例是否就绪。编译失败时仍由原来的同步路径负责。
- 0.45：`preloadKernels([loadImpactRockKernel, …])`（`./view` 或 `./raster`）在首帧绘制后的空闲时间以 `{compile: true}` 运行这些加载器。
  何时使用见 docs/guides/gpu.md#preload-kernels。
- `impactRockKernelStats()` 在加载前返回全零。`releaseImpactRockKernel()` 丢弃实例后，下一次大烘焙重新实例化，不会再取分块。

## 实测

机器：i9-14900KF，Windows 10。JSC 用 Bun 1.4.4，V8 用 Node 24.14.1。机器同时承担其他构建，混合 P/E 核调度使单次数值波动可达 ±30%。
表中取交错运行的中位数，倍数只在同一轮内比较。原始输出见 `.local/impact-rock-native/out/results-{jsc,v8}.txt`。

### 场烘焙 `rockField`，热态，9 次中位数，单位 ms

| R | 材质 | JSC TS | JSC WASM | 倍数 | V8 TS | V8 WASM | 倍数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 12 | rock | 0.72 | 0.47 | 1.52 | 1.02 | 0.54 | 1.91 |
| 40 | rock | 6.59 | 3.30 | 2.00 | 4.73 | 2.84 | 1.67 |
| 60 | rock | 13.20 | 5.71 | 2.31 | 8.01 | 6.25 | 1.28 |
| 120 | rock | 26.82 | 20.74 | 1.29 | 32.59 | 24.09 | 1.35 |
| 220 | rock | 82.11 | 67.70 | 1.21 | 103.70 | 65.13 | 1.59 |
| 220 | lava | 177.15 | 81.34 | 2.18 | 109.82 | 75.99 | 1.45 |
| 220 | metal | 101.87 | 70.40 | 1.45 | 100.10 | 68.45 | 1.46 |
| 220 | ice | 176.56 | 62.14 | 2.84 | 92.02 | 62.04 | 1.48 |
| 220 | ocean | 86.16 | 66.45 | 1.30 | 71.51 | 51.15 | 1.40 |

另一轮 JSC 的 R220 为 rock 1.38、lava 2.24、metal 1.53、ice 2.44、ocean 1.36 倍。

材质混排时，每轮依次烘焙五种材质，取每个场的耗时：

| 引擎 | TS 中位数 / 最大 | WASM 中位数 / 最大 |
| --- | --- | --- |
| JSC | 87.2 / 239.9（另一轮 67.0 / 88.2） | 66.6 / 163.0（另一轮 49.1 / 78.1） |
| V8 | 69.8 / 104.2（另一轮 67.3 / 110.7） | 53.2 / 63.8（另一轮 50.5 / 61.4） |

JSC 上 TS 的第二遍在一个进程先后遇到不同材质后，会长期停在低层级编译，相同代码从 14 ms 变为约 50 ms。
第一遍熔岩也会从 21 ms 变为约 75 ms。V8 不受影响。把第二遍从闭包移到模块级函数后仍能复现；内核路径不受分支画像影响。

### 真实绘制路径

`createImpactRockPainter` 取默认预算 2×10⁵ 单位/帧，`createImageData` 可用。光照方向扫过全部 8 个方位，热度 0.6，
直到 8 个受光方位和 2 个热层全部烘焙完成。数值为 6 轮中位数，每轮换种子，首轮丢弃。

| 场景 | 引擎 | 后端 | 帧数 | 总主线程 ms | 帧中位数 ms | 最忙一帧 ms |
| --- | --- | --- | --- | --- | --- | --- |
| 单块 R220 | JSC | TS | 26 | 155.7 | 7.10 | 27.7 |
| 单块 R220 | JSC | WASM | 26 | 140.6 | 7.13 | 20.9 |
| 熔岩 R160、冰 R100、金属 R60 | JSC | TS | 26 | 152.7 | 3.67 | 25.3 |
| 熔岩 R160、冰 R100、金属 R60 | JSC | WASM | 26 | 129.0 | 3.34 | 19.3 |
| 单块 R220 | V8 | TS | 26 | 144.0 | 5.76 | 35.5 |
| 单块 R220 | V8 | WASM | 26 | 102.9 | 5.03 | 15.3 |
| 熔岩 R160、冰 R100、金属 R60 | V8 | TS | 26 | 103.2 | 2.68 | 20.6 |
| 熔岩 R160、冰 R100、金属 R60 | V8 | WASM | 26 | 106.1 | 2.73 | 15.3 |

作业仍按相同工作量产出，所以完成帧数不变，下降的是每帧的主线程时间。最忙一帧仍超过 4 ms，主要来自仍在 TS 的整步工作：
首步的覆盖率加倒角距离（约 10 ms）、受光方位和同步预览。绘制总时间还包括 TS 受光（8 个方位约 60 ms）和热层，
因此整体收益小于场烘焙本身的收益。

## 复现

```sh
rtk proxy bun native/build.ts build impact_rock
rtk proxy bun test tests/unit/impact-rock-native.spec.ts tests/unit/impact-rock.spec.ts
rtk proxy bun tools/perf/impact-rock-native.ts 9          # JSC：热态、混排、绘制路径、内存
rtk proxy bun tools/perf/impact-rock-native.ts --cold     # JSC：独立进程冷启动
rtk proxy bun build tools/perf/impact-rock-native.ts --target=node --outfile=.local/impact-rock-native/out/bench.mjs
rtk proxy node .local/impact-rock-native/out/bench.mjs 9  # V8，另可加 --cold
```

`.local/impact-rock-native/` 里还有分阶段计时探针（`probe-make.ts` 和 `probe-run.ts`）和受光提前退出的对照（`lit-exit.ts`）。
`golden.ts` 用于生成回归哈希，`orig` 模式读取接入内核前 TS 的计时副本。

## 限制

- 只迁移了场烘焙的两遍。受光、热层、倒角、覆盖率和模糊仍是 TS，所以 R220 一块完整精灵组（场、8 个方位、2 个热层）的主线程总量约下降 10–30%。
- JSC 冷启动收益不稳定。小于 128×128 且尚未编译时走 TS。
- 每帧预算的单位仍是 TS 的工作量，内核路径在同样单位下用时更短。是否按实测折算、让大尺寸在更少帧内完成，由集成方决定，本次没有改变预算语义。
- 没有 SIMD，wasm32 默认特性下为标量实现。浏览器（Chrome、Safari 真机）上未实测，以上只有 Bun（JSC）与 Node（V8）的数值。
