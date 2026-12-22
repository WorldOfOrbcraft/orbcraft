# 复现气态行星外观

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

保存预设、种子和调整后的参数。把视觉纹理的旋转速度与物理自转周期分开。

**验收方法**　重新加载同一参数集，对照云带、颜色和方向。不同 GPU 的细微像素差异单独记录。

## Agent 优先的工作流

运行 `rtk proxy node artifacts/agent/scripts/agent.mjs eval docs/examples/agent-gas.json --dir ./outputs`，一次生成预览图、等距圆柱纹理、带环的 GLB 和可回放 JSON。无头模式无需 Three.js。默认离线纹理为 2048×1024，实时模式为 512×256，两者共用同一套示意云带算法。GLB 使用单位球，云层外观不代表实测天气。

在同一会话里用 `patch.params` 修改单项参数。切换预设会重置其他参数。只改变相机时可复用纹理，修改 `time` 会重新计算云层。默认动画围绕固定时刻旋转，PNG 和 APNG 保留透明度，GIF 和视频使用黑底。MP4 与 WebM 依赖 FFmpeg。

转台导出时，12 帧起可复用相机投影、光照和遮挡计算。缓存仅在本次导出中有效，仅为球面区段保存双精度几何数据，外部静态区段保存像素，缓存预算为 56 MiB。超过预算时按帧重算，不降低分辨率。镜头和云层同时静止时直接重复使用已绘制的帧。用 `rtk bun tools/perf/gas-frame.ts` 比较同一纹理的 24 帧并核对 RGBA。

### 动态云层和分镜

运行 `rtk proxy node artifacts/agent/scripts/agent.mjs eval docs/examples/agent-clouds.json --dir ./outputs`，可生成静止相机下的动态云层、四视图、时间分镜和回放配方。

- `surfaceRate` 为每秒播放对应的云层动画秒数，范围 0 到 1000。默认 0 冻结云层，`turns` 单独控制镜头。云层时间为 `time + frame / fps × surfaceRate`，此参数不代表物理风速。
- `quad` 使用初始时刻，每格向东转 90°。`storyboard` 在首帧到末帧之间等间隔取四个最邻近帧。两者均按从左到右、从上到下排列，预览最长边 512 像素，导出最长边 4096 像素。
- 用 `inspect` 的 `timeline` 读取样本时间和经度。纹理及 GLB 对应初始时刻。探针默认取首帧，也可以指定帧号，例如 `{"op":"inspect","at":[45,-12],"frame":6}`。连续探查同一帧会复用该时刻的纹理。动态动画每帧重新烘焙，耗时随纹理分辨率增加。

## 相关入口

[`./procedural`](guides/world.md#procedural) · [`./integrations/procedural`](guides/scene.md#integrations-procedural)

<details>
<summary>历史资料 · Gas planets</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Open `/gas.html` in the Orbcraft demo. Drag to orbit and scroll to zoom. The
controls select one of the five built-in presets, set the seed, change
bands and storm density, toggle storms and rings, and switch quality. Pause
animation to inspect a fixed surface time. Save copies the current settings into
the JSON field. Paste a saved payload there and select Load to restore it. Bake
adds a static snapshot beside the live body.

The CPU texture generator uses procedural bands, flow and vortices. These are illustrative
visuals. The live time is a surface clock in seconds. The baked group uses
static textures and standard Three.js materials with the scene's lighting.

## Solar or another Three.js host

Import from `@dajiaohuang/orbcraft/procedural`. Use one shared Three.js instance
and the host's WebGLRenderer and PerspectiveCamera.

```ts
import {
  bakeGasPlanet, createGasPlanet, createGasRenderer,
  parseGasSettings, serializeGasSettings,
} from '@dajiaohuang/orbcraft/procedural'

const settings = {
  preset: 'ringed',
  params: { seed: 42, radius: 1, gasBandCount: 20, gasRingsEnabled: true },
  time: 0,
} as const

const live = createGasPlanet(settings, 'balanced')
const gas = createGasRenderer(renderer)
scene.add(live)

// Optional static body rendered by the host's ordinary Three.js pass.
// Serialize changes to the renderer while the GPU bake owns it.
const baked = await bakeGasPlanet(renderer, settings, 'performance')
baked.position.x = 4
scene.add(baked)

// In the host frame loop
live.time += deltaSeconds
renderer.render(scene, camera)
gas.render(scene, camera)

// In the host's save/load path
const json = serializeGasSettings({ ...settings, time: live.time })
const restored = parseGasSettings(json)
```

The host sets position, orientation, scale and light source, and owns its render
loop. The radius defaults to 1 and uses host-local units. Keep Solar's physical
radius, ephemeris and coordinate conversion in Solar. Call `gas.release(live)`
when removing a live body, then remove it from the scene and call `live.dispose()`.
Remove and dispose each baked group independently. Call `gas.dispose()` when
retiring the host's gas pass.

The five identifiers are `gasGiant`, `ringed`, `iceGiant`, `toxic` and
`nebular`. `gasPresetDefaults` gives a detached copy of the selected preset's
overrides. Settings JSON carries version, preset, parameter overrides and shader
time. The host selects render quality separately.

| Quality | Live texture width | Bake sphere segments | Bake texture width |
| --- | ---: | ---: | ---: |
| performance | 128 | 32 | 256 |
| balanced | 256 | 64 | 512 |
| quality | 384 | 128 | 1024 |

</details>
