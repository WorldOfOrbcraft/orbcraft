# 地球水层的极区显示修正

开发分支 `next`。

`src/solar/earthWaterDeltas.ts` 是一张小型可逆修正表，作用于已发布的 `public/packs/solar/surfaces/earth/water-<W>.u8.gz`（512/2048/4096/8192 四级）。
它用于显示。修正值由规则推算，不能用作观测记录或初始水深。文件、清单和高程数据保持原样。

## 按需读取

`@dajiaohuang/orbcraft/solar/surface` 默认返回原始覆盖率。显示端可以在单层读取或创建图包读取器时启用修正。

```ts
const mask = await readSolarWaterMask(level, {baseUrl, polarWaterCorrection: true})
const surfaces = createSolarSurfaces(manifest, {baseUrl, polarWaterCorrection: true})
const earth = await surfaces.waterMask('earth', 2048)
```

读取器先校验源数据，再在私有解码缓冲上应用匹配的修正，最后发布或缓存结果。
应用成功时会带有 `displayCorrection: 'earth-polar-v1'`。原件校验失败时读取报错。
没有匹配项、无法载入修正表或无法解码修正记录时，保留原始覆盖率。取消请求仍按取消处理。
需要同时对照两种结果时，可用独立的读取器或直接读取单层。

## 数据格式

```ts
export const earthWaterDeltas: Readonly<Record<string, string>> = { "<decodedSha256>": "<base64>", ... };
```

- key：该级已发布文件解压后字节的 SHA-256（小写 hex），与 surfaces 清单中的 `decodedSha256` 相同。读取端先校验原件，key 不匹配就不能套用。
- value：标准 base64，源码中按 120 字符拆成多段字符串拼接。解码得到 gzip（level 9，mtime 0），解压后是连续记录：
  `u32 LE 起始像元下标（行优先，西北角为 0）` + `u16 LE 长度 L` + `L 字节（原值 XOR 目标值）`。
- 每段都在同一行内，不越界，各段严格升序且不重叠。生成器允许把同一行相邻段之间不超过 8 个零差值并入一段；本版实际没有发生合并。
- 同一份 XOR 再套用一次即恢复原件，所以正向修正和撤回用同一段代码。

## 规则

两条规则都在 21600×10800 的 1/16 水计数网格上执行，来自 `.local/water-refine/scripts/refine.py` 的 P1、P2，并进一步收窄。
P3（内陆水删除）和其它任何湖泊、海岸改动都**不包括**在内。

| 规则 | 条件 | 改动 | 21600 像元 |
| --- | --- | --- | ---: |
| P1 极点 | 源像元中心纬度 ≤ −88°；ETOPO 2022 冰面（取整到米）> 1000 m；oceanmask 计数 > 0；所属 oceanmask 分量（8 邻接，东西回绕）不是主大洋 | 水计数改为 0 | 34,844 |
| P2 日界线 | 与 refine.py P2 相同：日界线两侧各 24 像元窗口内，包含接缝的那段水计数 < 15 的行内连续像元，两端在窗口内都是 ≥ 15，且整段 ETOPO ≤ −200 m。只在行中心纬度 −79..−67（罗斯海）或 ≥ 83（北冰洋）的行上执行 | 水计数改为 16 | 5,483 |

P1 实际命中 −89.99..−89.01° 的 60 行，共 839 个孤立分量，每个分量都整体落在条件内，没有切开任何分量；ETOPO 最低 2,661 m。
P2 实际命中罗斯海 −77.76..−67.13°（4,252 px，每行最长 16 px），以及北冰洋 83.64..89.58°（1,231 px，每行最长 23 px）。
生成器核对过：每个改动像元都属于 `.local/water-refine/out/delta.npz`（SHA-256 `574279db…09ff0`）中同号规则的改动，差值也相同。
那份证据中 P1 共 48,442 px，本表只取其中的极点部分，格陵兰北部等其它孤立“海洋”没有采用。P2 全部 5,483 px 都在上述两个纬带内。

输入为本地 NASA 和 NOAA 原件，先做 SHA-256 校验。不联网，也不用 GSHHG、Natural Earth 或 JRC 作输入。

| 输入 | SHA-256 |
| --- | --- |
| NASA BMNG `world.watermask.21600x10800.png` | `a409f2595be648ecb85485fae03653cb6ab5e2e8f0d7a90353ff462e4b8e407e` |
| NASA BMNG `world.oceanmask.21600x10800.png` | `59da894589c3e4a6a74dc6ddca5668578fecc4ff1830d247d7dbe960fdd1e150` |
| NOAA ETOPO 2022 v1 60″ 冰面 GeoTIFF（`noaa-surface.tif`） | `9d27d4b8ea8e76977e2988bca667d7c8fa68b927355feffcddd6b4875a7fd08e` |

