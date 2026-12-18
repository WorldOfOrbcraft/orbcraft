# 古地球、退缩岸线和海盆实验

Evo、Homo 和 Doomsday 使用同一个查看器、数据读取器和渲染器。浏览器宿主提供资源根目录、语言与当前年代。游戏还可以将所选地形帧作为球面材质保存。古地理数据位于可单独部署的目录，核心包不包含网格。

## 打开查看器

```ts
import {openPaleoExplorer} from '@dajiaohuang/orbcraft/paleo/explorer'

await openPaleoExplorer({
  baseUrl: '/packs/paleo/',
  lang: 'zh',
  series: 'paleomist',
  yearsBP: 20_000,
  worker: () => new Worker(new URL('./atlas.worker.ts', import.meta.url), {type: 'module'}),
})
```

`atlas.worker.ts` 只需要启动共享服务。

```ts
import {serveEarthAtlas} from '@dajiaohuang/orbcraft/paleo/worker'
serveEarthAtlas()
```

从含有数据包的检出执行 `rtk proxy node tools/packs/stage-atlas.mjs ../my-app/public/packs paleo`。程序核对清单和资源后按需复制。跨域使用时给数据目录配置 CORS，worker 从宿主源加载。若不提供 worker，计算在页面线程上进行。读取 3601 列的帧和导出大范围地形时推荐使用 worker。支持 WebGL 2 的浏览器可在球面上拖动和缩放，停用 WebGL 后仍可查看和点读。

`openPaleoExplorer` 返回的 Promise 在关闭后完成。传 `signal` 可从宿主中止。`onPick({frame, waterOffset})` 用于选择全球网格，保存帧标识和米制水位偏移即可。`beforeSave(kind)` 在点击时执行，适合桌面宿主记录一次保存意图。`save(name, data, type)` 接收最终文本，省略时通过浏览器下载。

## 选择重建或实验

