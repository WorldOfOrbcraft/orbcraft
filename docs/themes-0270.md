# lib-themes-0270: map themes, five presets, theme slices for the painters, thin rings, Stellaris out of the library

0.27.0 line "themes" (`.local/briefs/2026-12-15/0270/themes.md`). Branch `lib-themes-0270` from `next` @ 08dca3b (0.26.0).
The user asked for variable preset styles that several sites share, with what belongs to one work left to that work's
site. This line is the map's half: how a canvas or SVG map is painted. The page's half (tokens, CSS, components) is
`lib-styles-0270`; the nine `--oc-map-*` tokens of the frozen table are where the two meet.

New code is its own module, so an import that does not use it carries none of it
(`tests/unit/shaking-0270-themes.spec.ts`). No byte or time limit is added.

## What is new

### `./themes` (`src/overlays/theme.ts`, also exported by `./overlays`)

`MapTheme` is one serialisable object (`JSON.stringify` and back gives the same theme):

| field | what |
| --- | --- |
| `name`, `scheme` | the preset's name (or a site's own), `light` or `dark` |
| `background`, `ocean` | the canvas, the sea or sky of a sphere |
| `sphere` | the globe's outline (`{stroke, width}`; width 0 draws none) |
| `graticule` | `{stroke, width, label: {font, fill, halo, haloWidth}}` |
| `region` | `land`, `water`, `stroke` (region outlines), `group` (outlines of groups), `fillOpacity`, `selected`, `hovered` (each `{stroke, width}`), `tints` |
| `label` | `place`, `region`, `line`: each `{font, fill, halo, haloWidth}` |
| `point` | `fill`, `stroke` (the ring), `countColor`, `font`, `radius`, `selectedRadius`, `clusterRadius`, `selected` |
| `line` | `river`, `road`, `ridge`: `{stroke, width, dash?}` |
| `route` | `color` (dispersal routes), `footprint` |
| `scaleBar` | `stroke`, `fill` (the plate), `text` (a label) |
| `vector` | `selected` (the ring of a chosen feature of a vector layer) and its `label` |

- **Presets**: `parchment`, `darkScientific`, `darkTerrain`, `starChart`, `print`, each in `light` and `dark`
  (`THEME_PRESETS`). They are general styles and name no work: no work's palette, lettering, ornament or notice is in the
  library (a test refuses the names of the works the sites carry). A work's look is a site's override.
- `themeFor(preset, scheme = 'dark')` gives a copy; `mergeTheme(base, ...overrides)` lays a partial theme over it
  (objects merge by field, colours, fonts and lists such as `tints` are replaced, undefined is no override, nothing is
  shared with or changed in the inputs); `MapThemeOverride` is the partial type, also what the painters take as a slice.
