# 快照的局部修订

`createSnapshotBuffer`（`@dajiaohuang/orbcraft/editor/history`）按数量和可选的权重上限保留快照。本页介绍在不重建缓冲的情况下改写已存快照：怎样标记位置、`revise` 的语义，以及为什么不要用 `clear` 后逐条 `append` 代替它。

## 标记

- 每次成功的 `append` 给快照一个序号，从 1 开始递增，永不复用。序号在逐出和修订后都保持不变。
- `serialAt(i)` 返回位置 `i` 上快照的序号，`indexOf(serial)` 返回序号对应的位置；快照已不在时返回 `-1`。序号沿缓冲递增，所以查找是二分。
- `mark()` 返回 `{serial, generation}`。`serial` 是最近一次分配的序号，`generation` 记录 `truncate` 与 `clear` 的调用次数。即使 `truncate` 没有删除任何快照也会计数，因为调用方回溯时会调用它。两个 `generation` 不同的标记之间发生过回溯或重置。`append` 和 `revise` 不改变 `generation`。

## `revise(update, {after, duplicates, overflow})`

`update(value, serial)` 按从旧到新的顺序处理序号大于 `after`（默认 0）的快照。要保留某个快照，就原样返回同一个引用。

- **原子性**：先算出所有新值和权重，再写回缓冲。如果 `update`、`weight` 或 `equal` 抛错，缓冲保持原样，错误原样抛出。权重非法（负数、NaN 或无穷）时抛 `RangeError`。如果某个新值单独超过 `maxWeight`，整次修订被拒绝，返回 `undefined`。
- **位置与序号**：修订后的快照留在原位，保留原序号。
- **相邻重复**：默认 `duplicates: 'merge'`，和前一个快照相等的较新快照会被删除，与 `append` 的去重规则一致。只比较修订后可能新出现的相等对，即一侧被修订、或刚有快照被合并的相邻对。`'keep'` 保留重复项。
- **超出权重上限**：默认 `overflow: 'evict'`，从最旧的快照开始逐出，直到总权重不超过上限，与 `append` 的逐出规则一致。`'reject'` 则保持原样并返回 `undefined`。总权重溢出为无穷时，从剩余快照重新求和。
- **返回值**：`{changed, merged, evicted}`，分别是被修订、被合并和被逐出的快照数。`changed` 也计入随后被合并或逐出的快照。
- **后续操作**：`latest`、`append` 的去重、`truncate` 和 `at` 都基于修订后的内容。

## 为什么不用 clear 后逐条 append

`clear` 后逐条 `append` 能得到相同的值序列（单元测试 `tests/unit/history-revise.spec.ts` 拿它做随机对照），但有三个问题：

- 序号全部更换，`generation` 也会加一，看起来像发生了一次回溯。
- 某一条单独超过上限时，`append` 会静默跳过这一条，其余快照照常写入，结果只修订了一部分。
- 中途抛错时，缓冲已经被清空。

## 开销

设缓冲中有 n 个快照、k 个被修订，`update` 和 `weight` 只对修订范围内的快照调用。另有 O(n) 次赋值、三个长度不超过 n 的临时数组，`equal` 只在修订位置附近调用。在本机 Bun 上用 90 个约 200 KB 的文本快照测试（脚本在 `.local/history-revise/bench.ts`，计时含编辑本身）：k = 2 时约 0.22 ms，clear 后逐条 append 约 3.6 ms；k = 30 时约 1.7 ms 对 4.5 ms；k = 90 时约 6.3 ms 对 5.7 ms，此时主要开销在编辑本身。

## 使用示例

Doomsday 的画笔双击撤回会把时间线上第一次按下后保存的快照改回原笔迹，见该仓库 `src/gestures/inkHistory.ts`。用 `mark().generation` 判断两次按下之间有没有回溯（`src/gestures/ink.ts`）。
