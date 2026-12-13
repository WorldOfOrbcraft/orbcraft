# GPU 投影

[全库手册](../README.md) · [集成契约](../integration-contract.md)

先判断当前公式是否有 GPU 逆解。以下按需加载 Hammer 公式。

```ts
import { hasGlslInverse, loadGlslInverse } from '@dajiaohuang/orbcraft/gpu'

const id = 'hammer'
const inverse = hasGlslInverse(id) ? await loadGlslInverse(id) : undefined
console.log(inverse ? 'GLSL' : 'CPU')
```

这里应得到 GLSL。加载模块后仍需在目标设备编译着色器并绑定参数。切换投影时丢弃迟到的旧模块。没有逆解、编译失败或上下文丢失时切回 CPU。

用相同相机比较画心、轮廓内外和接缝两侧的采样。经度误差按 360° 环绕计算，极点应比较空间方向。GPU 逆解只处理像素到地理位置的映射，矢量拾取仍需与当前画面同步。

## 导入参考

以下签名节选用于辨认调用方式。可选字段、重载和返回结构以安装包中的类型声明为准。

<a id="gpu"></a>

### `@dajiaohuang/orbcraft/gpu`

查询 GLSL 逆投影是否可用，再加载相应模块和 uniform。缺少实现时保留 CPU 路径。

`hasGlslInverse(id: ProjectionId): id is GlslInverseId`

**运行时**

`glslInverseIds`、`hasGlslInverse`、`inverseShader`、`inverseUniforms`、`loadGlslInverse`

**仅类型**

`GlslInverse`、`GlslInverseAccuracy`、`GlslInverseId`、`GlslInverseNames`、`GlslInverseUniforms`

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

- [逆投影的精度检查](../glsl-0158.md)
