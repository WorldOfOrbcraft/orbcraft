# 缩放状态与显示名称

[当前指南 · 坐标、投影与测地](guides/map.md) · [手册](README.md)

存储投影 ID、中心、缩放和视口信息。界面名称由当前语言决定。

**验收方法**　切换语言再恢复视图，检查中心不变，并在新尺寸下重新评估缩放。

## 相关入口

[`./projections`](guides/map.md#projections) · [`.`](guides/map.md#core) · [`./view`](guides/interaction.md#view)

<details>
<summary>历史资料 · Zoom and names (0.15.5)</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

Five changes to the projection core and the catalogue (`src/core/projection.ts`, `src/core/projectionRegistry.ts`,
`src/core/projectionNames.ts`, `src/projections/**`). Tests: `tests/unit/zoom-names-0155.spec.mjs`, with the bounds
test of `names-chunks.spec.mjs` and the file list of `package-layout.spec.mjs` brought up to date.

## What changed

1. **`matchZoom` takes a definition.** Either map may be a `ProjectionDefinition` (the `definition` of
   `/projections/<id>`, or a site's own) that need not be registered; its latitude range is its own. An id must still
   be registered, except the core five and the four azimuthal maps below, which matchZoom knows without their
   definitions: a site can match the zoom of the azimuthal equal-area or equidistant map before its module has loaded.
2. **The four azimuthal maps have their centre scale and width written out** beside the core five's
   (`zoomScales`, one table of `[centre scale, unit width]`): the equal-area, equidistant and gnomonic maps keep the
   scale at their middle (1); the stereographic map halves it (**0.5**, not 1: d3's raw formula is tan(c/2), whose
   derivative at the centre is ½). Widths: 4, 2π, 2 tan 71°, 2√3. Mercator's sec φ is now taken from the latitude
   clamped to its band directly rather than through `normalizeCamera`, which `matchZoom` no longer bundles.
3. **Closed-form bounds for the four azimuthal discs**: azimuthal equidistant π (measured 3.1415752056, the radius of
   d3's clip circle at 180° − 0.001°), azimuthal equal-area 2 (measured 2.0000000144), stereographic tan 71°
   (measured 2.9042107954) and gnomonic √3 (measured 1.7320507378).
4. **The registry is its own module** (`core/projectionRegistry.ts`: `registerProjection`, `registeredProjections`, the
   latitude ranges of `normalizeCamera` and `invertPoint`). `createProjection` and the core definitions stay in
   `core/projection.ts`, which re-exports the registry's functions (and `MERCATOR_LATITUDE_LIMIT`), so every import
   path of 0.15.4 still works. `register()` of each `/projections/<id>` imports the registry alone. To keep a core id
   from being taken by another definition without bundling the core table, `coreProjectionDefinitions` is made by a
   pure call `markCore([...])` that the registry checks against: whoever holds a core definition has evaluated it.
5. **A `Label` for each projection** (`mollweideLabel: ProjectionLabel = {en, zh}`; type `ProjectionLabel`), the name
   alone, for a page that knows its ids. It equals the `name` of `mollweideName` but is a literal of its own, so that
   neither brings the other: the `Name` constants and `projectionNames` are unchanged objects of the same shape.

## Evidence

- **matchZoom, 0.15.4 against this branch**, every pair of the 50 maps × 7 cameras (17,500 calls, both packages'
  `dist`, catalogue registered): 0 difference, to the bit, wherever neither map is one of the four azimuthal maps. With
  one of them the difference is the log2 of its change of width, within 2 · 10⁻¹² (the measured centre scale against
  the closed form): equal-area 1.04 · 10⁻⁸, stereographic 4.09 · 10⁻⁸, gnomonic 5.81 · 10⁻⁸, equidistant
  8.01 · 10⁻⁶ of a zoom. fitZoom of the four moves by the same amounts.
- The table holds to the measure: for each of the four, matchZoom of its id and of the same definition under an id
  matchZoom has no table for (so measured on d3) agree within 10⁻⁹ for six cameras, to and from two maps.
- Before loading: in a fresh process, `matchZoom('equirectangular', 'azimuthal-equal-area', …)` is `z + log2(4 / 2π)`
  with nothing registered; `'mollweide'` is the error of an unknown projection; Mollweide's `definition` gives
  `z + log2(4√2 / 2π)`, equal to the bit to what its id gives once registered. Every map of the catalogue as a
  definition gives what its id gives (to the bit, six cameras); a definition's latitude range clamps the camera as
  `normalizeCamera` does once it is registered (Lambert conformal conic at 89° gives what it gives at 85°).
- The registry's rules, as 0.15.4's (the fresh-process tests of `shaking-0152.spec.mjs` pass unchanged), and from the
  registry module alone: a copy of Mercator's definition is refused, its own definition registers again.
- No core definition in a register: the bundles of `register` of `/projections/azimuthal-equal-area`, `mollweide` and
  `conic-conformal`, of `registerProjection` and of `registerProjection, normalizeCamera, invertPoint` hold neither
  Equal Earth's name nor its width; with d3 bundled, a `register()` is within 300 B gzip of its `definition` alone.
- Labels: `mollweideLabel` alone bundles its two strings (no id, family or properties) and is at least 50 B gzip
  smaller than `mollweideName`; six labels at least 80 B smaller than six names; the names no larger than in 0.15.4.

## Sizes

`bun tools/perf/entry-sizes.mjs`-style probes (Bun.build, minified, gzip level 9), 0.15.4's `dist` (fb961e9) against
this branch; kB minified / kB gzip, the difference in gzip bytes. `--d3`: d3-geo and d3-geo-projection bundled.

| Entry or import | 0.15.4 | 0.15.5 | Δ | `--d3`: 0.15.4 | `--d3`: 0.15.5 | Δ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `. matchZoom` | 1.7 / 0.9 | 1.5 / 0.8 | −78 | 1.6 / 0.9 | 1.3 / 0.8 | −78 |
| `. registerProjection` | 1.8 / 0.9 | 0.5 / 0.3 | −573 | 23.3 / 9.3 | 0.4 / 0.3 | −9013 |
| `/projections/azimuthal-equal-area register` | 2.5 / 1.2 | 1.2 / 0.7 | −497 | 24.0 / 9.6 | 21.6 / 8.8 | −825 |
| `/projections/azimuthal-equidistant register` | 2.6 / 1.2 | 1.3 / 0.7 | −489 | 24.0 / 9.6 | 21.7 / 8.8 | −821 |
| `/projections/mollweide register` | 2.4 / 1.2 | 1.1 / 0.7 | −500 | 24.4 / 9.7 | 22.1 / 8.9 | −818 |
| `/projections/conic-conformal register` | 2.2 / 1.1 | 0.8 / 0.6 | −495 | 24.1 / 9.7 | 21.8 / 8.8 | −836 |
| `/projections registerExtendedProjections` | 18.1 / 5.3 | 16.8 / 4.9 | −390 | 50.8 / 18.4 | 49.4 / 18.0 | −412 |
| `/projections/stereographic definition` | 0.7 / 0.5 | 0.7 / 0.5 | +7 | 21.2 / 8.5 | 21.2 / 8.5 | +7 |
| `/projections/azimuthal-equal-area definition` | 0.7 / 0.5 | 0.7 / 0.5 | −7 | 21.3 / 8.5 | 21.2 / 8.5 | −7 |
| `. createProjection` | 3.2 / 1.5 | 3.2 / 1.5 | +20 | 24.6 / 9.8 | 24.7 / 9.8 | +4 |
| `. fitZoom` | 1.4 / 0.7 | 1.4 / 0.7 | +3 | 1.3 / 0.7 | 1.3 / 0.7 | +2 |
| `. mollweideName` | 0.1 / 0.1 | 0.1 / 0.1 | ±0 | | | |
| `. equalEarthName … robinsonName (six names)` | 0.8 / 0.4 | 0.8 / 0.4 | −2 | | | |
| `. mollweideLabel` | new | 0.1 / 0.1 (85 B) | | | | |
| `. equalEarthLabel … robinsonLabel (six labels)` | new | 0.4 / 0.3 (279 B) | | | | |
| `. projectionNames` | 6.2 / 1.7 | 6.4 / 1.7 | +11 | | | |
| `.` (`export *`) | 24.3 / 9.0 | 28.3 / 9.8 | +819 | 46.7 / 17.7 | 50.7 / 18.5 | +824 |
| `./projections` (`export *`) | 29.5 / 7.8 | 33.2 / 8.4 | +616 | 62.2 / 20.9 | 65.9 / 21.5 | +644 |

- `register()` of one map no longer carries the core table (the five definitions, their names and, with d3 bundled,
  the five d3 projections that `registerProjection` reached through it): about 0.5 kB gzip less, 0.8 kB with d3.
- `createProjection` carries `markCore` and the registry's module boundary: +20 B gzip (+4 with d3). This is the cost
  of the split for a page that registers nothing; every page that registers one map gains far more.
- `.` and `./projections` imported whole (`export *`) carry the 50 labels (≈0.7 kB gzip); named imports carry only the
  labels they name.
- A label saves 64 B gzip against its name alone (85 against 149 B), six labels 105 B against six names.

## Measured bounds that are closed forms, or are short

A finer measure than `measureUnitBounds` (every 0.5° of the sphere, every 0.001° along the meridians of ±180° and the
edge parallels, the clip circle every 0.01°), against the bounds the definitions carry:

- **Short of the world** (the measure of whole degrees misses an extremum between them; the carried bounds cut a
  sliver off the map, under a pixel below zoom 10): loximuthal x by 5.8 · 10⁻⁶ (2.93932229552 against 2.9393051376),
  Bonne x by 9.1 · 10⁻⁶ and its southern y by 3.7 · 10⁻⁵ (−2.483447760745 against −2.4833550566), polyconic y by
  3.7 · 10⁻⁶ (2.407633359629 against 2.4076245433). Not changed here: none has a simple closed form, and the fix
  belongs to `measureUnitBounds` itself (sampling between whole degrees), which would change its output for every
  definition made outside the catalogue.
- **Closed forms written to 11 significant digits, outward** (within 7 · 10⁻¹¹ of the closed form; left as they are):
  π for the x of Aitoff, sinusoidal, Wagner VI, Van der Grinten, Nell–Hammer, Lambert cylindrical equal-area, Miller,
  Robinson, Patterson and polyconic (and Van der Grinten's y); π/2 for the y of Aitoff, sinusoidal, Wagner VI,
  Kavrayskiy VII and loximuthal and for the north of the equidistant conic and Bonne; 1 + π/2 and π/2 for Winkel
  tripel; π − 2 for Nell–Hammer's y; 2√2 and √2 for Mollweide and Hammer; √2 for Gall–Peters' y; π cos 45° and
  1 + √2/2 for Gall's stereographic map; π cos 30° and 1 / cos 30° for Behrmann; π√3/2 for Kavrayskiy VII's x; 2√π and
  √π for Foucaut; 1/√3 for the satellite's disc.
- Transverse Mercator's square of 2π (by definition, not measured) lies outside the drawn world (x 3.1316) by
  3.2 · 10⁻³, as before.

## For the sites

- **Arda** (`src/map/projection-choice.ts`): `homeZoom` can call `matchZoom('equirectangular', id, camera)` for both
  azimuthal maps at once, without the `ready` set or the `undefined` while a module loads (the 19 lines).
- **Any site or worker that registers maps of `/projections/<id>`** loads about 0.5 kB gzip less per first register
  chunk, with nothing to change.
- **Sites that show only names** (Arda's menu, Azeroth, Stellaris, Warhammer): `import {mollweideLabel}` in place of
  `mollweideName` where only `.name` is read, about 64 B gzip less each.
- **Sites that match zoom before a map is registered** may pass the module's `definition` instead of waiting to
  register it.

</details>
