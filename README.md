# Orbcraft · 星球地图画布

可复用的星球基础层：球面与平面投影、相机、地形、矢量图层和交互。
首版使用虚构星球 Pelagos 验证，不默认加载地球地图或任何数据库。

## 本地运行

```powershell
rtk npm install
rtk npm run dev
```

检查：`rtk npm run check`、`rtk npm run test:e2e`。
Windows 主机 PATH 过长时可用 `rtk proxy powershell -NoProfile -File scripts/verify.ps1`，
仅缩短验证进程的 PATH，不改系统设置。

## 使用

包尚未发布至 npm。本地可以 `rtk npm pack` 后安装 tarball；包包含独立的类型声明、
ES modules 和地形 Worker。核心导入不依赖 React；React 入口需要 React 19.2+。

```tsx
import {definePlanet} from '@dajiaohuang/orbcraft'
import {PlanetCanvas} from '@dajiaohuang/orbcraft/react'

const planet = definePlanet({
  id: 'my-world', name: '我的世界', radiusM: 4_200_000,
  coordinates: 'body-fixed-east-north-degrees',
})
// camera 由宿主管理，例如 React useState。
<PlanetCanvas planet={planet} camera={camera}
  projection="orthographic" onCameraChange={setCamera} />
```

## 基础契约

- 相机：`{longitude, latitude, zoom}`；几何点：`[longitude, latitude]`。
- 坐标为星球固连、东经为正、北纬为正的角度；半径/距离/高程单位为米。
- 星球模型为球体。`surfacePosition` 返回右手坐标：X 零经线、Y 东向、Z 北极。
- 五种投影：Orthographic、Equal Earth、Mercator、Equirectangular、Natural Earth。
  Natural Earth 是投影名称，不代表自动加载地球数据。
- GeoJSON 结构用于交换几何，坐标系由 planet 明确指定；不宣称非地球数据是 WGS84。
- 矢量多边形遵循 D3 球面绕向。需要适配常见的小区域平面多边形时，可显式调用
  `sphericalMapCollection`；该函数假设外环代表小于半球的区域，不用于整半球以上的区域。
- 高程网格为北到南排列的行主序节点，bounds 包含两个端点；全局网格须自行包含
  一致的反经线端点。缺失覆盖和 noData 保持透明。
- 低分辨率预览与 Worker 精绘共用投影；过时 Worker 帧丢弃。缩放提高显示采样，
  不会凭空增加源地形分辨率。
- `terrainStyle.exaggeration` 只调整阴影坡度，当前没有三维高程位移。

## 接入与范围

Homo/Evo 适配接口见 [docs/migration.md](docs/migration.md)。本轮只建立基础库和示例，
尚未切换两库的生产依赖，也没有改动其业务源码。

OC 编辑器、世界包、大陆漂移、三维透视/光照、椭球、瓦片流式 LOD 均不在这一版。
本版是地图画布，不是 Three.js 的完整星球表面渲染器。

Orbis 对标对象为 https://www.orbisearth.com/ 。当前只参考其地图/球面基础展示，
没有宣称已实现其天气、专题数据、时间机器或教学产品。
