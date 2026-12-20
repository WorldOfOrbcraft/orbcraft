# 撞击录制与回放核心

模块：`src/simulation/impactReplay.ts`，入口 `createImpactReplay(options)`。测试：`tests/unit/impact-replay-core.test.ts`。

核心与宿主无关：世界、快照、步进都是回调，时间单位是秒，不依赖任何游戏、渲染器、存储或时钟。
实时世界从不回退。录制保留若干重叠的预滚（一份快照加其后的全部步进请求），接触时把最老的预滚冻结成片段；
回放把快照还原进独立世界，重发同样的步进请求，再续跑接触后的尾段。

迁移来源是只读的 `../doomsday/src/art/impact-shot.ts`（类 `ImpactShot`）。下表的“来源”列写明每项是迁移还是新增。
游戏专有部分（沙盒 `World`、`Body`、预报选对、`impactCamera`、`OrbitalImpact` 碎裂镜头跟随）没有迁移。

## 十项能力

1. **有界预滚缓冲**。`record(dt, liveSpeed, payload)`。按 `interval`（默认 0.32 秒墙钟）取新快照，所有存活预滚共享同一步进条目。
   `rollLimit`、`maxWeight`（配合 `weight`）和 `maxSteps` 三道上限，超限淘汰最老的，单份快照超预算则拒收；`capture()` 返回 `undefined` 即跳过并清空预滚。
   来源：迁移自 `beforeStep` 与 `rolls`（`createSnapshotBuffer({limit:6,…})`），改为自带队列，去掉对编辑器历史的依赖；`maxSteps` 为新增。
   证据：测试“pre-roll is bounded…”“invalid steps are not recorded…”。
2. **步进请求归一化**。每条记录含模拟 `dt`、墙钟时长 `wall = max(dt/liveSpeed, minWall)` 与不透明 `payload`。
   步进的附加参数（如步幅、计时开关）由宿主放进 `payload`，核心不解释。来源：迁移自 `[dt,stride,timing,wall]` 元组，泛型化。
   证据：测试“time scaling honours the live speed…”。
3. **接触切片与重复抑制**。`cut(meta, isRepeat?)` 把最老预滚冻结成片段（步进数组复制，之后不再增长），
   `dedupeWindow` 内且 `isRepeat(上一片段 meta)` 为真则拒绝；回放进行中拒绝。`takeLimit` 与 `maxWeight` 限制片段数，序号 `taken` 只增不减。
   来源：迁移自 `contact` 中的 `takes.append`、`repeated` 判定与 `cut` 计数；判定条件改为宿主回调。
   证据：测试“takes are bounded…”“repeat contacts…”“clips freeze…”。
4. **隔离回放世界**。`start()` 调 `restore(state, extras)` 构造独立世界，宿主的实时世界不受影响；`restore` 抛错时旧回放原样保留。
   来源：迁移自 `startReplay` 的“载入快照到新沙盒”；先还原后切换的错误安全顺序为新增。
   证据：测试“replay reproduces the live trajectory…”“a throwing restore…”。
5. **片段导航**。`start('latest'|'next'|'previous'|'restart'|index)`，循环取模，下标越界夹取；`clipIndex`、`clipCount`、`clipMeta`、`clip(i)`、`exit()`。
   来源：迁移自 `ClipChoice`（`'next'|'restart'|布尔`）与 `clipIndex`；增加 `'previous'` 和数字下标，替换布尔参数。
   证据：测试“clip navigation wraps…”。
6. **暂停、继续、循环与冻结**。`pause()`、`resume()`、`toggle()`、`loop`、`freeze`；`freeze` 在最后一步（接触点）停住，不进入尾段；
   尾段结束自动暂停，`loop` 为真时尾段结束后重新开始当前片段。来源：`pause`、`freeze` 迁移；`loop` 在原类里只是未处理的标志，这里实现了行为；`resume` 为新增。
   证据：测试“freeze stops at contact; loop restarts…”。
7. **回放时间缩放**。`speed` 属性夹在 `speedRange`（默认 1/64..64），拒绝非有限值；`tick(dt)` 按 `dt*speed` 消耗预算，
   传给步进回调的 `wall` 为 `wall/speed`，渲染帧率与录制步长互相独立。来源：迁移自 `replaySpeed` 与 `runReplay` 预算循环；夹取与数值校验为新增。
   证据：测试“tick plays recorded steps by wall time…”。
8. **逐步检查与跳到接触**。`inspect()` 暂停并走一条记录步（接触后走一个 `tailStep`），`inspect(true)` 与 `seekContact()` 一次走到最后一条记录步；
   手动步进的 `wall` 为 0，`phase` 标为 `'seek'`。来源：迁移自 `inspect(step, toContact)`。
   证据：测试“inspect steps one request…”。
9. **任意时刻定位**。`seek(seconds)` 夹取到 `[0, duration]`；向前继续步进，向后从快照重建后重放，结果与连续播放一致，
   接触后的部分按 `tailStep` 分块以保持确定性。来源：新增，原类只能向前逐步或跳到接触。
   证据：测试“seek jumps forward and backward deterministically”。
10. **接触相位与尾段**。`phase` 给出相对接触的 `offset`、整体 `progress` 与接触点位置 `contact`；`duration`、`time`、`finished` 同源。
    尾段（默认 4.8 秒）沿用最后一条记录步的“模拟时间/墙钟”比例续跑，`tick(dt, tailRate)` 的 `tailRate` 为 0 即保持不动；
    每帧步数受 `maxStepsPerTick` 限制，卡帧时丢弃余量。来源：迁移自 `phase`、`finished`、`post` 与尾段公式；`tail` 时长改为可配置，每帧上限为新增。
    证据：测试“time scaling honours…”“a stalled frame is bounded per tick”。

另有两项配套能力：`tag(key, value)` 与 `retag(key, value, since)`（来源：迁移自 `ink` 与 `reink`），
让宿主在不分叉预滚的前提下附加实时编辑，片段切出时用 `cloneExtra` 冻结，`retag` 只改序号大于 `since` 的片段。
证据：测试“tags replay live edits…”。

## 限制

- 确定性依赖宿主：`capture`/`restore`/`step` 必须只由快照与请求决定结果；随机数、墙钟、外部状态要放进快照或 `payload`。
- 片段共享 `payload` 与快照对象的引用，不做深拷贝；宿主应把它们当作不可变值。`tag` 的值默认也是共享引用，需要冻结时提供 `cloneExtra`。
- `weight` 只是宿主给出的相对重量，核心不测量内存。`maxWeight` 对预滚队列与片段队列各自独立生效。
- 步进条目由所有预滚共享，`maxSteps` 只淘汰过长的预滚，不截断片段。
- `cut` 在回放进行时拒绝，不会在回放世界里再录。接触判定、选对、镜头跟随与碎裂追踪不在本模块内，由宿主决定何时调用 `cut`。
- 尾段只复用最后一条记录步的 `payload`；没有记录步时尾段只推进时间、不调用 `step`。
- 向后定位的代价与已播步数成正比，没有中间关键帧。
- 没有对任何具体游戏世界做实机验证，仅有合成一维世界的单元测试。
