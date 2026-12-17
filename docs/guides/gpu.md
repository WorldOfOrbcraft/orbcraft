# GPU 投影

[全库手册](../README.md) · [集成契约](../integration-contract.md)

标注 next 的章节描述开发分支 `next`，尚未发布。发布版本的行为以[版本记录](../releases.md)为准。

先判断当前公式是否有 GPU 逆解。以下按需加载 Hammer 公式。

```ts
import { hasGlslInverse, loadGlslInverse } from '@dajiaohuang/orbcraft/gpu'

const id = 'hammer'
const inverse = hasGlslInverse(id) ? await loadGlslInverse(id) : undefined
console.log(inverse ? 'GLSL' : 'CPU')
```

这里应得到 GLSL。加载模块后仍需在目标设备编译着色器并绑定参数。切换投影时丢弃迟到的旧模块。没有逆解、编译失败或上下文丢失时切回 CPU。

用相同相机比较画心、轮廓内外和接缝两侧的采样。经度误差按 360° 环绕计算，极点应比较空间方向。GPU 逆解只处理像素到地理位置的映射，矢量拾取仍需与当前画面同步。

## 把栅格画在平面地图上（next）

`createGpuMapLayers` 在一块专用画布上，用上面的逆解逐像素找到球面位置，再按顺序采样并合成若干栅格图层。下面的例子叠加一张全球影像和一张跨日界线的蒙版。

```ts
import {createGpuMapLayers, hasGlslInverse, loadGlslInverse} from '@dajiaohuang/orbcraft/gpu'

const id = 'equal-earth'
const inverse = hasGlslInverse(id) ? await loadGlslInverse(id) : undefined
const layers = inverse && createGpuMapLayers(canvas, inverse, {
  onFallback: reason => console.warn(reason),
  onRestored: () => draw(),
})
layers?.setLayers([
  {id: 'imagery', raster: {width, height, data}, bounds: [-180, -90, 180, 90]},
  {id: 'mask', raster: bitmap, bounds: [170, -20, 190, 20], opacity: 0.6},
])
canvas.width = Math.round(cssWidth * devicePixelRatio)
canvas.height = Math.round(cssHeight * devicePixelRatio)
layers?.render({longitude: 0, latitude: 0, zoom: 1}, {width: cssWidth, height: cssHeight})
```

`data` 是直通 alpha 的 RGBA8 像素，第 0 行在北。`bitmap` 可以是 `ImageBitmap` 或画布。`bounds` 是栅格最外沿的经纬度，顺序为西、南、东、北。跨日界线时把东边界写成大于 180 的值。画布像素尺寸由调用方设置，`render` 的视口使用 CSS 像素。`render` 画了返回 `true`，相机、视口、图层都没变化时返回 `false`。

只改了一小块像素时，原地写入数据后只重传这一块。

```ts
data.set(patch, offset)
layers?.invalidate('imagery', {x: 0, y: 0, width: 64, height: 64})
layers?.render(camera, viewport)
```

不带矩形的 `invalidate` 和 `ImageBitmap`、画布来源都会整张重传。栅格对象不变而内容被整体替换时，改 `revision`。同一个栅格对象换新的图层对象不会重传，相同尺寸的新数组会复用纹理存储。

### 画布与上下文独占