水计数由 `build.py` 的 `load_water_counts` 读取：原始计数 SHA-256 为 `e296fd1a…ab3b`，修正后为 `cbfd56cf…caa1`。
每级都按 `build.py` 的 `build_water` 重采样（`common.area_resize`，float64，band_rows 256，`rint` 四舍六入五成双）。
原计数的重采样结果必须与已发布解码字节逐字节一致，否则生成器退出。四级都一致。

## 各级结果

| 级 | 原件 decodedSha256 | 目标 decodedSha256 | 改变格 | 段数 | 记录字节 | gzip 字节 | 跨 0.5 |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 512 | `e79d2d5f56458ab9493524cca508b9ddd4609a7bd4d0d2939e32035369771136` | `7208aeba3ac0343c23026b8f81bf2cd82cffce9bdc2f04c0eb7c3f6631f2588d` | 873 | 29 | 1,047 | 157 | 0 |
| 2048 | `82e6026f6a1d1100162eb2f3e337909fe5a81e4698525c0d210644b37ab8830b` | `7c4d1fc4076d9624214bb4f5d63dfb7c59ca123f6f70d1b37b0f0ee863d0dcd5` | 3,499 | 102 | 4,111 | 502 | 19 |
| 4096 | `82ef0f08882b7f27a185d608902565ae9093d110b9c422ddbc5ff55d69800ef0` | `23af1a24841d9c4050daea8b12b99e1926fd1721f97af3879a6734a3a612b9d5` | 7,171 | 195 | 8,341 | 1,259 | 121 |
| 8192 | `96d421056832039fbf42e54d7f298f07444f81d1f997cd2ef4765041671219d0` | `d88e1ad3d9997eca46b24c3bb81bc2ac2bae261a4e0f92bcf0c02645b604cb53` | 14,743 | 362 | 16,915 | 3,519 | 420 |

整个 `.ts` 为 8,493 字节。只有确实改变的字节进入记录；没有合并零差值，所以记录里的 XOR 字节全部非零。

## 已知点（显示水份额，修正前 → 后）

| 位置 | 512 | 2048 | 4096 | 8192 |
| --- | --- | --- | --- | --- |
| 最南一行平均 | 0.009 → 0 | 0.033 → 0 | 0.066 → 0 | 0.132 → 0 |
| 罗斯海 −78..−67.5°，最东列（179.x°E） | 0.893 → 0.996 | 0.573 → 0.984 | 0.251 → 0.983 | 0.099 → 0.979 |
| 同纬带最西列（179.x°W，对照） | 0.994 → 0.998 | 0.976 → 0.992 | 0.958 → 0.989 | 0.942 → 0.984 |
| 北冰洋 ≥ 84°，最东列 | 0.966 → 0.984 | 0.914 → 0.981 | 0.889 → 0.981 | 0.875 → 0.981 |
| 全球水面积份额 | 0.714048 → 0.714053 | 0.714059 → 0.714064 | 0.714060 → 0.714065 | 0.714061 → 0.714066 |

数值见 `.local/polar-display/points.json`。

## 作用范围

改变的格只可能出现在两处：南纬 89° 以南，或者经度距 ±180° 不超过 0.4° 外加一格、且纬度在 −79..−67° 或 ≥ 83° 的格。
核验脚本按这个几何范围逐格检查，四级越界数都是 0。生成器另外检查：改变格都与某个改动源像元的面积有重叠。

## 复现与核验

```
rtk proxy python tools/solar/surfaces/polar_display.py            # 写 src/solar/earthWaterDeltas.ts 与 .local/polar-display/
rtk proxy python tools/solar/surfaces/verify_polar_display.py --rebuild
```

依赖 Python 3.13、NumPy、SciPy 与 Pillow，运行约 1 分钟。核验脚本独立解析 TS，逐级检查以下几项：key 等于已发布解码字节的 SHA-256；记录升序、不重叠、不跨行、不越界；
正向套用后得到清单中的目标 SHA-256；再套用一次恢复原件；改变格数与清单一致，且都在上述几何范围内。`--rebuild` 会在临时目录重跑生成器，要求得到逐字节相同的 TS。
生成时的统计和规则掩膜保存在 `.local/polar-display/manifest.json` 与 `rule21600.npz`。

## 局限

- 这是示意性的显示修正，不是观测，也不代表某一年的冰缘或海岸。原件仍是 NASA BMNG 的 MODIS 掩膜。
- P1 只处理 −88° 以南、冰面高于 1000 m 的孤立“海洋”。格陵兰北部冰盖上的“海洋”碎片、罗斯冰架上 ETOPO 约 45 m 的孤立海洋块都保持原样。
- P2 只补全日界线楔形，接缝外沿冰架前缘的单列残差仍在。北冰洋也只处理满足 −200 m 与两端 ≥ 15/16 的行。
- 南极沿岸被掩膜判为陆、而 ETOPO 在 −200 m 以下的约 14 万像元没有处理，内陆湖泊也没有任何改动。
- 表与原件字节绑定。只有解码字节改变时才需要重新生成相应修正。单纯重新压缩不影响匹配。
