# 太陽系図鑑 v1.0.0

[English](../../README.md) · [简体中文](../zh-Hans/README.md) · [Español](../es/README.md) · 日本語

8惑星と月を収録しています。Studio の保存・読み込み画面から *.orbcraft.json を開けます。Orbcraft 0.6.0 の WorldProject 形式で、ソースのコミット ce6159a2d1bdbbccd7fc091c9200c180c9eafe15 に基づきます。[カタログ](catalog.json)に出典と不確かさを収録しています。4つの *.gas.json は @dajiaohuang/orbcraft/procedural の parseGasSettings で読み込み、ホストから createGasPlanet に渡します。Studio のプロジェクト読み込みでは自動適用されません。

[JPLの惑星物理パラメータ表](https://ssd.jpl.nasa.gov/planets/phys_par.html)の平均半径は等体積球の半径です。8惑星の半径の引用元は D（Archinal ほか 2018、IAU/IAG 2015 報告書）です。月の平均半径とシグマは[JPLの衛星物理パラメータ表](https://ssd.jpl.nasa.gov/sats/phys_par/)の引用元 1 に基づきます。表に適用元期の記載はありません。取得日 2026-11-26 はデータ版の識別に使います。不確かさは原表の ± 値をメートルに換算し、信頼水準は仮定していません。収録したのは数値としての事実です。論文や画像には個別の権利があり、JPLサイト全体をCC0とは扱いません。[NASAの利用ガイド](https://www.nasa.gov/nasa-brand-center/images-and-media/)はNASAのメディアと標章を対象とし、第三者素材の権利は別途確認が必要です。本パックにはNASAのメディアや標章を収録していません。

planet.radiusM の単位はメートルです。不確かさはカタログとプロジェクトの注記に記載しています。座標は天体固定で東経・北緯を正とする度数で、全球の範囲は [-180, -90, 180, 90] です。地理要素はありません。初期カメラの 0°/0° は閲覧用です。全要素が null の 2×2 格子は標高データの欠如を示します。平均半径の球は扁平率を表さず、巨大惑星の固体地表を意味しません。実際の地表、テクスチャ、軌道、恒星、その他の衛星、位置や姿勢の適用元期は収録していません。ガス惑星のプリセットとシードは創作例です。観測や逆解析、過去の状態に基づくものではありません。色・環・気象は科学的に調整していません。天王星と海王星で異なるのはシードだけです。

元の9件のプロジェクトはStudioのファイル入力で開き、元の4件のガス設定は同じソース版の手続き型パーサーで検証済みです。

英語版はパック直下、他の言語版は `locales/<BCP47>/` に同じファイル名で収録しています。プロジェクトのパスはカタログからの相対パスです。表示には name を使い、元の簡体字名称は nameZh に保持しています。

名称の出典は、[国立天文台の惑星の定義](https://www.nao.ac.jp/faq/a0508.html)と[JAXAの太陽系資料（地球の衛星「月」）](https://edu.jaxa.jp/contents/soratobi/assets/ST2021.pdf)です。

[物理量一覧](../../physical-parameters/README.md)

[Solar 天体データの出典一覧](../../inventory/index.ja.html)
