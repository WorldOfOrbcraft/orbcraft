# 月球与火星实测素材：获取与地理规范化

本目录为 Solar 发布流程准备月球（`moon`，NAIF 301）与火星（`mars`，NAIF 499）的中间数据。
工具只在仓库外的 `.local/solar-source/lunar-mars/` 读写，不进入包的 `src/` 或 core，
也不负责打包或发布。

## 运行

在仓库根目录执行。只需 `uv`；科学库由 `uv run --with` 临时提供。

```sh
rtk proxy uv run --no-project python -I tools/solar/lunar-mars/fetch.py
rtk proxy uv run --no-project --with numpy --with rasterio --with pillow python -I tools/solar/lunar-mars/normalize.py
rtk proxy uv run --no-project --with numpy --with pillow python -I tools/solar/lunar-mars/verify.py
```

- `fetch.py`（仅标准库）按 `sources.json` 下载到 `.local/solar-source/lunar-mars/raw/`，支持断点续传，
  核对字节数和固定的 SHA-256，并写 `raw/SHA256SUMS`。哈希不符时退出码为 1。约 1.7 GB。
- `normalize.py` 生成 `<id>.png`、`<id>.i16`、`<id>.json` 和 `normalize-log.json`。2026-12-17 实测约 85 秒。
  `--only moon|mars` 只处理一个天体。
- `verify.py` 检查 JSON 字段、源哈希、文件长度和 2:1 比例，再用地标核对南北、东西和经度零点。
  `--preview DIR` 另写 1024×512 预览图。

## 输出约定

| 项 | 约定 |
| --- | --- |
| 网格 | 等距圆柱，天体固连、行星中心纬度，东经为正。8192×4096，源数据不足时取不超过源采样的 2 的幂宽度，不放大 |
| 像素 | 第 `col` 列第 `row` 行覆盖经度 `[-180+col·dx, -180+(col+1)·dx]`、纬度 `[90-(row+1)·dy, 90-row·dy]`，中心为 `(-180+(col+0.5)·dx, 90-(row+0.5)·dy)`，`dx=360/W`，`dy=180/H`。第 0 行在北，第 0 列从 −180° 起 |
| 重采样 | 精确面积平均：按可分离的盒积分计算，边缘像素按覆盖比例加权。不插值造数，也不丢弃源像素 |
| `<id>.png` | 8 位 sRGB RGB，无 alpha |
| `<id>.i16` | 小端 Int16，按行从北到南排列，单位为米，值为相对 `datum` 的高度，四舍五入到整米。`-32768` 表示无效（本批无） |
| `<id>.json` | `{id,naif,name,color:{file,width,height,sourceUrl,downloadUrl,sha256,credit,licenseUrl,description},elevation:{…,datum}}`，`sha256` 是 `downloadUrl` 原始下载文件的哈希 |

## 来源与许可

| 层 | 原始文件 | 出处 | 许可依据 |
| --- | --- | --- | --- |
| 月球颜色 | `lroc_color_16bit_srgb_8k.tif`，8192×4096，16 位 sRGB，2025-12 版 | NASA SVS 4720 CGI Moon Kit，<https://svs.gsfc.nasa.gov/4720/> | SVS FAQ：内容属公有领域，另有说明者除外，<https://svs.gsfc.nasa.gov/help/> |
| 月球高程 | `ldem_64_uint.tif`，23040×11520，uint16 | 同上；LRO LOLA LDEM_64（2019 春季版） | 同上 |
| 火星颜色 | `Mars_Viking_ClrMosaic_global_925m.tif`，23059×11530×3，uint8 | USGS Astrogeology，<https://astrogeology.usgs.gov/search/map/mars_viking_global_color_mosaic_925m> | USGS 公有领域，<https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits> |
| 火星高程 | `megt90n000fb.img`，MEGDR 32 px/deg，11520×5760，大端 Int16 | PDS Geosciences Node，MGS-M-MOLA-5-MEGDR-L3-V1.0，<https://pds-geosciences.wustl.edu/missions/mgs/megdr.html> | NASA 任务数据，<https://www.nasa.gov/nasa-brand-center/images-and-media/> |

USGS 许可页拒绝脚本请求（HTTP 403），需要在浏览器中打开。NASA 名称和徽标不在公有领域，
署名时应使用各 JSON 的 `credit` 文本，不要暗示 NASA 或 USGS 背书。

### 原始文件 SHA-256（已写入 `sources.json`）

