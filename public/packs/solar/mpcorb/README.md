# Solar MPCORB snapshot

Open `/packs/solar/mpcorb/index.html` on the Orbcraft static host. Try `433`, `2024 YR4`, or `00433` in packed mode. Lookups fetch one compressed index shard and the matching original metadata and Float64 orbit chunks from the same origin. Displayed elements are fitted osculating elements at the stated epoch. Missing magnitude is shown as null. [MPC orbit format](https://minorplanetcenter.net/iau/info/MPOrbitFormat.html)

The exact Solar release archive is retained locally for reproduction. Its anonymous cross-origin URL returned HTTP 404, so the page uses the extracted same-origin files. The archive and extracted files total about 1.07 GB. Serve the metadata, binary and index files unchanged.

Rebuild with Python 3.11+ from this directory:

```powershell
rtk proxy py -3 -B build.py asteroid-dataset.tar.gz D:/repo/solar/.cache/orbcraft-body-inventory-20261127
```

The build checks the pinned archive SHA-256, every JPL shard's SHA-256, and both inventories' record counts. The comparison uses permanent numbers and exact provisional designations with whitespace removed and letters uppercased. Survey suffixes and the `A/` prefix remain part of the key. The JPL keys come from the primary designations in its numbered and unnumbered asteroid sources. Match counts are distinct keys. Duplicate keys retain candidate counts for both sources. Unclassified rows retain source IDs and original labels. Number-to-designation crosswalks, alternate designations, names, comets and satellites fall outside this comparison.

| Key | Both | MPCORB only | JPL only |
| --- | ---: | ---: | ---: |
| Permanent number | 895,900 | 0 | 10 |
| Provisional designation | 665,271 | 0 | 28,387 |

# Solar MPCORB 快照

在 Orbcraft 静态站点打开 `/packs/solar/mpcorb/index.html`。可输入 `433`、`2024 YR4`，或切换压缩编号模式查 `00433`。页面按需读取同源压缩索引、原始元数据和 Float64 轨道块。轨道字段为指定历元的拟合密切轨道根数，缺失星等显示为 null。

本地保留 Solar 锁定归档供复算。匿名跨域请求返回 HTTP 404，页面改用同源静态文件。归档与解出的文件共约 1.07 GB。复算使用上方命令，验证归档、各 JPL 分片的 SHA-256 和双方记录总数。

交差结果见上表。匹配依据为永久编号和去空白、转大写的完整临时编号，保留巡天后缀及 `A/` 前缀，按不同键计数。重号保留两边候选数量，规则外记录保留原始编号和来源。编号转换、别名、名称、彗星及卫星不计入本次交差。
