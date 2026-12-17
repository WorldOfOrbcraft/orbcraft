# Worker 请求、取消与恢复

从 `@dajiaohuang/orbcraft/render/worker` 导入 `WorkerRpc`、`WorkerPool`、`serveWorkerRpc` 和 `LatestRequestGate`。渲染帧还可用[场景增量](worker-028-scenes.md)减少传输。

## 请求契约

- 默认请求顶层的 `id` 和 `cancel` 由 RPC 分配。业务记录可写成 `rpc.call({payload: {id: 4, cancel: true}})`。如有已有消息格式，成对提供客户端 `encode` 和服务端 `decode`。自定义解码器遇到其他通道的消息时返回 `undefined`。
- `create` 抛错会拒绝本次 `call`，池中的槽位可以继续工作。`notify` 是同步操作，没有端点时返回 `false`，启动或发送异常会同步抛出。
- 对回复解包、构造错误和进度处理器的异常会拒绝对应请求。进度处理器抛错还会取消后台作业。解码整个消息失败时，该通道的在途请求一并失败，下一次调用会重新创建端点。
- 请求处理器抛出异常时，服务端返回错误文本。格式化失败时回退为 `Worker request failed`，自定义错误编码失败时尝试发送标准错误回复。连接中断时不能保证送达，建议宿主为不可靠的传输设置超时。串行队列可以继续处理下一条请求。

## 生命周期

1. `timeoutMs: Infinity` 关闭截止计时器，`idleMs: Infinity` 保留空闲 Worker。有限值最多计时 2,147,483,647 毫秒。超时和取消默认发送取消消息，计算任务需检查 `signal` 才能及早停下。
2. 同步计算无法响应取消时，可用 `terminateOnAbort: true`。这会终止整个端点，并拒绝同一端点上其他在途请求。
3. `LatestRequestGate.begin({deferAbort: true})` 只延后取消紧邻的前一项。调用 `abortPrevious()`、开始下一项或 `cancel()` 会释放它。`LatestFrameScheduler` 分开记录结果失效和已发出的终止信号，避免重复终止。
4. `WorkerPool.dispose(reason)` 将同一个原因交给排队、在途和之后的请求。清理回调抛错时，先结束所有请求，再报告清理异常。使用 `terminate: false` 时由调用方关闭端点。解绑只清除该 RPC 安装且仍属于它的回调。

```sh
rtk bun test tests/unit/worker-0280-lifecycle.spec.ts tests/unit/render-028-scenes.spec.ts tests/unit/runtime-0230.spec.ts
```