- 一块画布只能有一个 `createGpuMapLayers`。它会取得画布的 `webgl2` 上下文，并在 `dispose()` 之前独占。同一画布第二次创建返回 `undefined`，原因为 `'canvas-in-use'`。
- 画布已被取得 2D 或其他类型的上下文时，也返回 `undefined`，原因为 `'no-webgl2'`。浏览器不允许同一画布更换上下文类型，所以 CPU 回退要放在另一块 2D 画布上，不要在这块画布上再取 `2d`。
- 不要把 `ThreeCanvas` 或其他渲染器的画布交给它。它们各自持有上下文。
- 一个页面能同时存在的 WebGL 上下文数量有限，具体上限随浏览器而异。多块地图要共用画布，或在不再显示时调用 `dispose()`。`dispose()` 删除它创建的全部纹理、程序和监听器，可重复调用，之后所有调用都是空操作。
- 回退原因共三种。`'no-webgl2'` 和 `'canvas-in-use'` 发生在创建时。`'gpu-error'` 发生在着色器编译失败，或绘制过程抛出异常，此时 `status` 变为 `'failed'`，资源被释放，`render` 返回 `false`，需要改走 CPU 的 `invertPoint`。
- 上下文丢失时 `status` 为 `'lost'`，恢复后回调 `onRestored`，在回调里补画一帧即可从调用方仍持有的栅格重建资源。它不复制栅格，丢失期间不要释放这些数据。

### 限制与测量范围

- 没有 mipmap。栅格缩小到远小于 2:1 时会混叠，需要时自己准备分级并拆成几个图层。
- 纬向按行线性排列，只接受等经纬栅格。Web 墨卡托瓦片要先重采样。
- `Camera.bearing` 被 `inverseUniforms` 忽略，所以这里也不支持罗盘旋转。
- 只接受 RGBA8。高程等浮点栅格没有接入，仍走 Three 表面或 CPU。
- 不检查 `gl.getError`。没有按视口裁剪图层。标为可见但完全在视口外的栅格仍占用纹理单元。
- 已有的验证是模拟的 WebGL 2 上下文单元测试，一次无头 Chromium 加 SwiftShader 的像素对照，以及在一台 Windows 机器上的耗时测量。其他浏览器、驱动和移动 GPU 没有测。耗时数字见 [GPU 栅格图层测量](../gpu-0280.md)，不要当作其他设备的预期。

## 与 Three 表面的分工

球面上的 GPU 地形和叠加层在 Three 材质里绘制，见[Three 场景](scene.md#three-surface-projection)。`createGpuMapLayers` 只用于平面地图。两者各用各的画布和上下文，不共享纹理。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。名称列表对照开发分支 `next` 的构建，其中 next 新增的名称在已发布版本里可能没有。

<a id="gpu"></a>

### `@dajiaohuang/orbcraft/gpu`

查询 GLSL 逆投影是否可用，再加载相应模块和 uniform。缺少实现时保留 CPU 路径。next 起同一入口提供平面地图的栅格图层。

`hasGlslInverse(id: ProjectionId): id is GlslInverseId`

`createGpuMapLayers(canvas: HTMLCanvasElement, inverse: GlslInverse, options?: GpuMapLayersOptions): GpuMapLayers | undefined`

<details><summary>展开 21 个导出名称</summary>

**运行时**

`coalescePixelRects`、`createGpuMapLayers`、`glslInverseIds`、`hasGlslInverse`、`inverseShader`、`inverseUniforms`、`loadGlslInverse`

**仅类型**

`GlslInverse`、`GlslInverseAccuracy`、`GlslInverseId`、`GlslInverseNames`、`GlslInverseUniforms`、`GpuMapLayer`、`GpuMapLayers`、`GpuMapLayersFallback`、`GpuMapLayersOptions`、`GpuMapLayersStats`

`GpuMapLayersStatus`、`GpuRaster`、`GpuRasterSource`、`PixelRect`

</details>

## 独立逆解模块

| 导入路径 | 导出 |
| --- | --- |
| `@dajiaohuang/orbcraft/gpu/azimuthal-equal-area` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/azimuthal-equidistant` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/eckert-4` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/eckert-6` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/equal-earth` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/equirectangular` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/gnomonic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/hammer` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/kavrayskiy-7` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/mercator` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/mollweide` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/natural-earth` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/natural-earth-2` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/orthographic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/sinusoidal` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/stereographic` | `inverse` |
| `@dajiaohuang/orbcraft/gpu/wagner-6` | `inverse` |

## 专题与历史资料

- [GPU 栅格图层的测量与限制（next）](../gpu-0280.md)
- [逆投影的精度检查](../glsl-0158.md)