| series | 内容和单位 | 精度边界 |
| --- | --- | --- |
| `scotese` | [PALEOMAP PaleoDEM](https://zenodo.org/records/5460860)，109 帧，0–540 Ma，名义间隔 5 Ma | 原档节点 3601 × 1801，作者描述的产品尺度为 1°。85 帧内部年代与文件名不同，见每帧的 `ageNote`。地理坐标属于该期重建 |
| `paleomist` | [PaleoMIST 1.0](https://doi.pangaea.de/10.1594/PANGAEA.905800)，33 帧，0–80 ka，间隔 2500 年 | 原网格 1441 × 721，现代地理坐标。高程已含接地冰，单独的冰厚平面只供分类和查询 |
| `messinian` | [García-Castellanos 等的参考模型 M0](https://doi.org/10.1126/sciadv.ads9752)，5 个阶段，5.552–5.328 Ma | 用图和影片配准的封闭水域。配准中位偏差约 12 km，个别边缘可能相差约 100 km。未恢复逐米古高程 |
| `paratethys` | [Palcu 等图 1](https://www.nature.com/articles/s41598-021-91001-z)，副特提斯巨湖最大海侵和最大海退 | 地图分辨率约 3 km。海侵年龄未定，约 7.9 Ma 的 −200 m 只指中央盆地。无原始 DEM |
| `agassiz` | [加拿大地质调查局 Open File 1574](https://ostrnrcan-dostrncan.canada.ca/handle/1845/187029)，13 张图幅，约 14.1–8.45 ka | 按 2003 年历年校准。范围年龄不强取中点，未给定统一水位。现行目录和原光盘条款的差异见[来源说明](../public/packs/paleo/agassiz/index.json) |
| `bonneville` | [博纳维尔湖](../public/packs/paleo/bonneville/README.zh-Hans.md)，约 18 ka 高岸线、约 15 ka 普罗沃阶段、2016 年大盐湖 | 三期分别为实测古岸线、考虑地壳回弹的模型、激光雷达覆盖。大盐湖南北臂水位不同 |
| `megachad` | [巨乍得湖](../public/packs/paleo/megachad/README.zh-Hans.md)，325、308、286 m | 在现代 NOAA ETOPO 60″ 上从南盆连通。蒸发、沉积与风蚀可能改变北盆，未推测分离后北盆的水位 |
| `aral` | [咸海](../public/packs/paleo/aral/README.zh-Hans.md)，七个观测年度，1989–2021 | JRC GSW v1.4 年度常年水体。季节性水域和缺测另列。图示面积还受河口裁剪、去除小斑块和填补小孔影响 |
| `juye` | [东居延海](../public/packs/paleo/juye/README.zh-Hans.md)，1990–2021 年间九期 | 分开显示 JRC GSW 的常年水、季节水、缺测和低于成湖阈值的零散像元。1992 年仅 8、9 月有足够覆盖，不能推断全年干涸 |
| `shelves` | [SLW140 2021](../public/packs/paleo/shelves/README.md)，20 个陆架区域，26 ka 至现代每 500 年一期 | 120″ 的水陆分类，包含浅海、深海及无覆盖标记。岸线沿格边提取。区域边界与缺测格边不算海岸 |
| `mediterranean` | 在 [NOAA ETOPO 2022](https://doi.org/10.25921/fd45-gt74) 现代 60″ 海床上关闭海峡，单独调整西盆和东盆 | [Aloisi 等的降幅估计](https://www.nature.com/articles/s41467-024-53781-6)用于预设。面积和体积由四邻域、门线和所选水位决定。完全干涸是可选的极端假设 |

年代单位为距今百万年（Ma）或千年（ka），接口 `yearsBP` 传年。选择最近帧只在指定序列中进行。两个面积相似的湖区可能采用不同的重建基准，请先展开资料说明再比较。调整现代海床水位不会改动古岸线，地球站上的波浪、陨石等特效也不会写入这些网格。

### 比较岸线

用 `series: 'juye', stage: 'y1992'` 查看 1992 年的东居延海。当年未见达到 0.05 km² 阈值的湖面。探针与 GeoJSON 分列 7 个常年类和 7 个季节类像元。2001、2002 年的常年水层也为空，季节性水面仍能查看。空图层与下载失败分开处理。宿主可先用[年代与区域选择](guides/terrain.md#paleo-navigation)生成入口，主图保留原始年代。

如果打开的帧与主图年代不同，给 `PaleoButton` 或 `openPaleoExplorer` 传入 `initialNotice: choice.notice[lang]`。标题下会显示这段纯文本。换阶段、换区域或切换系列时提示会隐藏，回到原帧时恢复。阶段选择保留原生下拉菜单，长名称在关闭的选择框内也可以换行。

用 `series: 'shelves'`, region: 'beringia', yearsBP: 20_000` 打开白令陆桥。切换区域会保留当前年代。每个区域只下载一份包含全部 53 期的压缩数据。跨日期线的多段线在 ±180° 处分段。

湖海菜单可以更换当前阶段和参照阶段。灰色的[现代参照](../public/packs/paleo/reference/README.md)只在底层显示山影，可关闭。测量和导出始终使用所选阶段的数据。不同资料的网格、基准、覆盖范围和面积定义见各阶段来源。2014 年咸海东盆仍有季节性积水，年度分类不能推断某一天的水面。

## 只读取一张地形

```ts
import {atlasJson, createEarthAtlas, type EpochManifest} from '@dajiaohuang/orbcraft/paleo/atlas'
import {nearestTerrainEpoch} from '@dajiaohuang/orbcraft/terrain/epochs'

const base = new URL('/packs/paleo/epochs/', document.baseURI).href
const {frames} = await atlasJson<EpochManifest>(base, 'manifest.json')
const frame = nearestTerrainEpoch(frames, 'scotese', 100_000_000)
if (!frame) throw new Error('Missing PALEOMAP frame')
const atlas = createEarthAtlas()
try {
  const raster = await atlas.paint({kind: 'epoch', base, frame, targetWidth: Infinity, waterOffset: 0})
  console.log(frame.id, frame.ageNote, raster.width, raster.height, raster.bounds)
} finally {
  atlas.dispose()
}
```

网格从北向南、从西向东。`terrain/epochs` 先保留含两侧日期线端点的原节点，再转为格心用于绘制。Scotese 两侧节点可能不相同，源文件不做闭合修补。全球预览先读 361 列，再读原网格。读取失败不会拿现代地表替代。`terrain/basins` 支持跨日期线门线和全球网格首尾相邻，局部窗口的东西边缘保持开放边界。

查看器给全球栅格和海盆实验导出带署名的分层 SVG，交互导出的格数目标约为 115 万。需要完整原始格数时可从 `production/relief-svg` 直接调用 `reliefSvg`，自行控制耗时和体积。六组湖海岸线导出带有阶段、许可和局限的 GeoJSON，陆架模式导出带区域、时间、来源哈希和裁剪说明的岸线。所有地图仅用于探索，不能用于航行。

原始网格、许可、工具和验证步骤见 [年代包](../public/packs/paleo/epochs/README.md)、[墨西拿期](../public/packs/paleo/messinian/README.md)、[副特提斯](../public/packs/paleo/paratethys/README.zh-Hans.md) 和 [SVG 导出](relief-svg.md)。
