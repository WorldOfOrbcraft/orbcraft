# 太阳系图鉴 v1.0.0

[English](../../README.md) · 简体中文 · [Español](../es/README.md) · [日本語](../ja/README.md)

覆盖八大行星和月球。每个 `*.orbcraft.json` 是 Orbcraft 0.6.0 WorldProject，Studio 的“保存与加载 → 打开项目”可直接读取；`catalog.json` 是带来源和误差的索引。基于源码提交 `ce6159a2d1bdbbccd7fc091c9200c180c9eafe15`。四个 `*.gas.json` 是 `@dajiaohuang/orbcraft/procedural` 的 `parseGasSettings` 输入，供宿主调用 `createGasPlanet`；Studio 项目导入不会自动使用它们。

JPL [行星物理参数](https://ssd.jpl.nasa.gov/planets/phys_par.html) 的平均半径列采用等体积球半径；八行均为该表引用 D（Archinal 等 2018，IAU/IAG 2015 报告）。月球取 [JPL 卫星物理参数](https://ssd.jpl.nasa.gov/sats/phys_par/) 中 Moon 的平均半径及 sigma，半径引用 1。源表未提供这些半径的适用历元，因此记为未指定；检索日期 2026-11-26 是本快照版本标识，不是测量历元。误差按原表 ± 数值逐项转换为米，不自行推定置信水平。只摘录数值事实，未复制论文或图片；引用的论文、图像等独立内容可能具有各自权利，未将整个 JPL 网站标成 CC0。NASA 的[使用指南](https://www.nasa.gov/nasa-brand-center/images-and-media/)涉及 NASA 媒体及标识，第三方素材需单独核权；本包没有 NASA 标识或媒体。

`planet.radiusM` 是米；误差记录在索引并写入项目笔记。坐标约定是物体固定、东经北纬为正的度数，全球范围为 [-180, -90, 180, 90]；没有地理要素，默认相机 0°/0° 只用于查看，不是指定时刻的朝向。2×2 全 null 网格代表完全无高程覆盖，非零高程观测或重建。球体采用平均半径，不能体现扁率；巨行星不具有由这些数据支持的固体地面。未提供真实表面、纹理、轨道、恒星、其他卫星或位置历元。四份气态参数的预设和种子是原创示意，不是观测、反演或历史状态；颜色、环与天气未经过科学拟合，天王星与海王星只靠种子区分。

九份项目均经当前 Studio 文件输入加载，四份气态配置经同一源码的程序化解析入口校验。

[目录索引](catalog.json)。

英语文件位于包根目录；其他语言使用 `locales/<BCP47>/` 下的同名文件。目录中的项目路径相对于目录文件解析。显示时使用 name，原简体中文标签保存在 nameZh。

名称来源：[中国科学院国家空间科学中心八大行星介绍](https://self.kepu.net.cn/self_yj/202103/t20210330_492371.html)及[中国科学院国家空间科学中心月球访谈](https://www.nssc.cas.cn/ggfw/jnxc_1/200512/t20051215_2464784.html)。

[完整物理参数表](../../physical-parameters/README.md)

[Solar 天体来源目录](../../inventory/index.zh-Hans.html)
