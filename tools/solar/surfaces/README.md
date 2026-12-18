# 太阳系天体表面发布包（surfaces）

把已有的科学栅格统一成可分发的规范格式，输出到 `public/packs/solar/surfaces/`。
只依赖 `uv run --with numpy --with scipy --with pillow --with rasterio`。本工具不构建 dist，不改站点和游戏，不导出 JS 接口。

```
rtk proxy uv run --with numpy --with scipy --with pillow --with rasterio python tools/solar/surfaces/build.py     # 增量构建
rtk proxy uv run --with numpy --with scipy --with pillow --with rasterio python tools/solar/surfaces/verify.py    # 全量校验，失败退出码 1
```

`build.py` 参数：`--only id,id`、`--force`、`--jobs N`、`--dry-run`、`--earth-site DIR`（或环境变量 `ORBCRAFT_EARTH_SITE`）。
环境变量 `ORBCRAFT_SURFACES_WORK` 可把状态与哈希缓存（默认 `.local/solar-source/surfaces/`）指向另一目录，例如它的副本，供核对或局部构建时不动共享状态。
证据副本是发布时的快照：只有本次重建了颜色或高程的天体才按来源刷新，其余天体的来源文档若已改动，保留已发布副本并打印提示。
采集仍在进行时可随时重跑：它每次重新扫描输入，只重建输入文件哈希、参数或输出有变的层；缺文件、写到一半或尺寸不符的天体会被跳过并提示，
已发布的旧输出不会被破坏。manifest 始终覆盖所有已有有效输出的天体（按 NAIF 升序）。

## 输入

- `.local/solar-source/{lunar-mars,inner,moons,minor/out,giants,giants/out}/<id>.json`（含 `id/naif/name/color/elevation`）及其指向的归一化栅格，只读。
- 观测掩膜：与 `<id>.json` 同目录的 `<id>.coverage.png`（8 位灰度 PNG，与颜色栅格同尺寸，只含 0/255，255 = 已观测，0 = 缺测）是缺测的唯一依据。
  木星、土星、天王星、海王星的掩膜来自 giants 工具；水星、金星的掩膜由 `tools/solar/inner/build_inner.py` 只按原始未压缩 GeoTIFF 的
  `GDAL_NODATA`（TIFF 标签 42113，值 0，所有波段同时为 0，无部分缺测）精确生成，旁边的 `<id>.nodata.json` 记录标签、源像素计数和规则，
  与 PDS3 标签、Astropedia 记录页一起作为证据发布。来源栅格自带 alpha 时再给掩膜会被拒绝。掩膜写入 WebP alpha，黑色从不被阈值推断为缺测
  （水星有 131 万个观测像素三波段都 ≤3，阈值会把它们误判为缺测）。
- 地球（naif 399）：`earth.source.json` 记录来源，只读取 Worldoforbcraft 站点检出（默认 `D:/repo/worldoforbcraft.github.io`）里的
  `.local/surface/src/world.topo.bathy.200407.3x21600x10800.jpg`（NASA Blue Marble NG 2004-07，21600×10800）与
  `.local/elevation/noaa-surface.tif`（NOAA ETOPO 2022 60 角秒冰面，21600×10800，EGM2008）。构建前核对字节数和 SHA-256，
  与站点 `tools/surface/sources.json`、`assets/*/manifest.json`、`docs/credits.md` 互证。

- 地球静态水面（可选）：`earth.water.source.json` 记录 NASA Blue Marble NG 水掩膜 `world.watermask.21600x10800.png`
  （NEO 存档 bmng/landmask，陆 255、水 0；每个值都等于 ⌊255·n/16⌋，n 为 86400×43200 二值掩膜对应 4×4 块里的陆像元数）。
  文件按 `search` 列出的仓库相对目录查找，必须与记录的字节数、SHA-256 及互联网档案馆对原 NASA 网址记录的 SHA-1 一致，否则跳过该层。
  说明书 PDF（第 3 页 1.5 Landmask）与存档目录清单按 `evidenceSearch` 查找，找不到时只接受哈希相同的已发布副本。
  许可沿用 NASA 图像与媒体使用指南（与地球颜色层相同）。原 NEO 路径已跳转到 NASA Science，`downloadUrl` 为 Wayback 原样副本。

