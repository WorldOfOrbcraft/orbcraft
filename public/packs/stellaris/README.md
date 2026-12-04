# Stellaris Gaia studies

[下载 Orbcraft 天体资源包](stellaris.orbcraft.zip)。在图鉴选择「打开 Orbcraft 资源包」，即可浏览本机 Stellaris 4.6.0 对应的 69 类原创示意。解压后可把 `projects/` 中的 31 份地表项目直接导入 Studio。其余 38 份配方由图鉴读取。两种新增居住站共用轨道居住站配方，映射见包内 `catalog.json` 的 `recipeClass`。包内只含 Orbcraft 生成的数据。

The atlas at `/stellaris.html` accepts a local `surfaces.json` file generated from a Steam installation. Select **本机表面包** to preview available game surface variants. The repository documents the extraction command in docs/stellaris.md.

Verdant Gaia, Archipelago Gaia, and Horizon Gaia are original Orbcraft titles for three illustrative worlds. Open the English project files by default or the matching Simplified Chinese files in `locales/zh-CN/`. Terrain seeds, colors, and dimensions are authored Orbcraft settings.

`pc_gaia` is Gaia World in English and 盖亚星球 in Simplified Chinese. The class names come from Stellaris Corona Borealis v4.6.0 (3d1a), Steam build `26639410`. Orbcraft's class coverage follows the Stellaris 4.5.2 catalog.

For other game languages, choose a language on `/stellaris.html` or pass a code from `stellarisLocales` to `stellarisDisplayName('pc_gaia', locale)` from `@dajiaohuang/orbcraft/worlds`. The language setting applies to the game class label. The three studies have their own project titles.