```
db7808e878b6a55eb409bb231eab8deb477f84b5c9d7396d76ff73e5d54992d9  lroc_color_16bit_srgb_8k.tif
0f40bce8b42864deddb6943a38474879e691d5b20647aa5e54c2612b23106499  ldem_64_uint.tif
5b3c6bea36cec0ec65b9ce5927db6b1c555c5fae60a227c774f9fcaecdf5bb33  Mars_Viking_ClrMosaic_global_925m.tif
2737ba343ee9298b7f33d65c0b2ecf953ad3d003a961e1c4aaa02aab836a1e49  Mars_Viking_ClrMosaic_global_925m.lbl
09ae1c0956afcdc869bd82c55993849f67c16ef0efe73f38cb1ea204c186ad8b  megt90n000fb.img
7ed187c0e6ce09cbf43e931e5efb0178312fb931003199daaa873c61c76b2e2f  megt90n000fb.lbl
```

## 各层处理

**月球颜色。** SVS 说明此图为全球等距圆柱、以 0° 经度为中心。TIFF 不含地理标签，因此四边按 ±180°/±90° 处理。
尺寸已是 8192×4096，几何不变，只做 `round(v/257)`，从 16 位转为 8 位。

**月球高程。** SVS 的 uint16 版存的是 LOLA 半米值加 20000。换算为 `米 = (v − 20000) / 2`，
再从 64 px/deg 面积平均到 8192×4096。基准为半径 1737400 m 的球面，值为行星半径减 1737400 m。
源范围为 1771..41514，对应 −9114.5..+10757 m。降采样后为 −9099..+10747 m。

**火星颜色。** 依据 GeoTIFF 变换，并按 `EquatorialRadius = 3396190 m` 把米换算成度。
源覆盖经度 −180.0082..+180.0082，比 360° 宽约 1 像素，重采样只取 −180..180。
nodata 为 0，三波段同时为 0 才算缺测，单个波段为 0 仍按真实暗值处理。源中有 11530 个缺测像素，正好一整列，
输出没有空单元。

**火星高程。** 先按 PDS 标签断言行列数、`MSB_INTEGER`、`METER`、经度 0..360 东经为正，以及偏移 2880.5/5760.5，
确认源像素在中心配准、边缘位于整度数。随后整体滚动 5760 列，把 0..360 换为 −180..180，
再面积平均到 8192×4096。基准为 MOLA areoid（GMM3/mgm1025 展开到 50 阶，平均赤道半径 3396000 m），
值为行星半径减 areoid 半径。源范围 −8206..21181 m，输出 −8186..21172 m。

## 方位核对（verify.py，2026-12-17 全部通过）

| 检查 | 结果 |
| --- | --- |
| 月球最高点（文献：201.4°E = −158.6°，5.4°N） | 输出位于 (−158.62, 5.43)，10747 m |
| 月球最低点（Antoniadi，−172.4°，−70.4°） | 输出位于 (−172.51, −70.38)，−9099 m |
| 月球颜色 | 雨海与 +59°E 的危海偏暗，第谷偏亮，背面高地比雨海亮 |
| 火星最高点（奥林波斯山，−133.8°，18.65°N） | 输出位于 (−133.04, 17.34)，21172 m |
| 火星最低点 | 输出位于希腊盆地西北部底部 (62.20, −32.85)，−8186 m |
| 火星颜色 | +69°E 的大瑟提斯比阿拉伯台地暗，也比西经镜像位置暗。预览中颜色上的希腊盆地与高程上的盆地重合 |

输出文件 SHA-256：`moon.png 248b55b5…f84b`、`moon.i16 862e03d6…5718`、`mars.png d65cc844…b8ab`、
`mars.i16 e6ab1dce…5500`，完整值见 verify 输出。PNG 字节依赖 Pillow/zlib 版本。像素值应可在不同环境下复现。

## 限制

- 月球颜色是 SVS 的视觉图，不是辐射定标数据。SVS 原话是 “optimized for aesthetics, not science”。
  ±70° 以外由单色 LOLA 激光反照率（LDAM）填补。科学用途应改用 LROC WAC Hapke normalized 原始镶嵌。
- 月球高程取自 2019 版 LDEM_64，约 474 m/像素，降采样后约 1.33 km/像素。赤道和中纬度可换用
  SLDEM2015 获得更高精度，本批未用。
- 火星颜色的绿波段由 USGS 用红、紫波段平均合成，不是独立观测。红波段约 98% 覆盖，紫波段约 95%。
  极区受季节性霜和 Viking 覆盖影响，有拼接痕迹和偏白区域。原始 925 m/像素，降采样后约 2.6 km/像素。
- 火星高程无观测的格点由 MOLA 团队插值填充，赤道区仅约 55% 的格点有实测，轨迹间隙可达 12 km。
  MEGDR 128 px/deg 或 USGS 463 m 拼图更细，但对 8192 宽网格没有额外信息。
- 两天体颜色和高程分别来自不同任务。像素按经纬度对齐，但控制网有差异，局部可能有几百米级偏差。
- 原始数据与中间文件只在 `.local/`，不入库。重新获取时，上游若替换文件，`fetch.py` 会因哈希不符而失败，
  需要人工复核后再更新 `sources.json`。
