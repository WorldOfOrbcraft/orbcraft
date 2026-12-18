# JPL 小天体物理参数

[浏览图鉴](index.html) · [English](README.md) · [机器可读数据](catalog.json)

本快照覆盖 Orbcraft 太阳系清单中的 172 个小行星类条目和 2 颗彗星。直接打开 HTML 文件，或访问站点的 `/packs/solar/sbdb/index.html`。可按名称、编号或 JPL SPK ID 搜索，展开条目查看物理参数和原始响应。

图鉴逐行保留 JPL 返回的原值、单位、1σ 不确定度、依据和备注。横线表示 JPL 未提供该栏内容。「SBDB 未提供」列出本快照其他天体有记录、但当前天体缺少的字段。缺测标记仅描述这份数据库快照，其他来源可能有测量。缺测值未作估算。部分参数属于模型值或假定值，以来源备注为准。

查询时间以 UTC 记录。原始响应与查询回执见 [raw/](raw/)。目录保留清单来源与 SHA-256 摘要，并分别记录清单编号及 JPL SPK ID。

身份由 [identity.json](identity.json) 固定，不再从编号数字推测。Solar 中形如 95xxxxxxx 的编号是双星系统编号，并非 MPC 小行星编号。本快照中的 953031823（1998 WW31）与 953092511（2001 QW322）经审核后的 SPK ID 50031846、50092534 取数。此前这两个编号下误存了 31823 Viete 和 92511（2000 NK20）的响应，现已移出。成因与证据见 identity.json 的更正记录和 `docs/sbdb-identity.md`。另有 120132 的清单名称与 SBDB 自身名称不同，也在其中列出。

[NASA/JPL SBDB API 说明](https://ssd-api.jpl.nasa.gov/doc/sbdb.html) · [JPL API 使用规则](https://ssd-api.jpl.nasa.gov/doc/index.php)