所有栅格都是 2:1 等距圆柱、格心（pixel-is-area）、东经为正、北纬为正、−180…180、北在上。

## 输出

`<id>/<width>.webp|jpg`（颜色）、`<id>/<width>.i16.gz`（高程）、`<id>/evidence/`（保留的其他证据）、
`manifest.json`（固定接口）、`provenance.json`（输入、处理、逐文件质量）、`README.md`。每个文件小于 90 MB。

- 颜色层宽：512、2048、4096、8192 中不超过原图宽的各档；原图不足下一档时，最高层用原图的偶数宽，从不放大
  （例：Titan 4040×2020 → 512/2048/4040；Saturn 1800 → 512/1800；地球 21600 → 最大 8192）。
- 颜色重采样是对 sRGB 编码值的精确面积平均（整数运算的重叠权重），有 alpha 时只对有数据像素平均；输出像素的有数据足迹占比 ≥ 50 % 才不透明，
  alpha 保持二值，缺测处透明（alpha 0），不补洞。说明里保留来源原文；来源原文写“left black”时，发布说明另加一句：那是归一化栅格的表示，
  发布层里这些像素是透明的。巨行星的黑色未覆盖区来自显式 `<id>.coverage.png`，
  缺测为 alpha 0，显示端应在那里显示回退层；`provenance.json` 的 `noData.mask` 记录掩膜哈希、被遮像素数、其中非黑像素数和被观测的黑像素数（仅作对照，不参与判定）。
- 编码默认为有损 WebP（quality 90，method 6，alpha 无损）。带显式掩膜的彩色来源（巨行星、水星）改用无损 WebP（单文件不超过
  `LOSSLESS_MAX_BYTES` = 60 MB，否则回退有损），因为 4:2:0 色度在缺测边缘和水星假彩色上产生红绿杂色（有损色度误差 P99.9 约 48）。
  灰度来源保持有损（色度误差 ≤1）。已有 JPEG 在等宽层原样保留（Ceres/Vesta 4096），其余层来自它的解码。
  libwebp 对全不透明的图会丢弃 alpha 平面，因此带掩膜来源的某层可能是 RGB 文件，表示该层确实没有缺测。
- 有 alpha 的层，alpha 0 下的 RGB 不是数据：先在 3 px 内复制最近的观测像素（欧氏距离，经度环绕），更远处用 pull-push 平滑均值，
  再用 WebP `exact` 原样保存，使色度子采样和显示端的直通 alpha 双线性过滤不把黑色带进观测边缘。alpha 严格二值，含义不变。
  只有带 alpha 的层改用此编码（指纹键 `alphaEncoding`），其余层不重编码。`provenance.json` 记录每层 `encode`、`hiddenRgb`、
  边缘 PSNR（`edgePsnrDb`，距缺测 2 px 内的观测像素）、晕（`haloMean`，观测边缘到相邻透明像素的亮度跳变）与自然梯度（`validGradMean`）。
- 高程层宽：1024、4096、8192 中不超过 DEM 宽者。小端 int16、米、行优先（西北起）、无文件名头的裸 gzip，缺测 −32768。
  地球三层直接对 DEM 做有效均值面积重采样；其他天体的 8192 层是已发布的网格原样，4096/1024 由它做有效均值（覆盖不足 50 % 记缺测），
  四舍五入取偶。`datum` 取自来源 json（地球为 EGM2008 大地水准面高）。高程只来自真实 DEM，不由颜色合成。
- 每个高程层另有 `decodedSha256`：解压后的小端原始 int16（`width*height*2` 字节）的 SHA-256。`sha256` 覆盖磁盘/传输的 `.i16.gz` 字节；
  HTTP 服务器按 `Content-Encoding: gzip` 自动解压时只剩解码后的字节，此时用 `decodedSha256` 校验（`src/data/atlasLevel.ts` 的 `readAtlasLevel` 已支持）。
  `build.py` 为已发布而缺该字段的层只解压计算哈希，不重编码；`gzip` 文件字节不变。
