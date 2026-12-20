# 撞击音频混音与事件调度（`src/simulation/impactMix.ts`）

`impactSound.ts` 负责把一次撞击合成为若干层声音（`planImpact`、`createImpactSound`、`impactAt`）。
`impactMix.ts` 负责它之外的决策：一次撞击是否发声、何时发声、压低多少音乐、输出如何限幅、同时能有多少声部。
除 `createImpactMixBus` 外全部是纯函数或纯状态类。`createImpactMixBus` 只使用调用者传入的 context。
导入时不读取 `AudioContext`、`document` 或 `performance` 等浏览器全局，可在 Node/Bun 和离线渲染里直接使用。

来源：从 `../doomsday/src/audio/mix.ts` 与 `sound.ts` 迁移并泛化（只读参照）。
游戏专有的提示音、手势音表和场景数据不迁入。未重复实现合成层、`audioClockStamp`、`impactAudioTime` 和密度预算，这些继续由 `impactSound.ts` 提供。

状态标记：**迁移**＝来自 Doomsday 且已去除游戏耦合；**新增**＝在迁移基础上的新能力。

## 十项能力

1. **表面名归一**。符号：`canonicalMaterial`、`MATERIAL_ALIASES`。**迁移**，新增 `extra` 参数让宿主追加名称。
   忽略大小写、空白、`_`、`-`；未知名和非字符串回落为 `rock`，与合成层的回落一致。
   证据：测试 `materials, kinds and seeds are canonical`。限制：别名表是示意性的常用词，不是材料学分类。

2. **输入归一**。符号：`canonicalKind`、`canonicalSeed`、`canonicalImpact`。**迁移** kind 与 seed，**新增** `canonicalImpact`。
   未知 kind 为 `bounce`，seed 取有限整数，strength、obliqueness、distance 夹到 0..1，pan 夹到 -1..1。不修改输入对象。
   证据：测试 `canonicalImpact clamps and does not mutate`。限制：不校验 `materialA/B` 之外的自由字段。

3. **仿真时刻校验**。符号：`usableMoment`。**迁移**。
   缺字段、非有限值、暂停（rate 0）或倒退的时钟无法定位接触，返回 undefined，调用方改为立即发声。
   证据：测试 `usableMoment rejects what cannot place a contact`。限制：只检查数值有效，不判断时刻是否合理。

4. **迟到容忍与事件规划**。符号：`maxLateFor`、`planImpactEvent`、`ImpactEventPlan`。`maxLateFor` **迁移**，`planImpactEvent` **新增**。
   强度 0 容忍 0.12 s，强度 1 容忍 0.62 s。`planImpactEvent` 一次完成归一、定位（用 `impactAudioTime`，不早于 now）、迟到界限和颤动裁决，
   返回 `{play, reason, sound, heard, maxLate, moment}`，可直接交给 `impactAt(sound, moment, maxLate)`。
   证据：测试 `planImpactEvent places on the simulation clock and refuses chatter`、`lateness grows with strength`。
   限制：它只规划，不播放；没有 `stamp` 时不定位，按 now 处理；纯函数，但会写入传入的限幅器。

5. **接触颤动限流**。符号：`ChatterLimiter`。**迁移**。
   静置接触会报出一串弱反弹。同一 (seed, kind) 在 90 ms 内且强度未超过前次 1.5 倍加 0.1 的 `bounce` 被拒。
   其他种类、其他对、更强的撞击或足够时间都放行；记录数有上限并按时间清理。
   证据：测试 `chatter limiter keeps only repeated weak bounces out`。限制：只限制 `bounce`；时间使用调用方给出的 context 时间。