- `shade(hex, id)`: neighbouring regions told apart. The copy six template sites had (toril, dune and the others), bit for
  bit (a test checks 2,000 random inputs against the sites' function), now also for `#rgb`.
- `regionFill(theme, {color?, neighbours?})` is a `RegionStyle.fill`: water by the theme's water, land by `color(region)`
  or the theme's land, `shade`d by id with `neighbours`.
- `labelStyle(theme, 'place' | 'region' | 'line' | 'graticule' | 'scale')` is a `MapLabelStyle` / `CurvedLabelStyle` as
  `drawMapLabel` and `drawCurvedLabel` take it, and `svgLabelPaint(style)` (`./labels`) writes it as SVG attributes
  (`fill`, `font`, the halo as a `stroke` under the fill with `paint-order`).
- Slices the painters read: `regionColors`, `pointStyleOf`, `canvasStyleOf`.

### CSS and the colour scheme

- `themeFromCss(elementOrReader, base?)` reads the `--oc-map-*` variables an element resolves to over `base` (the default
  theme unless given: `themeFor(preset, currentColorScheme(el))`). The nine variables of the frozen token table make a
  theme by themselves: `--oc-map-bg`, `-ocean`, `-land`, `-stroke`, `-graticule`, `-label`, `-halo`, `-selected`,
  `-hovered`. Added in this line (same prefix, all optional): `-water`, `-sphere`, `-group`, `-graticule-label`,
  `-scale-text`, `-label-region`, `-label-line`, `-point`, `-point-ring`, `-point-text`, `-river`, `-road`, `-ridge`,
  `-route`, `-footprint`, `-scale`, `-scale-fill`, `-stroke-width`, `-group-width`, `-graticule-width`, `-halo-width`,
  `-font-place`, `-font-region`, `-font-line`. `mapCssVariables()` lists them. A variable that is not set keeps the base.
- `themeCssVariables(theme)` and `themeToCss(theme, selector)` write a theme as those variables; `themeFromCss` reads
  them back to the same theme (a test for every preset and scheme).
- `currentColorScheme(el?)`: the `data-oc-theme` of the element or an ancestor, else `prefers-color-scheme`.
- `watchColorScheme(onChange, el?)` calls back when the system's setting or a `data-oc-theme` on the document element
  changes, and returns the function that stops it: `watchColorScheme(() => view.invalidate())`. The sites' per-frame
  `matchMedia(...)` goes.
- **The presets and `src/styles/themes/*.css` (lib-styles-0270) must say the same.** The presets are the source:
  `bun tools/themes-css.ts` prints the nine tokens of every preset, `--check` compares them with
  `src/styles/themes/*.css`, `--write` writes them into those files (first block of a file light, the others dark). A unit test
  does the check when the folder exists. At the time of writing the two lines' values differed (102 token values
  in lib-styles-0270's working tree), so the merge runs `bun tools/themes-css.ts --write` once.

### Painters take a theme slice

Existing fields keep their meaning and win over a theme; a theme gives what they leave out; the default theme gives
the rest. Without a theme everything paints as in 0.26.

| function | takes | reads |
| --- | --- | --- |
| `drawRegions`, `drawPlaneRegions`, `createRegionPainter().draw` (`RegionStyle.theme`) | any part of a theme | `region.land`, `water`, `stroke`, `fillOpacity`, `selected`, `hovered` (a theme's ring widths are its own; without one they are 2.5 and 1.6 times the outline), `label.region` (font, colour, and the halo under the name when the theme gives one) |
| `createRegionPainter().outline` (`RegionOutlineStyle.theme`) | | `region.selected.stroke` |
| `drawMapLabel`, `drawCurvedLabel`, `svgLabelPaint` | `labelStyle(theme, kind)` | as is: the theme's label is already a `MapLabelStyle` |
| `createMapLabels` | the font: `labelStyle(theme, 'place').font` | (it measures; it paints nothing) |
| `drawPointBubbles` (`theme`) | | `point` |
| `drawDispersals`, `drawFootprints` (`theme`) | | `route.color`, `route.footprint` |
| `drawVectors` / `PlanetCanvas` (`CanvasStyle.theme`; `ocean`, `grid`, `graticule` are optional now) | | `ocean`, `graticule.stroke` and `width` (none at 0), `vector.selected`, `vector.label` |
| `drawScaleBar(ctx, scaleBar(...), {x, y, theme})` (new, `./overlays`) | | `scaleBar` (plate, bar, text with a halo); returns its box for `labelKeepOut` |
| `graticuleLabelRequests` | the font from `labelStyle(theme, 'graticule')` | new option `disc` (below) |

`regions.ts` and `regionDraw.ts` wrote the same colours five and three times (`#28506e`, `#6f8f6a`, `#ffd166`,
`rgba(20,25,30,.75)`, `#f4f1e8`); `overlays/index.ts`, `dispersal.ts` and `render/vectors.ts` had their own. They are the
default theme's now (`DEFAULT_MAP_THEME`, which is `darkScientific` in the dark) and `tools/check-definitions.ts` has a
rule that refuses them anywhere else in `src` (one exception, listed with its reason: `DispersalLegend` in `react/content`,
another line's module, whose default colour is the route colour).

## Defects

- **Region names did not follow the dark scheme** (glorantha, teyvat, rune-world, nirn: the label colour was fixed at
  `#2b2118`; toril and continent: the fills did not change either). With a theme, a region's name takes the scheme's colour
  and halo and its fill the scheme's land: `themeFor('parchment', scheme)` and `regionFill`. Browser test: every preset
  in both schemes draws the sea, the land and the names in the theme's colours (`tests/browser/themes.spec.ts`, ten themes).
- **Evo's map flat green** (`sphericalMapCollection`, from the user's second message): `windingOf` took the sign of the
  ring's planar (longitude, latitude) area, and for a few-point sliver at -80° the great-circle edges bulge past the
  sliver, so the orientation on the globe is the opposite and d3 filled the complement. The ring of feature 95 of
  `ma-0065.000` (`geoArea / 4π` was 0.99999999, should be 6e-9) now gives 6e-9. Where twice the planar area is under 400
  square degrees the spherical signed area decides (`sphericalTurn`, the exact sum of Bevis and Cambareri). The same
  planar reading was in `woundForSphere` of `./overlays` (the region painters): it asks `sphericalTurn` too. Everything
  else that winds for d3 (`ringWinding`, `rewindForD3`, `windForSphere`, `fixWinding`, `sphericalMapCollection`) goes through
  `windingOf`; `brush.ts` and `mapDisplayDetail.ts` use `geoArea` already. Rings round a pole keep the polar rules of 0.23.
  Tests: `tests/unit/winding-0270.spec.ts` (the sliver through all five entry points, 4,000 random few-point rings
  never wound to more than a hemisphere, rings the plane reads rightly unchanged).
- **Names along a jagged river** (lovecraft): `addCurvedLineLabels` and `curvedLineLabelCandidates` take `smooth` (pixels):
  each point of a run on the canvas becomes the mean of those within that distance along the run, the ends stay. The letters
  follow the copy; the line, the data and the drawn course do not change. `smoothRun(run, radius)` is exported.
- **Graticule labels on a globe's rim** (hyborian): `limb` is in degrees from the clip angle, which at 15° still leaves a
  label (its width reaches over the rim) on the disc's edge. New `graticuleLabelRequests` option `disc` (a share of the disc's
  radius, read from the projection's clip angle and rotation; 0.88 keeps a globe's rim clear). Off by default; a projection
  without a clip angle is not touched; labels at the canvas edge (`rim`) are not either. Hyborian's `cost` hook goes.

## Stellaris out of the library

`src/worlds/stellaris*` carried 132 colour values and the names, seeds and recipes of Stellaris' planet classes: a work's
data, not a style. Decision (brief): out of the library. Only `stellaris-atlas` imports it
(`@dajiaohuang/orbcraft/worlds/stellaris`: `stellarisClasses`, `StellarisClassId` in `catalogue.ts`, `charts.ts`,
`content.ts`, `model.ts`, `world.ts`; `createStellarisWorld` in `scripts/verify.ts`). The library keeps the mechanism:

- `terrainWorld({id, name, seed, recipe: {radiusM, amplitudeM, oceanBiasM, frequency, palette}, width?, notes?, referenceUrls?})`
  (`./worlds`) gives `{project, surfaceLayers}` (the generator the classes used, now with the site's recipe) and
  `terrainSurfaceLayer(id, grid, recipe)` the palette layer over an edited or restored grid.
- `registerWorldPack(pack)` (`./worlds`) lists a site's pack in `worldPacks` (the studio's list); it returns the function
  that removes it.
- The data is kept as it was: `D:\repo\orbcraft\.local\drafts-0270\stellaris-worlds\` (`catalog.ts`, `index.ts`,
  `localisation.ts`, `localisation-data.ts`, md5 equal to 0.26.0's, and `worlds-index.ts.orig`) for the site round to move into
  `stellaris-atlas`. The library's own demo (`demo/stellaris.ts`, the studio, `scripts/build-stellaris-pack.ts`) is not
  shipped; it keeps working from `demo/stellaris-worlds/` (the same files, imports fixed) and `demo/world-packs.ts`
  (registers them). Deleting that demo is a decision for the user, not this line's.

## Behaviour changes

- **`@dajiaohuang/orbcraft/worlds/stellaris` is gone**, with the Stellaris names of `./worlds` (`createStellarisWorld`,
  `stellarisClasses`, `stellarisCoverage`, `stellarisDisplayName`, `stellarisLocales`, `stellarisNameSource`, `stellarisSource`,
  `stellarisSurfaceLayer`, `stellarisWorldPacks`, `StellarisClass`, `StellarisClassId`, `StellarisGasRecipe`, `StellarisGroup`,
  `StellarisLocale`, `StellarisRecipe`, `StellarisTerrainRecipe`, `StellarisWorld`, `StellarisWorldOptions`; the recipe types
  `StellarisGeometryRecipe` and `StellarisStellarRecipe` stay in `./three` with `createStellarisGeometry` and
  `createStellarObject`, which take a recipe). `worldPacks` no longer lists the classes. Migration for `stellaris-atlas`:
  copy the four files of `.local\drafts-0270\stellaris-worlds\` into the site (`src/stellaris-worlds/`), change their imports
  to `@dajiaohuang/orbcraft/worlds` (`terrainWorld`, `terrainSurfaceLayer`, `WorldPack`) and `…/three` and `…/procedural`
  (types), and import from there:

  ```ts
  // before                                                              // after
  import {stellarisClasses, type StellarisClassId} from '@dajiaohuang/orbcraft/worlds/stellaris'
                                                                         import {stellarisClasses, type StellarisClassId} from './stellaris-worlds'
  ```

  A site that wants the classes in the studio calls `registerWorldPack(pack)` for each of `stellarisWorldPacks`.
- **The thin-ring winding changes what d3 fills** for a ring of under 200 square degrees whose great-circle edges turn it
  inside out: it is the small side now (before it was the whole globe). No other ring changes: the library's tests of
  0.23 to 0.26 pass unchanged.
- **`CanvasStyle`'s `ocean`, `grid` and `graticule` are optional**; `DEFAULT_CANVAS_STYLE` has the same values. Code that
  gave all three is unchanged.
- **Region names under a theme get the theme's halo**; without a theme they have none, as before. The width of the
  selected and hovered rings is the theme's own when a theme gives it (2.2 and 1.4 pixels in the presets), else 2.5 and 1.6
  times the outline as before.
- **New entry `./themes`** (`dist/themes.js`): the `src/overlays/theme.ts` module, which `./overlays` re-exports.
- `tools/check-definitions.ts` has a new rule (default map colours); `bun run check` runs it.

## Measurements

`bun tools/perf/themes-0270.ts` (rounds alternate, medians printed; no limits):

| What | 0.26.0 | 0.27.0 |
| --- | --- | --- |
| Winding of 2547 polygons (378,175 points), median of 11 rounds | 4.96 ms | 7.16 ms |
| `smoothRun`, 5000 points over 12 px | — | 0.42 ms |
| Graticule labels of a globe, 200 calls | 72.8 ms | 68.4 ms (`disc: 0.88`) |
| `themeFor` / `themeFromCss` / `mergeTheme`, 2000 calls each | — | 24.8 / 25.5 / 25.2 ms (about 12 µs a call) |

The winding is slower by about 2 ms over the whole 378k-point set: rings of less than `SLIVER` (400 deg², planar) are
also read on the globe, which costs one `tan` per vertex. Larger rings take the old path. Machine idle, Windows, Bun 1.4.4.

## Site code that goes

| site | goes | replaced by |
| --- | --- | --- |
| the ten template sites (dune, glorantha, teyvat, rune-world, nirn, westeros, toril, megacity, lands-between, continent) | the `matchMedia` ternaries of `MapPage` (canvas, ocean, outlines, graticule, label and halo colours, 20 to 40 lines), `shade()` | `themeFor('parchment', scheme)` + `mergeTheme` for the site's colours, `watchColorScheme`, `shade`, `regionFill(theme, {color: groupFill, neighbours: true})`; the dark-mode label defect is gone |
| hyborian, lovecraft | the `C` palette object | `mergeTheme(themeFor('darkTerrain', 'dark'), …)`; hyborian's rim `cost` → `disc: 0.88`; lovecraft's moving-average copy of the river courses → `smooth` |
| arda, warhammer | the type table, sea gradient and halo constants | `themeFor('darkTerrain', …)` with `line.river`, `road`, `ridge` and the label halos (the three-stop sea gradient is not in the theme: see below) |
| homo, evo, solar, scp, paradox (dark) | `tools/guides.ts` scale bar, halo and graticule label drawing; the dark constants | `darkScientific`, `drawScaleBar`, `labelStyle(theme, 'graticule')`; evo's flat green is fixed in the library |
| orions-arm, traveller, warhammer (stars), stellaris (galaxy) | the star-chart colours | `starChart` |
| open-worlds, snaiad, sagan4 | the print palette | `print` |
| serina, azeroth | their CSS-variable map colours | `themeFromCss(el)`, or the nine `--oc-map-*` tokens |
| stellaris | | takes the class data (`.local\drafts-0270\stellaris-worlds\`) as above |

## Not done

- **The ring-start item** (continent, lovecraft: `buildRegionTopology` ends an arc at every ring's first vertex, so
  `seedPartition` with other ring starts gives other arcs and bytes; the sites keep a ring-start rule). It is in
  `src/content/topology.ts` and `src/content/seeds.ts`, not in this line's modules (`overlays`, `labels`, `guides`,
  `render/vectors`, `worlds`): it belongs to the content line. What the library should do: a canonical ring start for the
  partitions `seedPartition` makes (the vertex with the least `(x, y)`, and the exterior counter-clockwise), or arcs that end
  only at junctions.
- **A three-stop sea gradient** (arda, warhammer) is not a theme field: `ocean` is one colour. A site paints its own gradient
  under the map, or a later round adds `oceanStops`.
- **Terrain kinds by `[fill, stroke, width]`** (warhammer's table) are a site's data: a theme has `line.river`, `road`,
  `ridge` only, as the brief names them.
- **A `react/camera` and `view` hook** for scheme changes: `watchColorScheme` is what they call; wiring it into
  `mountCameraView` / `useCameraView` is in `view` and `react/camera`, other lines' modules. `watchColorScheme(() => invalidate())` is the one line a site needs meanwhile.
- **The fantasy world packs** (`src/worlds/fantasy.ts`: "Azeroth Classic Study", "Warhammer: The Old World Study", with their
  places) carry works' names and invented places the same way the Stellaris classes did; the brief named only
  `stellaris*`. A candidate for the same treatment.
- **From the site notes, not style and not this line**: nirn 10 (graticule labels on a shared edge), ochre 6 (polar azimuthal
  graticule labels), toril 11 (faster graticule label requests): labels-layout and performance work.
