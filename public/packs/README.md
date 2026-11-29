# Orbcraft Studio content packs

[中文目录](README.zh-Hans.md)

Français · [Littoral de l’Islande](terrain/locales/fr/README.md) · [Villes romaines](history/locales/fr/README.md) · [Sites fossilifères](paleo/locales/fr/README.md) · [Azeroth](warcraft/locales/fr-FR/azeroth-classic-places.orbcraft.json)

Español · [Sistema solar](solar/locales/es/README.md) · [Creación de mundos](worlds/locales/es/README.md)

日本語 · [太陽系](solar/locales/ja/README.md) · [ワールド作成](worlds/locales/ja/README.md)

Download a project file, then open it in Studio under **保存与加载 → 打开项目**. Use **下载项目** to save an edited copy.

| Collection | Project files and sources |
| --- | --- |
| Coastlines | [Iceland coastline](terrain/iceland-coast.orbcraft.json) · [Scale and source](terrain/README.md) |
| Historical settlements | [Rome and Ephesus, AD 130](history/roman-cities-130.orbcraft.json) · [Location evidence](history/README.md) |
| Fossil localities | [Two fossil sites](paleo/fossil-sites.orbcraft.json) · [Modern locations and geological ages](paleo/README.md) |
| Solar System | [Eight planets and the Moon](solar/catalog.json) · [Full JPL physical atlas](solar/physical-parameters/README.md) · [Sources, units and gas presets](solar/README.md) |
| Jupiter’s Galilean moons | [Physical atlas](galilean-moons/README.md) · [中文](galilean-moons/locales/zh-Hans/README.md) · [日本語](galilean-moons/locales/ja/README.md) |
| Worldbuilding | [Blank template](worlds/world-template.orbcraft.json) · [Original example](worlds/lanxi-example.orbcraft.json) |
| Warcraft | [Azeroth](warcraft/azeroth-classic-places.orbcraft.json) · [Location sources](warcraft/README.md) |
| Warhammer | [The Old World](warhammer/warhammer-old-world-places.orbcraft.json) · [Location sources](warhammer/README.md) |
| Stellaris | Gaia surface studies [1](stellaris/gaia-verdant.orbcraft.json), [2](stellaris/gaia-archipelago.orbcraft.json), [3](stellaris/gaia-horizon.orbcraft.json) · [Seed presets](stellaris/gaia-variations.mjs) |

The standalone browser pages are generated from TSX in `tools/pack-pages`. Run `npm run build:pack-pages` in the repository root after editing a template, translation, or the JPL catalogue. Their checked-in HTML lets downloaded packs open without a frontend build.