6. **音乐压低包络**。符号：`duckDepth`、`duckEvents`、`DuckTracker`。`duckDepth`、`duckEvents` **迁移**，`DuckTracker` **新增**。
   深度按种类与强度，最多 0.5（约 -6 dB）。重叠的撞击共用一条包络：撞击到来时快速下压，保持在仍在响的最深一次之下，
   最后一次结束后缓慢恢复。`DuckTracker` 保存存活的区间（上限 32）并在每次新增后返回要回放的自动化事件。
   证据：测试 `ducking depth is bounded and the envelope follows the deepest live hit`。限制：权重表是示意设定，不是声学测量。

7. **软限幅曲线**。符号：`softCeilingCurve`。**迁移**，返回类型改为普通 `Float32Array`。
   到 knee（0.85）为止严格线性，之后是 tanh 肩部，永远低于 knee 加 headroom（默认 0.98）。
   证据：测试 `soft ceiling is linear below the knee and stays under 0.98`（线性段、单调、上界）。限制：2049 点线性插值，肩部是近似曲线，不是真峰值限制器。

8. **声部预算与优先级抢占**。符号：`VoiceBudget`、`VOICE_PRIORITY`。**迁移**逻辑并**新增**为与节点无关的计数器。
   默认 20 个声部，被抢占声部淡出期间最多再放 4 个。预算满时，选最低且严格低于请求优先级中最旧的一个，同级不互相替换。
   类只计数和选择，节点的淡出与停止由调用方负责。
   证据：测试 `voice budget steals the oldest of the lowest lower priority`。限制：不接触 Web Audio 节点；`limit` 与 `headroom` 构造后不可改。

9. **音量解析**。符号：`resolveMixVolumes`、`MixVolumes`。**迁移**，由内联逻辑提取为纯函数。
   非数字沿用上一个值（旧行为是静音该总线），其余夹到 0..1；主音量或效果音量为 0 时 `muted` 为真。
   证据：测试 `mix volumes keep the previous value for non-numbers`。限制：只解析三条总线，不含淡入淡出时长，那由总线负责。

10. **混音总线图**。符号：`createImpactMixBus`、`ImpactMixBus`。**迁移**图结构，**新增**可注入 context、可选目标节点与限幅参数。
    结构为 music → duck → master、effects → master、master → 软限幅 → destination。压低只作用于 duck 级，不改用户的音乐音量。
    音量变化在约 15 ms 内滑动。`effects` 节点可作为 `createImpactSound(context, {destination})` 的目标。
    缺少 `createWaveShaper` 的最小 context 跳过限幅；构建中途失败会断开已建节点后再抛出；`dispose` 幂等。
    证据：测试 `mix bus wires music through the duck stage and the ceiling`、`mix bus works on a context without a wave shaper, or with the ceiling off`、`a half-built bus is torn down`。
    限制：测试使用假节点，没有在真实 AudioContext 或真实设备上测量；context 的启动、暂停、页面可见性管理由宿主负责。

## 用法

```ts
import {audioClockStamp, createImpactSound} from '@dajiaohuang/orbcraft/simulation/impact-sound'
import {ChatterLimiter, createImpactMixBus, planImpactEvent} from '@dajiaohuang/orbcraft/simulation/impact-mix'

const bus = createImpactMixBus(context)
const engine = createImpactSound(context, {destination: bus.effects})
const limiter = new ChatterLimiter()
function onContact(input, moment) {
  const plan = planImpactEvent(input, {now: context.currentTime, stamp: audioClockStamp(context)}, moment, limiter)
  if (!plan.play) return plan
  const result = plan.moment ? engine.impactAt(plan.sound!, plan.moment, plan.maxLate) : engine.impact(plan.sound!)
  if (result.played) bus.duck(plan.sound!.kind, plan.sound!.strength, plan.heard)
  return result
}
```

## 范围说明

- 本模块不含任何游戏专有声音、提示音、手势表或场景数据，也不是科学声学模型；强度、深度和迟到阈值是示意设定。
公开入口为 @dajiaohuang/orbcraft/simulation/impact-mix。
- 测试覆盖混音参数。浏览器通过 OfflineAudioContext 检查输出幅度，未做扬声器听感标定。
