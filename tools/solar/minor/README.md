# 小天体与矮行星全球图（minor）

从 NASA/USGS/DLR 公开原始栅格重建 Orbcraft 的小天体与矮行星全球贴图。当前覆盖六个天体，其余天体的核查结论见文末。
所有工具只依赖 `python`、`uv`（`rasterio`、`numpy`、`scipy`、`pillow` 由 `uv run --with` 临时提供）。

```
rtk proxy python tools/solar/minor/fetch.py                       # 下载原始栅格 → .local/solar-source/minor/raw/（可续传，记录 sha256）
rtk proxy uv run --with rasterio --with numpy --with scipy --with pillow python tools/solar/minor/normalize.py
rtk proxy uv run --with rasterio --with numpy --with pillow python tools/solar/minor/verify.py
```

`--work DIR` 改工作目录（默认 `.local/solar-source/minor`），`--only id,id` 只处理部分天体。
输出在 `<work>/out/`：`<id>.png|jpg`、`<id>.json`，质检数据在 `out/qa/<id>.qa.json`（不发布）。
`sources.json` 是唯一的来源清单：下载地址、USGS 页面、署名、许可页、PDS/ISIS 标签里的几何。改来源只改它。

## 输出约定

- 2:1 等距圆柱，像素边缘范围：经度 −180…180（列 0 为西缘，东经为正），纬度 90…−90（行 0 为北缘）。
- 宽度取 `min(4096, 源图每 360° 的像素数)`，从不放大。当前六张源图都比 4096 宽，全部输出 4096×2048。
- 重采样是对有效像素的精确面积平均，不拉伸、不调色、不锐化。源图缺测处不会向外渗出暗边。
  输出像素的有效足迹占比 ≥ 50 % 才算有效。
- 缺测保持缺测：有缺测的天体输出 PNG（灰度+alpha 或 RGBA），缺测像素 alpha=0；没有缺测的输出 JPG（质量 93，4:4:4）。
  不补洞、不外推、不合成。
- `<id>.json` 为 `{id,naif,name,color:{file,width,height,sourceUrl,downloadUrl,sha256,credit,licenseUrl,description}}`。
  `sha256` 是下载到的源文件的哈希（与 `raw/manifest.json` 一致，`verify.py` 会重新计算）。
  `description` 写明产品性质（图像镶嵌、增强色、不是反照率）、分辨率与缩小倍数、缺测比例和已知局限。

## 经度和几何是怎么核对的

`normalize.py` 不信任网页，只信文件自己的地理参考：从 GeoTIFF/ISIS 读出球半径、中央经线和地理变换，
再与 `sources.json`（来自 PDS/ISIS 标签）比对，偏差超过一个源像素就中止。
这在一处有用：USGS 网页把 Charon 写成 0–360，但文件与 PDS 标签都是 −180…180；Pluto 才是 0–360（中央经线 180），
这里会正确滚动到 −180…180。

`verify.py` 另用独立路径（每个点最近邻、自己处理经度回绕）在原始栅格里查 400 个随机 (经度, 纬度)，
与输出同位置比较：有效/缺测一致率 ≥ 97 %，中位绝对差要明显小于把经度错移 90° 时的差。
最近一次结果：六个天体全部通过，一致率 0.998–1.000，中位差 1–7，错移 90° 时 17–29。

## 数据源

| id | NAIF | 产品 | 原图 | 缺测（输出） |
| --- | --- | --- | --- | --- |
| ceres | 2000001 | Dawn FC 全球镶嵌，DLR 2016-02，约 140 m/px，灰度 | 21093×10546 | 无；极区近黑 |
| vesta | 2000004 | Dawn FC HAMO 全球镶嵌，DLR，约 60 m/px，灰度 | 26704×13352 | 无；北纬约 70° 以北近黑 |
| pluto | 999 | New Horizons LORRI+MVIC 全球镶嵌 300 m/px，灰度 | 24888×12444 | 31.9 %，南纬 38.4° 以南全缺 |
| charon | 901 | New Horizons LORRI+MVIC 全球镶嵌 300 m/px，灰度 | 12693×6347 | 34.0 %，南纬 36.9° 以南全缺 |
| triton | 801 | Voyager 2 全球彩色镶嵌 600 m/px（增强色，PIA18668） | 14138×7069 | 38.6 %，北纬 44.6° 以北全缺 |
| phobos | 401 | Viking Orbiter 镶嵌（Stooke，DLR 控制网），40 px/° | 14400×7200 | 0.01 %（源图零值） |

下载地址与页面见 `sources.json`。USGS Astropedia 各产品页标注 Access Constraints 为 None（Triton 标 public domain），
Use Constraints 为 “Please cite authors”；`licenseUrl` 指向 USGS 版权与署名政策。署名按各产品的 Credit 与引用文献写入 `credit`。
再分发时必须保留 `credit`，并保留作者引用要求。

## 限制与不可混淆之处

- 这些都是图像镶嵌，不是真彩色，也不是校准过的反照率图。Pluto/Charon 为 8 位线性拉伸；Triton 的颜色由橙、紫、紫外滤光片合成，
  属增强色；Ceres/Vesta/Phobos 带有光照与相位差异。不要把它们当科学反照率用。
- 分辨率在图内不均匀。Pluto、Charon、Triton 只有一部分是高分辨率，其余是低分辨率覆盖（明显模糊）；源图像素尺度只对最好区域成立。
- 未观测区域（Pluto/Charon 南部极夜、Triton 北半球）按来源保留缺失，没有用任何模型或相邻数据填补。
- Triton 数据由生产者把仪器网格线用邻近像素填过（USGS 页面说明）。Vesta 数据按 USGS 说明做过 150° 东移到 IAU Claudia Double Prime
  系统（Claudia 环形山在 146°E），原卷边处一条无数据线由发布方用相邻像素覆盖。
- 镶嵌按球面投影；Vesta、Phobos 等不规则天体的表面不在参考球上，投影是示意性的。球半径：Ceres 470 km、Vesta 255 km、
  Pluto 1188.3 km、Charon 606 km、Triton 1350 km、Phobos 11.1 km。
- 零值既是 8 位源图的缺测标记，也在 Pluto/Charon 里是拉伸后保留的无数据值（有效值为 1–255）。Phobos 的 0.01 % 零值像素按缺测保留，可能含极暗的真实像素，影响可忽略。
- Ceres 与 Vesta 的本初子午线沿用分发文件，没有按 IAU 最新定义重新核对；下游若要对齐 IAU 经度，需单独核实。

## 已核查、未纳入的天体

- 天王星卫星（Miranda、Ariel、Umbriel、Titania、Oberon）：USGS 只提供 1988 年 PDF 空刷图、未校正图像和控制网，覆盖 25–45 %，
  没有数字全球栅格，不做。
- Deimos：USGS 无全球镶嵌栅格，只有 SBMT 图像数据；PDS 的 Stooke 地图是分幅图，不是全球 2:1 栅格，不做。
- Proteus、Nereid：未找到公开的全球镶嵌栅格。
- Pluto/Charon 全球彩色图：PDS 有 MVIC/LEISA 派生彩色与吸收带图（`plutosystem_composition`，约 650 m），含近红外通道，属扩展色。
  本轮没有取，作为可选后续。

## 版权与来源核验记录

获取时间与哈希在 `raw/manifest.json`（含 HTTP Last-Modified）。产品页快照在 `.local/solar-source/minor/pages/`。
