# 复现气态行星外观

[当前指南 · 编辑、世界包与模拟](guides/world.md) · [手册](README.md)

保存预设、种子和调整后的参数。把视觉纹理的旋转速度与物理自转周期分开。

**验收方法**　重新加载同一参数集，对照云带、颜色和方向。不同 GPU 的细微像素差异单独记录。

## 相关入口

[`./procedural`](guides/world.md#procedural) · [`./integrations/procedural`](guides/scene.md#integrations-procedural)

<details>
<summary>历史资料 · Gas planets</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Open `/gas.html` in the Orbcraft demo. Drag to orbit and scroll to zoom. The
controls select one of the five procedural-planets presets, set the seed, change
bands and storm density, toggle storms and rings, and switch quality. Pause
animation to inspect a fixed shader time. Save copies the current settings into
the JSON field. Paste a saved payload there and select Load to restore it. Bake
adds a static snapshot beside the live body.

The shader uses procedural bands, flow and vortices. These are illustrative
visuals. The live time is a shader clock in seconds. The baked group uses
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

| Quality | Live render resolution | Bake sphere segments | Bake texture width |
| --- | ---: | ---: | ---: |
| performance | 0.5 | 32 | 256 |
| balanced | 0.75 | 64 | 512 |
| quality | 1 | 128 | 1024 |

</details>
