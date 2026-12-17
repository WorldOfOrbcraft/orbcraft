# 增量发送 Worker 场景

使用 `@dajiaohuang/orbcraft/render/worker` 的 `WorkerSceneEncoder` 和 `WorkerSceneDecoder`。每个编码器固定对接一个按序解码的接收方，多个 Worker 分别保留状态。

## 只传变化的样式

```ts
import {WorkerSceneEncoder, WorkerSceneDecoder} from '@dajiaohuang/orbcraft/render/worker'

type Shape = {geometry: {vertices: number[]}, fill: string}
const encoder = new WorkerSceneEncoder<Shape>({maxScenes: 3})
const decoder = new WorkerSceneDecoder<Shape>()

const base = Array.from({length: 10}, (_, i) => ({
  geometry: {vertices: [i, 0, i + 1, 1]}, fill: 'silver',
}))
const first = decoder.decode(structuredClone(encoder.encodeDelta(base)))
const next = base.slice()
next[3] = {...next[3], fill: 'gold'}
const second = decoder.decode(structuredClone(encoder.encodeDelta(next)))
console.log(first[3].fill, second[3].fill, first[3].geometry === second[3].geometry)
// silver gold true
```

- 几何、形状对象、数组都按不可变值使用。修改样式时像示例一样替换相应对象，保留其余对象的引用。相同数组会跳过编码，原地修改可能被漏掉。
- `encode` 发送整帧样式，已缓存的几何只传槽位。`encodeDelta` 还会在少量形状换样式时发送 `WorkerScenePatch`，逐项替换整个样式。几何或数量变化时自动发送完整更新。返回 `undefined` 表示无需消息。
- 编码器默认保留三组几何。可用 `maxWeight` 与 `weight(geometry)` 以顶点数或字节数计费。空场景、超预算场景和权重为负或非有限的场景可以显示，但不占缓存。已显示的当前帧仍占用内存。

## 和取消配合

1. 在真正派发时调用 `encodeDelta`，按顺序发送每个非空结果。帧调度器可以合并待绘制的帧，不能丢已编码的更新。
2. 请求可取消时，用 `rpc.notify({scene: update})` 单独发送状态，再用 `rpc.call({draw: true}, {signal})` 请求绘制。在 `serveWorkerRpc` 设置 `serial: true`，用 `notify` 回调解码。已取消的排队请求可能直接跳过处理函数，不能靠它推进解码状态。默认协议将顶层带数字 `id` 的消息视作请求，所以必须保留外面的 `scene` 包装。
3. 每次 Worker 重启、`notify` 返回 `false` 或发送失败时调用 `encoder.reset()`，下次派发即使数组没有变化也会带完整快照。可将 `reset` 放进 `WorkerRpc` 的 `terminated` 回调。
4. 解码器拒绝缺失的槽位、版本不符的补丁与越界索引。宿主应把错误传回发送方，触发重发。单向通知没有回执，不能用于需要确认交付的跨网络链路。需要确认时可单独发送不可取消的状态请求并等待确认。

使用增量补丁时两端都要加载支持补丁的实现。旧 Worker 继续使用 `encode`。相关测试在 [render-028-scenes.spec.ts](../tests/unit/render-028-scenes.spec.ts)，复测命令为 `rtk bun tools/perf/worker-scenes.ts`。