- 地球 `water` 层：宽度取颜色层宽度中属于 512/2048/4096/8192 的各档，文件 `earth/water-<width>.u8.gz`，裸 gzip 的无符号 8 位，
  行优先（西北起，西→东、北→南），0 = 陆，255 = 水，中间值 = 格元经纬度足迹内水的精确面积占比 ×255 四舍五入取偶。
  `sha256` 为存储字节、`decodedSha256` 为解压后 width*height 字节，与高程同契约。它与颜色 alpha 无关，不标记、不填补也不覆盖颜色缺测；
  冰架为陆，海冰、潮汐、海平面、水深都不在其中。源掩膜的已知伪影（反子午线东缘伪陆楔、89°S 一圈部分水、南极点末行）原样保留并写入说明。
- `manifest.json` 里 `sha256` 是原始下载文件的哈希，各层 `sha256` 是发布文件的哈希，二者不同；`description` 保留来源原文并追加有损重编码、
  缺测与哈希角色说明。`provenance.json` 记录归一化中间文件的哈希、各层的 PSNR/最大误差/透明比例。

## 校验（verify.py）

清单严格键与类型、层升序、2:1、文件名、字节数、SHA-256、无多余文件；来源哈希与 json 一致，并重算 `raw/` 下载文件的哈希；
地球另核站点文档、NASA GeoTIFF 头（左上 (−180, 90)、1/60°、PixelIsArea）和 DEM 地理变换；
掩膜独立重读并核对二值、与构建所用 alpha、证据副本哈希、来源 notes 的已观测比例一致，最高层解码 alpha 与掩膜逐像素相同；
由 `GDAL_NODATA` 生成的掩膜再从原始 GeoTIFF 重读标签，并在随机行与边界行上独立重算 ≥50 % 足迹覆盖，与掩膜逐像素比较；
无损层核对 VP8L 容器、等宽层观测像素与归一化图完全相同；有 alpha 的层核对边缘 PSNR ≥ 30 dB、晕 ≤ 2×自然梯度 + 4；
颜色解码后与 Pillow BOX 独立缩小对比 PSNR、±2 像素平移误差在零平移最小（配准）、alpha 与来源覆盖一致、随机像素的精确分数面积均值；
高程核对 `decodedSha256` 等于解压字节的哈希并与 provenance 一致、层限制符合 `checkAtlasLevel`；解压后核对大小、缺测、范围、8192 层与已发布网格相同、粗层等于有效均值、随机/边/极点格与真实 DEM（地球 tif，月球 LOLA、水星 MESSENGER、
金星 Magellan、火星 MOLA 原始下载）直接重算对照，以及山峰、海沟、冰盖等朝向锚点；颜色与高程的互相关在零平移取峰（耦合弱的天体报告“不确定”）。
地球水面另核：来源 PNG 的字节、SHA-256、存档 SHA-1 与 16 级灰度编码；若有 `world.watermask.86400x43200.bin.gz`（同样按存档 SHA-1 固定）则流式重算每个 4×4 块；
每一级都用逐行加权、列向精确积分独立重算全部格元（只允许 0.5 平局 ±1）；8192 级整数块均值与粗级相差 ≤1；面积加权水比例与记录、来源一致；
已知地点（180° 两侧太平洋、里海、北冰洋、维多利亚湖、苏必利尔湖、贝加尔湖、拉普拉塔河口、鄂毕河口、死海为水，盖塔拉洼地、撒哈拉、格陵兰、
南极高原和罗斯、龙尼、菲尔希纳、埃默里、拉森 C 冰架为陆，直布罗陀海峡、开罗尼罗河为中间值）；伪影区外反子午线连续；与颜色 B−R、高程 <0 的互相关在零平移取峰；
证据哈希与说明文字。
