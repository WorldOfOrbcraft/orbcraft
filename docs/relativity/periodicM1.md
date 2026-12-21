# 周期网格辐射批处理

`evolvePeriodicM1(input,batch)` 在平直时空的均匀笛卡尔网格上求解透明介质中的 Levermore M1 输运。三个方向均周期，光速为 1，使用一阶 Rusanov 通量。非均匀细化、物质交换、曲率或开放边界应使用对应的通用求解器。没有自动替换已有科学路径。

```ts
import {evolvePeriodicM1} from '@dajiaohuang/orbcraft/physics/relativity'
const input = Float64Array.of(1,2,3, 1,2,3, 0,0,0, 0,0,0)
const output = evolvePeriodicM1(input, {
  cells:[3,1,1], spacing:[1,2,2], dt:0.5, steps:1,
})
console.log(output.slice(0,3)) // 2, 1.5, 2
```

输入按 E、Fx、Fy、Fz 四个连续双精度数组排列，单元序号为 (i × ny + j) × nz + k。每个方向使用相同长度单位。E 必须正，归一化通量模平方至多为 1，边界允许八个双精度机器 epsilon 的舍入容差。步长要求 dt × Σ(1/h) ≤ 1。结果不覆盖输入。零能量真空未实现。

## 离线后端

从仓库根目录执行以下命令构建 Rust 后端并检查所有四个守恒量。

```powershell
rtk cargo build --release --locked --manifest-path native/radiation-rust/Cargo.toml
rtk proxy bun tools/benchmark-periodic-m1.ts rust
rtk proxy bun native/radiation-cuda/build.ts check
rtk proxy bun native/radiation-cuda/build.ts
rtk proxy bun tools/benchmark-periodic-m1.ts rust cuda --long
```

源码工具 `tools/periodic-m1-backend.ts` 的 `runPeriodicBackend(backend,input,batch)` 接收显式后端名。原生程序通过本机临时文件交换小端双精度数据，命令行顺序为输入、输出、nx、ny、nz、dx、dy、dz、dt、步数。进程失败直接报错。浏览器入口不依赖本机可执行文件。

基准先验证异形网格、光速极限和零步，再对 16³ 网格的 32 步结果与固定层数的通用八叉树逐值比较。48³ × 64 步和 `--long` 的 64³ × 512 步用 TS 专用内核作参考。预热后取五次端到端耗时中位数，原生耗时含文件读写、启动及结果验证。网格布局、通信和重复调用会影响收益。三条路径都保留完整双精度，舍入顺序可能不同。CUDA 在同一进程内复用显存，Windows 构建要求见 [CUDA 说明](../../native/radiation-cuda/README.md)。桥接层对返回值也执行严格的八 epsilon 检查，长时间极限光束可能触发这一检查。
