# 跨瓦片影像的取样与取消

用 `@dajiaohuang/orbcraft/data/image-window` 读取等经纬瓦片。调用示例和数据源约定见[格式指南](guides/formats.md)。源坐标是向东为正的经度、向北为正的纬度，单位为度。窗口跨日期线时保持经度递增，例如 `[172, -30, 188, -14]`。

## 拖动时让出主线程

```ts
import {createImageWindowLoader, type ImageWindowSource} from '@dajiaohuang/orbcraft/data/image-window'

function imagery(source: ImageWindowSource) {
  const loader = createImageWindowLoader(source, {budgetMs: 4})
  let active: AbortController | undefined
  return {
    async move(west: number) {
      active?.abort()
      const next = active = new AbortController()
      try {
        const result = await loader.load({
          bounds: [west, -30, west + 16, -14], width: 1024, height: 1024, signal: next.signal,
        })
        if (!next.signal.aborted) return result
      } catch (error) {
        if (!next.signal.aborted) throw error
      }
    },
    close() { active?.abort(); loader.dispose() },
  }
}
```

1. `planImageWindow` 先算瓦片数量，直到预算装得下才列出瓦片。极窄的跨洋窗口也只展开选定层。按到窗口中心的距离读取，日期线两侧共用经度最短距离。
2. `load` 在已解码的瓦片上工作。每条最多 2048 列，预计算横向权重和列地址，再逐行复用。每个目标像素最多用 4 × 4 个双线性采样，保留原有累加顺序和双精度权重。缺瓦片和全透明像素不会给邻居染色。输出为普通 RGBA，`coverage` 按量化后 alpha 非零的像素计。
3. 每条内每行结束时检查取消和时间预算，默认约 4 毫秒归还一次事件循环。单行耗时、分配、解码和浏览器调度都可能超出预算。取消让本次读取以 `signal.reason` 结束，已解码的内容仍可命中。已有瓦片并需要同步结果时，`resampleImageWindow` 一次跑完同一套计算。

## 重跑

```sh
rtk proxy bun test tests/unit/image-window.spec.ts
rtk proxy bun tools/perf/image-window.ts
rtk proxy bun tools/perf/image-window-native.ts
```

基准将本地源码打包到内存，用 Chromium 生成并缓存 16 张 512 × 512 的随机 RGBA 瓦片。两个加载器交错读取 1024 × 1024 的同一窗口各五次，核对每个字节、覆盖率、取消原因和缓存请求计数。默认基准是同一实现以 `budgetMs: Infinity` 连续运行。命令末尾可传一份能独立打包的旧版 `imageWindow.ts` 作对照。测试不访问外部影像服务。

在 Windows x64、Chromium 159 上与改写前的逐像素查表版对照，热缓存中位数由 992.6 降至 150.8 毫秒。计算期间绘制机会由 0 增至每次 9 帧，最大帧间隔由 1032 降至 20.9 毫秒。下一帧取消在 14 毫秒内返回，重读没有额外请求。这些读数包含任务调度，未包括下载、真实解码和最终绘制。机器负载会影响绝对耗时。

同输入的实验性 Rust/WASM 内核在 Bun 1.4.4 热缓存下约 98 毫秒，TypeScript 约 97 毫秒。WASM 首次要上传瓦片，额外保留约 19 MiB 内存。在 Node 24 上它能把一次 16° 窗口计算从约 170 降至 104 毫秒。当前交互路径只维护共享 TypeScript 实现。未测手机。

0.28 起，每行的瓦片、行偏移和纵向权重提到像素循环外，最常见的 2 × 2 采样档另有展开版本，字节不变。
同口径的 4 毫秒切片对照中，Chromium 159 的热缓存中位数从约 153 降到约 117 毫秒，Bun 下从 73.8 降到 43.5 毫秒。
`rtk proxy bun tools/perf/image-window-native.ts [旧版 imageWindowRows.ts]` 将它与同算法的 Rust/WASM 版逐字节对照。
WASM 复用时约 82.5 毫秒，并多占约 22.7 MiB。数字与条件见 [0.28 性能热点](perf-0280.md)。
