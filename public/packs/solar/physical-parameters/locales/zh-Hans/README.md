# 太阳系天体物理参数

目录覆盖 JPL 两张表中的 8 颗行星、5 颗矮行星和 46 颗卫星。卫星表还列出 7 个母天体的标准引力参数（GM）。在 Studio 打开项目后，可在备注中查看测量值。

数据保留原表精度、单位和参考代码。原表未列误差时，`sigma` 为 `null`。数值前的 `<` 表示上限。海卫二的 GM 按表中精度舍入为零，其密度无数据。卫星密度标有 `*` 时，由 GM 和平均半径推算。负自转周期表示逆行自转。所有项目均无地表高程数据。

[机器可读数据](../../catalog.json) · [JPL 行星表](https://ssd.jpl.nasa.gov/planets/phys_par.html) · [JPL 卫星表](https://ssd.jpl.nasa.gov/sats/phys_par/) · [English](../../README.md)

| Studio 项目 | 源名 | 母天体 | 类型 | 中文名称依据 |
|---|---|---|---|---|
| [水星](../../../locales/zh-Hans/mercury.orbcraft.json) | Mercury | 太阳 | 行星 | [依据 1][name-1] |
| [金星](../../../locales/zh-Hans/venus.orbcraft.json) | Venus | 太阳 | 行星 | [依据 1][name-1] |
| [地球](../../../locales/zh-Hans/earth.orbcraft.json) | Earth | 太阳 | 行星 | [依据 1][name-1] |
| [火星](../../../locales/zh-Hans/mars.orbcraft.json) | Mars | 太阳 | 行星 | [依据 1][name-1] |
| [木星](../../../locales/zh-Hans/jupiter.orbcraft.json) | Jupiter | 太阳 | 行星 | [依据 1][name-1] |
| [土星](../../../locales/zh-Hans/saturn.orbcraft.json) | Saturn | 太阳 | 行星 | [依据 1][name-1] |
| [天王星](../../../locales/zh-Hans/uranus.orbcraft.json) | Uranus | 太阳 | 行星 | [依据 1][name-1] |
| [海王星](../../../locales/zh-Hans/neptune.orbcraft.json) | Neptune | 太阳 | 行星 | [依据 1][name-1] |
| [谷神星](projects/ceres.orbcraft.json) | Ceres | 太阳 | 矮行星 | [依据 1][name-1] |
| [冥王星](projects/pluto.orbcraft.json) | Pluto | 太阳 | 矮行星 | [依据 1][name-1] |
| [阋神星](projects/eris.orbcraft.json) | Eris | 太阳 | 矮行星 | [依据 1][name-1] |
| [鸟神星](projects/makemake.orbcraft.json) | Makemake | 太阳 | 矮行星 | [依据 1][name-1] |
| [妊神星](projects/haumea.orbcraft.json) | Haumea | 太阳 | 矮行星 | [依据 1][name-1] |
| [月球](../../../locales/zh-Hans/moon.orbcraft.json) | Moon | 地球 | 卫星 | [依据 6][name-6] |
| [火卫一](projects/phobos.orbcraft.json) | Phobos | 火星 | 卫星 | [依据 2][name-2] |
| [火卫二](projects/deimos.orbcraft.json) | Deimos | 火星 | 卫星 | [依据 2][name-2] |
| [木卫一](projects/io.orbcraft.json) | Io | 木星 | 卫星 | [依据 3][name-3] |
| [木卫二](projects/europa.orbcraft.json) | Europa | 木星 | 卫星 | [依据 3][name-3] |
| [木卫三](projects/ganymede.orbcraft.json) | Ganymede | 木星 | 卫星 | [依据 3][name-3] |
| [木卫四](projects/callisto.orbcraft.json) | Callisto | 木星 | 卫星 | [依据 3][name-3] |
| [木卫五](projects/amalthea.orbcraft.json) | Amalthea | 木星 | 卫星 | [天文学名词 #153][naer] |
| [木卫十四](projects/thebe.orbcraft.json) | Thebe | 木星 | 卫星 | [天文学名词 #5591][naer] |
| [木卫十五](projects/adrastea.orbcraft.json) | Adrastea | 木星 | 卫星 | [天文学名词 #100][naer] |
| [木卫十六](projects/metis.orbcraft.json) | Metis | 木星 | 卫星 | [天文学名词 #3383][naer] |
| [木卫六](projects/himalia.orbcraft.json) | Himalia | 木星 | 卫星 | [天文学名词 #2449][naer] |
| [土卫一](projects/mimas.orbcraft.json) | Mimas | 土星 | 卫星 | [依据 7][name-7] |
| [土卫二](projects/enceladus.orbcraft.json) | Enceladus | 土星 | 卫星 | [依据 7][name-7] |
| [土卫三](projects/tethys.orbcraft.json) | Tethys | 土星 | 卫星 | [依据 6][name-6] |
| [土卫四](projects/dione.orbcraft.json) | Dione | 土星 | 卫星 | [依据 6][name-6] |
| [土卫五](projects/rhea.orbcraft.json) | Rhea | 土星 | 卫星 | [依据 6][name-6] |
| [土卫六](projects/titan.orbcraft.json) | Titan | 土星 | 卫星 | [依据 8][name-8] |
| [土卫七](projects/hyperion.orbcraft.json) | Hyperion | 土星 | 卫星 | [依据 6][name-6] |
| [土卫八](projects/iapetus.orbcraft.json) | Iapetus | 土星 | 卫星 | [依据 6][name-6] |
| [土卫九](projects/phoebe.orbcraft.json) | Phoebe | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十](projects/janus.orbcraft.json) | Janus | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十一](projects/epimetheus.orbcraft.json) | Epimetheus | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十二](projects/helene.orbcraft.json) | Helene | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十五](projects/atlas.orbcraft.json) | Atlas | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十六](projects/prometheus.orbcraft.json) | Prometheus | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十七](projects/pandora.orbcraft.json) | Pandora | 土星 | 卫星 | [依据 9][name-9] |
| [土卫十八](projects/pan.orbcraft.json) | Pan | 土星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=3252) |
| [天卫一](projects/ariel.orbcraft.json) | Ariel | 天王星 | 卫星 | [依据 4][name-4] |
| [天卫二](projects/umbriel.orbcraft.json) | Umbriel | 天王星 | 卫星 | [依据 4][name-4] |
| [天卫三](projects/titania.orbcraft.json) | Titania | 天王星 | 卫星 | [依据 4][name-4] |
| [天卫四](projects/oberon.orbcraft.json) | Oberon | 天王星 | 卫星 | [依据 4][name-4] |
| [天卫五](projects/miranda.orbcraft.json) | Miranda | 天王星 | 卫星 | [依据 4][name-4] |
| [海卫一](projects/triton.orbcraft.json) | Triton | 海王星 | 卫星 | [依据 6][name-6] |
| [海卫二](projects/nereid.orbcraft.json) | Nereid | 海王星 | 卫星 | [依据 11][name-11] |
| [海卫三](projects/naiad.orbcraft.json) | Naiad | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=3001) |
| [海卫四](projects/thalassa.orbcraft.json) | Thalassa | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=4036) |
| [海卫五](projects/despina.orbcraft.json) | Despina | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=1051) |
| [海卫六](projects/galatea.orbcraft.json) | Galatea | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=1525) |
| [海卫七](projects/larissa.orbcraft.json) | Larissa | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=2480) |
| [海卫八](projects/proteus.orbcraft.json) | Proteus | 海王星 | 卫星 | [天文学名词](https://nadc.china-vo.org/astrodict/termdetails?id=3426) |
| [冥卫一](projects/charon.orbcraft.json) | Charon | 冥王星 | 卫星 | [依据 5][name-5] |
| [冥卫二](projects/nix.orbcraft.json) | Nix | 冥王星 | 卫星 | [依据 10][name-10] |
| [冥卫三](projects/hydra.orbcraft.json) | Hydra | 冥王星 | 卫星 | [依据 10][name-10] |
| [冥卫四](projects/kerberos.orbcraft.json) | Kerberos | 冥王星 | 卫星 | [依据 10][name-10] |
| [冥卫五](projects/styx.orbcraft.json) | Styx | 冥王星 | 卫星 | [依据 10][name-10] |

[name-1]: https://pweb.cwa.gov.tw/PopularScience/kids/as/as_7.html "中央气象署"
[name-2]: https://www.shao.cas.cn/twxjz/wzll/202302/201504yjlw/202307/P020230711391646636876.pdf "《天文学进展》火星卫星论文"
[name-3]: https://www.igg.cas.cn/kxcb/kxpj/kpdt/202206/t20220628_6467732.html "中科院地质地球所"
[name-4]: https://www.pmo.cas.cn/xscbw/twxb/xbll/2003_2018/2018_59/2018_59_01/201802/P020180211353900502903.pdf "《天文学报》天王星卫星论文"
[name-5]: https://tam.gov.taipei/News_Content.aspx?n=EF86D8AF23B9A85B&s=A85AC5A111130E3E&sms=F32C4FF0AC5C2801 "台北市立天文科学教育馆"
[name-6]: https://pmo.cas.cn/xscbw/twxb/xbll/2024_65/2024_65_1/202402/P020240229352131859262.pdf "《天文学报》太阳系卫星统计"
[name-7]: https://www.cas.cn/kj/202402/t20240208_5005364.shtml "中科院"
[name-8]: https://igg.cas.cn/xwzx/cutting_edge/202601/t20260119_8110862.html "中科院地质地球所土卫六论文介绍"
[name-9]: https://pmo.cas.cn/xscbw/twxb/xbll/2023_64/2023_64_6/202312/P020240201510560404721.pdf "《天文学报》土星小卫星论文"
[name-10]: https://www.ntsec.edu.tw/liveSupply/detail.aspx?a=6829&cat=6841&lid=15598&p=1 "国立台湾科学教育馆"
[name-11]: https://jsas.nju.edu.cn/06/ac/c21048a329388/pagem.htm "南京大学天文与空间科学学院"

[naer]: https://data.gov.tw/dataset/15166 "国家教育研究院《天文學學術名詞》，编号名称转写为简体"
