# 怎样读入口体积表

[当前指南 · 构建、站点与测量](guides/tools.md) · [手册](README.md)

先确定应用实际导入的子路径，再核对表中的版本、压缩方式和依赖口径。多个入口可能共享模块。

**验收方法**　在宿主生产包上沿入口依赖图去重统计。历史表不代表当前设备的下载量。

## 相关入口

[`./bundler`](guides/tools.md#bundler) · [`./site`](guides/tools.md#site)

<details>
<summary>历史资料 · Entry sizes</summary>

以下保留原有说明、来源或实验条件。请按记录中的版本解读。

## 0.18.0 and 0.19.0

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.18.0 as
installed from its release tarball (`dajiaohuang-orbcraft-0.18.0.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.19.0) and from 0.19.0 (`bun run build:lib` at the release commit, the five lines merged; the same
`dist` as the 0.19.0 tarball), both with the 0.19.0 tool. kB minified / kB gzip; the difference is 0.19.0 − 0.18.0 in
gzip bytes. Rows within 3 bytes both ways are left out: the other 246 of 321 rows (every entry of 0.18.0 but
`./react/model`, `./content`, `/seeds`, `/frames`, `/antimeridian`, `/union`, `/model`, `./raster/worker`,
`./view/interact`, `./overlays/pick`, `./overlays`, `./labels`, `./bundler` and `./site`; `.` and every core
projection probe, `viewGeometry` and the culling probes, `createMapRaster`, `layoutLabels, gridLabelIndex`, every
`/geodesy`, `/projections/<id>` and `/gpu` probe). The 0.18.0 tool had 290 rows; all are here, none twice. The five
lines added 26 probes (lib-model 7, lib-labels 4, lib-geometry 3, lib-interact 8, lib-sitekit 4; merged as their
union) and there are five new entries (`./react/camera`, `./content/seed-distance`, `./content/placing`,
`./content/evidence-chunks`, `./raster/regions`).

The lines measured on their own branches against 72473b7 (`docs/model-0190.md`, `interact-0190.md`, `labels-0190.md`,
`sitekit-0190.md`, `geometry-0190.md`); the numbers here are the merged `next`. The painters' rows (`drawRegions`
+69, `featurePaths` +79, `warmRegionPaths` +78, `woundForSphere` +33) are lib-geometry's `polar: 'north' | 'south' |
function`.

- **Changed without being used** (gzip; minified in brackets): `mountCameraView` +243 (+541; `tapPick` added with
  `onPick`, `cameraViewGestures`), `rotatingCameras, mapCameras` +404 (+849; fit keeps the bearing), the gesture set
  `attachGestures, dragPan, pinchZoom, wheelZoom` +160 and `wheelZoom` alone +174 (+321; wheel inertia),
  `createCameraController` +18; `outlineContentPack` +383 (+893; `cites`), `modelProfile` +767 (+2,533; source
  pointers, place shapes, relative spans), `NestingDiagram` +320 (+723; checked lengths, `{abs: n}`),
  `auditContentPack` +47; `graticuleLabelRequests` +913 (+2,001; `edges`, `convergence`, `limb`), `layoutLabels,
  regionLabelAnchors, regionLabelCandidates` +122; `seedPartition` +353 (+752; `cells`, seed fields, the nesting of
  #130), `frameConverter` +480 (+1,658; the cylindrical link kinds are data and are not shaken out),
  `splitAtAntimeridian` +13; `routeVercel, lintVercelConfig` +421, `runSmoke` +288, `runSiteChecks` +3,145,
  `measureFirstScreen` +163, `measureSite` +82 (Node only); `serveMapRaster` +38 (`pick`). `createRegionPainter` −65.
- **Larger by what they export** (`export *`): `./labels` 7.7 → 14.3 kB gzip (+6,597: the layout cache, fallbacks,
  visible-part candidates, the graticule projection cache), `./site` +4,594 and `./bundler` +918 (Node), `./content/model`
  +1,872, `./content/frames` +1,265 (`sectionLayout`), `./overlays/pick` +858 (`pickAll`, `mapPicker`, `shapePicker`,
  `domPicker`, `areaPicker`), `./content/union` +733 (`nestRings`), `./overlays` +709, `./view/interact` +620,
  `./content` +417, `./react/model` +402, `./content/seeds` +348.
- **New**: `./react/camera` 5.0 kB gzip, `./content/placing` 5.7, `./content/evidence-chunks` 2.1,
  `./content/seed-distance` 2.1, `./raster/regions` 29.4 (a Worker module: the region painter and the culling; 39.3
  with d3).

| Entry or probe | 0.18.0 | 0.19.0 | gzip Δ | 0.18.0, d3 | 0.19.0, d3 | gzip Δ, d3 |
|---|---|---|---|---|---|---|
| `./react/model` | 19.1 / 8.1 | 20.0 / 8.5 | +402 | 19.1 / 8.1 | 20.0 / 8.5 | +402 |
| `./react/camera` | new | 12.2 / 5.0 | new | new | 12.2 / 5.0 | new |
| `./content` | 156.7 / 58.0 | 157.8 / 58.5 | +417 | 170.5 / 63.5 | 171.5 / 64.0 | +417 |
| `./content/seeds` | 19.2 / 8.1 | 19.9 / 8.4 | +348 | 19.2 / 8.1 | 19.9 / 8.4 | +348 |
| `./content/frames` | 5.6 / 2.3 | 9.3 / 3.5 | +1265 | 5.6 / 2.3 | 9.3 / 3.5 | +1265 |
| `./content/antimeridian` | 4.4 / 2.0 | 4.5 / 2.0 | +11 | 4.4 / 2.0 | 4.5 / 2.0 | +11 |
| `./content/union` | 9.5 / 3.9 | 11.2 / 4.6 | +733 | 9.5 / 3.9 | 11.2 / 4.6 | +733 |
| `./content/seed-distance` | new | 4.5 / 2.1 | new | new | 4.5 / 2.1 | new |
| `./content/model` | 22.8 / 8.4 | 28.1 / 10.3 | +1872 | 22.8 / 8.4 | 28.1 / 10.3 | +1872 |
| `./content/placing` | new | 13.1 / 5.7 | new | new | 13.1 / 5.7 | new |
| `./content/evidence-chunks` | new | 4.5 / 2.1 | new | new | 4.5 / 2.1 | new |
| `./raster/worker` | 5.8 / 2.7 | 5.9 / 2.7 | +38 | 28.4 / 11.4 | 28.5 / 11.4 | +47 |
| `./raster/regions` | new | 72.9 / 29.4 | new | new | 99.1 / 39.3 | new |
| `./view/interact` | 19.9 / 8.0 | 21.3 / 8.6 | +620 | 42.5 / 16.7 | 44.0 / 17.3 | +598 |
| `./overlays/pick` | 2.2 / 1.1 | 4.6 / 1.9 | +858 | 13.6 / 5.5 | 16.0 / 6.3 | +842 |
| `./overlays` | 106.0 / 42.1 | 108.6 / 42.8 | +709 | 125.9 / 49.3 | 128.5 / 50.1 | +750 |
| `./labels` | 16.9 / 7.7 | 33.1 / 14.3 | +6597 | 16.9 / 7.7 | 33.1 / 14.3 | +6597 |
| `./bundler` | 34.1 / 12.4 | 36.6 / 13.3 | +918 | 34.1 / 12.4 | 36.6 / 13.3 | +918 |
| `./site` | 34.7 / 13.8 | 48.0 / 18.4 | +4594 | 34.7 / 13.8 | 48.0 / 18.4 | +4594 |
| `/overlays drawRegions` | 35.3 / 14.5 | 35.6 / 14.6 | +69 | 51.2 / 20.4 | 51.4 / 20.4 | +72 |
| `/overlays createRegionPainter` | 62.3 / 25.4 | 62.3 / 25.3 | −65 | 78.2 / 31.2 | 78.3 / 31.1 | −33 |
| `/overlays warmRegionPaths` | 33.3 / 13.6 | 33.5 / 13.7 | +78 | 49.2 / 19.4 | 49.4 / 19.5 | +75 |
| `/overlays featurePaths` | 2.7 / 1.3 | 2.9 / 1.4 | +79 | 17.7 / 7.0 | 17.9 / 7.0 | +70 |
| `/raster/worker serveMapRaster` | 5.8 / 2.7 | 5.9 / 2.7 | +38 | 28.4 / 11.4 | 28.5 / 11.4 | +47 |
| `/raster/regions serveRegionRaster` | new | 72.9 / 29.4 | new | new | 99.1 / 39.3 | new |
| `/view/interact createCameraController` | 4.4 / 2.0 | 4.5 / 2.1 | +18 | 4.4 / 2.0 | 4.5 / 2.1 | +18 |
| `/view/interact mountCameraView` | 9.9 / 4.1 | 10.4 / 4.4 | +243 | 9.9 / 4.1 | 10.4 / 4.4 | +243 |
| `/view/interact rotatingCameras, mapCameras` | 6.3 / 2.8 | 7.1 / 3.2 | +404 | 27.7 / 11.1 | 28.6 / 11.4 | +383 |
| `/view/interact attachGestures, dragPan, pinchZoom, wheelZoom` | 3.5 / 1.5 | 3.8 / 1.6 | +160 | 3.5 / 1.5 | 3.8 / 1.6 | +160 |
| `/content/seeds seedPartition` | 19.2 / 8.1 | 19.9 / 8.4 | +353 | 19.2 / 8.1 | 19.9 / 8.4 | +353 |
| `/content/antimeridian splitAtAntimeridian` | 4.1 / 1.9 | 4.1 / 1.9 | +13 | 4.1 / 1.9 | 4.1 / 1.9 | +13 |
| `/content/model modelProfile` | 14.3 / 5.2 | 16.8 / 5.9 | +767 | 14.3 / 5.2 | 16.8 / 5.9 | +767 |
| `/content/placing placeDescribed, placedRef` | new | 12.6 / 5.5 | new | new | 12.6 / 5.5 | new |
| `/content/evidence-chunks createEvidenceLoader, evidenceChunkOf` | new | 1.5 / 0.8 | new | new | 1.5 / 0.8 | new |
| `/content/evidence-chunks splitEvidence` | new | 3.1 / 1.5 | new | new | 3.1 / 1.5 | new |
| `/content/frames sectionLayout` | new | 2.1 / 1.0 | new | new | 2.1 / 1.0 | new |
| `/content/model placeGroups` | new | 0.7 / 0.4 | new | new | 0.7 / 0.4 | new |
| `/content/model placementDescription` | new | 1.0 / 0.7 | new | new | 1.0 / 0.7 | new |
| `/content/model sourcePointers, formatSourcePointer` | new | 2.5 / 1.2 | new | new | 2.5 / 1.2 | new |
| `/labels layoutLabels, regionLabelAnchors, regionLabelCandidates` | 9.7 / 4.4 | 10.0 / 4.6 | +122 | 9.7 / 4.4 | 10.0 / 4.6 | +122 |
| `/site routeVercel, lintVercelConfig` | 6.5 / 2.8 | 7.6 / 3.2 | +421 | 6.5 / 2.8 | 7.6 / 3.2 | +421 |
| `/site runSmoke` | 10.1 / 4.4 | 11.0 / 4.6 | +288 | 10.1 / 4.4 | 11.0 / 4.6 | +288 |
| `/overlays woundForSphere` | 1.3 / 0.7 | 1.4 / 0.7 | +33 | 1.3 / 0.7 | 1.3 / 0.7 | +35 |
| `/labels graticuleLabelRequests` | 3.5 / 1.9 | 5.5 / 2.8 | +913 | 3.5 / 1.9 | 5.5 / 2.8 | +913 |
| `/labels createLabelLayoutCache` | new | 11.0 / 4.8 | new | new | 11.0 / 4.8 | new |
| `/labels withFallbacks, shrinkOrShift, labelVariant` | new | 1.7 / 0.9 | new | new | 1.7 / 0.9 | new |
| `/labels visibleRegionLabelCandidates` | new | 3.5 / 1.8 | new | new | 3.5 / 1.8 | new |
| `/labels graticuleLabelRequests, graticuleProjectionCache` | new | 6.0 / 3.0 | new | new | 6.0 / 3.0 | new |
| `/overlays createRegionPainter, drawPlaneRegions` | 69.8 / 28.1 | 69.8 / 28.0 | −87 | 85.7 / 33.9 | 85.8 / 33.8 | −92 |
| `/overlays drawRegions, drawPlaneRegions` | 35.4 / 14.5 | 35.6 / 14.6 | +67 | 51.2 / 20.4 | 51.5 / 20.4 | +63 |
| `/content auditContentPack` | 11.9 / 4.1 | 12.1 / 4.1 | +47 | 11.9 / 4.1 | 12.1 / 4.1 | +47 |
| `/content outlineContentPack` | 2.6 / 1.0 | 3.5 / 1.4 | +383 | 2.6 / 1.0 | 3.5 / 1.4 | +383 |
| `/content/frames frameConverter` | 3.8 / 1.5 | 5.5 / 1.9 | +480 | 3.8 / 1.5 | 5.5 / 1.9 | +480 |
| `/content/antimeridian splitLayerAtAntimeridian` | 4.2 / 1.9 | 4.3 / 2.0 | +12 | 4.2 / 1.9 | 4.3 / 2.0 | +12 |
| `/content/union unionRegions` | 9.4 / 3.8 | 9.4 / 3.8 | +25 | 9.4 / 3.8 | 9.4 / 3.8 | +25 |
| `/content/union nestRings` | new | 1.7 / 0.9 | new | new | 1.7 / 0.9 | new |
| `/content/seed-distance distanceCells` | new | 4.5 / 2.1 | new | new | 4.5 / 2.1 | new |
| `/react/model NestingDiagram` | 4.4 / 2.3 | 5.1 / 2.6 | +320 | 4.4 / 2.3 | 5.1 / 2.6 | +320 |
| `/site runSiteChecks` | 19.5 / 8.0 | 28.6 / 11.1 | +3145 | 19.5 / 8.0 | 28.6 / 11.1 | +3145 |
| `/site measureFirstScreen` | 4.0 / 1.9 | 4.5 / 2.1 | +163 | 4.0 / 1.9 | 4.5 / 2.1 | +163 |
| `/site measureSite` | 7.4 / 3.2 | 7.6 / 3.3 | +82 | 7.4 / 3.2 | 7.6 / 3.3 | +82 |
| `/overlays/pick mapPicker, pickAll` | new | 0.3 / 0.2 | new | new | 0.3 / 0.2 | new |
| `/overlays/pick shapePicker` | new | 2.5 / 1.1 | new | new | 13.9 / 5.5 | new |
| `/overlays/pick areaPicker, screenShape` | new | 1.1 / 0.6 | new | new | 12.4 / 5.0 | new |
| `/overlays/pick domPicker` | new | 0.6 / 0.4 | new | new | 0.5 / 0.4 | new |
| `/view/interact wheelZoom` | 0.3 / 0.3 | 0.7 / 0.4 | +174 | 0.3 / 0.3 | 0.7 / 0.4 | +174 |
| `/react/camera useCameraView` | new | 11.7 / 4.8 | new | new | 11.7 / 4.8 | new |
| `/react/camera CameraView` | new | 12.2 / 5.0 | new | new | 12.2 / 5.0 | new |
| `/site mapInteraction` | new | 3.3 / 1.5 | new | new | 3.3 / 1.5 | new |
| `/site checkNamesOnly` | new | 5.0 / 2.1 | new | new | 5.0 / 2.1 | new |
| `/site precompressState` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `/bundler routePreload` | new | 2.4 / 1.2 | new | new | 2.4 / 1.2 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 35.5 / 14.6 | 35.7 / 14.7 | +78 | 51.3 / 20.4 | 51.5 / 20.5 | +65 |
| `/overlays drawRegions, frames: equirectangular` | 35.5 / 14.6 | 35.7 / 14.7 | +66 | 51.3 / 20.4 | 51.5 / 20.5 | +62 |
| `/overlays drawRegions, frames: all thirteen` | 38.9 / 15.8 | 39.1 / 15.9 | +74 | 54.4 / 21.5 | 54.6 / 21.6 | +78 |

## 0.17.0 and 0.18.0

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.17.0 as
installed from its release tarball (`dajiaohuang-orbcraft-0.17.0.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.18.0) and from 0.18.0 (`bun run build:lib` at the release commit, the five lines merged; the same
`dist` as the 0.18.0 tarball). kB minified / kB gzip; the difference is 0.18.0 − 0.17.0 in gzip bytes. Rows within 3
bytes both ways are left out: the other 167 of 290 rows (every entry of 0.17.0 but `.`, `./react/editor`,
`./content`, `/seeds`, `/sphere-surface`, `./raster`, `./raster/worker`, `./view/interact`, `./overlays`,
`./editor`, `./projections`, `./guides`, `./labels`, `./gpu` and `./site`; `/view mountMapView`, `planeCameras`,
`fitCamera`, `. mollweideName`, `. createProjection`, `. matchZoom`, `. fitZoom`, every `/geodesy`, `/geodesy/triaxial`
and `/content/repair` probe, and the existing `/projections/<id> register` and `/gpu/<id>` probes). The 0.17.0 tool
had 215 rows; all are here, none twice. The lines added 40 probes; this release's tool adds 24 more, one
`/projections/<id> register` for each new map that had none (the five lib-proj-0180 measured are kept), since those
entries are under `./projections/*` and have no row of their own.

The lines measured on their own branches against fd2e73c (`docs/bodies-0180.md`, `ui-0180.md`, `edit-0180.md`,
`render-0180.md`, `proj-0180.md`). Merged, every row is what one line measured or the sum of two: `/overlays
drawRegions` +615 is lib-render +457 and lib-proj +163 (the lobed branch of `sphereView`, also `viewGeometry` +161);
`createRegionPainter` +801 lib-render +626 and lib-proj; `./overlays` +852 lib-render +696 and lib-proj;
`./editor` +5,914 lib-edit +5,740 and lib-proj's id list (`decodeProject, encodeProject` +164); `.` +1,566,
`./projections` +11,476, `projectionNames` +798, `projectionLabels` +736 and `./gpu` +783 lib-proj's; `seedPartition`
+699, `sphereSurface` +622 and `./guides` +220 lib-bodies'; `./view/interact` +1,247, `VectorEditor` +2,129 and
`./react/editor` +2,122 lib-edit's; `./labels` +1,427, `woundForSphere` +372, `featurePaths` +397 and `serveMapRaster`
+59 lib-render's; `./site` +2,583, `./content` +51 (`where`) lib-ui's.

- **Changed without being used**: `woundForSphere` +372, `featurePaths` +397, `drawRegions` +615 and
  `createRegionPainter` +801 (the polar reading, on by default; the painter's `labelLayout`; the lobed branch of the
  culling); `viewGeometry` +161 and every culling probe about +160 (the lobed branch); `seedPartition` +699 (wide
  cells, plane users too); `sphereSurface` +622 (portable trigonometry); `layoutLabels` +282 (`parts`, `gap`) and
  `graticuleLabelRequests` +287 (`seamLabels`, `minSpacingPx`); `VectorEditor` +2,129 (the snap index, the new
  members); `createCameraController` +363 and `mountCameraView` +360 (zoom inertia, the bearing in
  `interpolateCamera`); `execute` +112 (`replace-features`); `decodeProject, encodeProject` +164 and `.
  projectionNames` +798 (29 names); `routeVercel` +271 (`cleanUrls`, `trailingSlash`) and `runSiteChecks` +1,952 (the
  first-screen checker); `serveMapRaster` +59 (`{hits, labels}`). `mountMapView`, `planeCameras`, `fitCamera`, a
  single projection name, `createProjection` and `matchZoom` are unchanged to 3 bytes, and so is every `/geodesy`
  probe (none carries the body table).
- **Larger by what they export** (`export *`): `./projections` 10.7 → 22.2 kB gzip (+11,476: 29 definitions, lobes,
  star maps, 23 frames) and `registerExtendedProjections` +9,887; `./editor` +5,914; `./site` +2,583; `.` +1,566 (29
  names and labels); `./labels` +1,427; `./view/interact` +1,247; `./overlays` +852; `./gpu` +783 (seven more
  loaders); `./guides` +220 (`subsolarPoint`, `starDirection`, `solarDeclination`).
- **New entries**: `./react/model`, `./content/search-facets`, `./editor/check`, `./geodesy/bodies` and seven
  `./gpu/<id>`; 29 more `./projections/<id>` (the probes below). None is re-exported by `.`, `./content`,
  `./editor`, `./geodesy`, `./guides` or `./react/content`. A lobed map's `register` is 6.6–6.9 kB gzip (the lobes
  chunk, shared by the six), a star map's 4.8–4.9 kB, any other new map's 0.3–0.8 kB.

| Entry or import | 0.17.0 | 0.18.0 | Δ gzip, bytes | `--d3`: 0.17.0 | `--d3`: 0.18.0 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 29.3 / 10.2 | 36.0 / 11.8 | +1566 | 51.7 / 19.0 | 58.4 / 20.6 | +1600 |
| `./react/model` | new | 19.1 / 8.1 | new | new | 19.1 / 8.1 | new |
| `./react/editor` | 20.6 / 7.4 | 26.5 / 9.5 | +2122 | 34.3 / 12.4 | 40.2 / 14.5 | +2095 |
| `./content` | 156.6 / 58.0 | 156.7 / 58.0 | +51 | 170.3 / 63.5 | 170.5 / 63.5 | +56 |
| `./content/seeds` | 17.4 / 7.4 | 19.2 / 8.1 | +703 | 17.4 / 7.4 | 19.2 / 8.1 | +703 |
| `./content/search-facets` | new | 4.4 / 1.8 | new | new | 4.4 / 1.8 | new |
| `./content/sphere-surface` | 2.2 / 1.1 | 3.6 / 1.7 | +620 | 2.2 / 1.1 | 3.6 / 1.7 | +620 |
| `./raster` | 3.4 / 1.6 | 3.4 / 1.6 | +8 | 3.4 / 1.6 | 3.4 / 1.6 | +8 |
| `./raster/worker` | 5.7 / 2.6 | 5.8 / 2.7 | +60 | 28.3 / 11.3 | 28.4 / 11.4 | +53 |
| `./view/interact` | 16.5 / 6.8 | 19.9 / 8.0 | +1247 | 39.1 / 15.4 | 42.5 / 16.7 | +1267 |
| `./overlays` | 104.0 / 41.3 | 106.0 / 42.1 | +852 | 124.0 / 48.5 | 125.9 / 49.3 | +814 |
| `./editor` | 29.9 / 10.9 | 46.6 / 16.8 | +5914 | 43.6 / 15.9 | 60.2 / 21.8 | +5910 |
| `./editor/check` | new | 27.1 / 11.0 | new | new | 27.1 / 11.0 | new |
| `./projections` | 39.3 / 10.7 | 72.8 / 22.2 | +11476 | 72.1 / 23.8 | 118.2 / 40.9 | +17126 |
| `./geodesy/bodies` | new | 2.9 / 1.5 | new | new | 2.9 / 1.5 | new |
| `./guides` | 12.6 / 5.4 | 13.3 / 5.6 | +220 | 24.4 / 10.0 | 25.2 / 10.2 | +218 |
| `./labels` | 13.8 / 6.3 | 16.9 / 7.7 | +1427 | 13.8 / 6.3 | 16.9 / 7.7 | +1427 |
| `./gpu` | 6.1 / 2.3 | 10.0 / 3.0 | +783 | 6.1 / 2.3 | 10.0 / 3.0 | +783 |
| `./gpu/sinusoidal` | new | 0.3 / 0.3 | new | new | 0.3 / 0.3 | new |
| `./gpu/wagner-6` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `./gpu/kavrayskiy-7` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `./gpu/eckert-4` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `./gpu/eckert-6` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `./gpu/natural-earth-2` | new | 0.6 / 0.4 | new | new | 0.6 / 0.4 | new |
| `./gpu/hammer` | new | 0.5 / 0.3 | new | new | 0.5 / 0.3 | new |
| `./site` | 27.6 / 11.2 | 34.7 / 13.8 | +2583 | 27.6 / 11.2 | 34.7 / 13.8 | +2583 |
| `/overlays drawRegions` | 34.0 / 13.9 | 35.3 / 14.5 | +615 | 49.8 / 19.7 | 51.2 / 20.4 | +618 |
| `/overlays viewGeometry` | 37.0 / 14.8 | 37.3 / 15.0 | +161 | 48.1 / 19.1 | 48.5 / 19.3 | +162 |
| `/overlays drawPlaneRegions` | 9.0 / 4.0 | 9.0 / 4.0 | +5 | 24.1 / 9.7 | 24.1 / 9.7 | +5 |
| `/overlays createRegionPainter` | 60.6 / 24.6 | 62.3 / 25.4 | +801 | 76.5 / 30.4 | 78.2 / 31.2 | +799 |
| `/editor createEditState, execute, undo, redo` | 7.8 / 2.8 | 8.0 / 2.9 | +112 | 19.8 / 7.4 | 20.1 / 7.5 | +119 |
| `/editor decodeProject, encodeProject` | 4.7 / 2.0 | 5.0 / 2.2 | +164 | 4.7 / 2.0 | 5.0 / 2.2 | +164 |
| `/editor VectorEditor` | 20.3 / 7.2 | 26.2 / 9.3 | +2129 | 34.0 / 12.2 | 39.8 / 14.3 | +2093 |
| `/editor VectorEditor, sharedTopology` | new | 28.5 / 10.1 | new | new | 42.2 / 15.0 | new |
| `/editor splitTool, joinTool` | new | 11.4 / 4.5 | new | new | 25.2 / 9.6 | new |
| `/editor editorGesture` | new | 1.6 / 0.8 | new | new | 1.6 / 0.8 | new |
| `/editor createSnapIndex, snapPointer` | new | 7.4 / 3.2 | new | new | 20.5 / 8.0 | new |
| `/editor/check topologyCheck` | new | 15.0 / 6.2 | new | new | 15.0 / 6.2 | new |
| `. projectionNames` | 6.4 / 1.7 | 10.0 / 2.5 | +798 | 6.4 / 1.7 | 10.0 / 2.5 | +798 |
| `/projections registerExtendedProjections` | 21.4 / 6.7 | 49.2 / 16.6 | +9887 | 54.0 / 19.7 | 94.4 / 35.3 | +15604 |
| `/overlays viewGeometry, setViewIdle, sliceIdle` | 37.2 / 14.9 | 37.6 / 15.1 | +163 | 48.4 / 19.2 | 48.7 / 19.4 | +157 |
| `/overlays viewGeometry, cullingState` | 38.2 / 15.3 | 38.5 / 15.4 | +163 | 49.3 / 19.6 | 49.7 / 19.8 | +162 |
| `. createProjection, normalizeCamera, registeredProjections, matchZoom` | 3.8 / 1.8 | 3.8 / 1.8 | 0 | 25.3 / 10.1 | 25.3 / 10.1 | −4 |
| `/gpu loadGlslInverse, hasGlslInverse` | 4.9 / 1.7 | 8.8 / 2.5 | +783 | 4.9 / 1.7 | 8.8 / 2.5 | +783 |
| `/gpu/hammer inverse` | new | 0.5 / 0.3 | new | new | 0.5 / 0.3 | new |
| `/gpu/natural-earth-2 inverse` | new | 0.6 / 0.4 | new | new | 0.6 / 0.4 | new |
| `/projections/interrupted-homolosine register` | new | 15.5 / 6.9 | new | new | 35.8 / 14.6 | new |
| `/projections/interrupted-boggs register` | new | 14.8 / 6.6 | new | new | 36.0 / 14.7 | new |
| `/projections/peirce-quincuncial register` | new | 11.0 / 4.9 | new | new | 34.0 / 13.8 | new |
| `/projections/berghaus register` | new | 10.8 / 4.8 | new | new | 32.1 / 13.0 | new |
| `/projections/van-der-grinten-2 register` | new | 0.5 / 0.4 | new | new | 21.8 / 8.8 | new |
| `/projections defineInterruptedProjection` | new | 13.9 / 6.2 | new | new | 34.4 / 14.0 | new |
| `/projections/august register` | new | 0.5 / 0.4 | new | new | 22.0 / 8.9 | new |
| `/projections/baker register` | new | 0.7 / 0.5 | new | new | 21.8 / 8.8 | new |
| `/projections/bottomley register` | new | 0.5 / 0.4 | new | new | 21.5 / 8.6 | new |
| `/projections/bromley register` | new | 0.8 / 0.5 | new | new | 21.7 / 8.8 | new |
| `/projections/collignon register` | new | 0.5 / 0.4 | new | new | 21.4 / 8.6 | new |
| `/projections/eisenlohr register` | new | 0.5 / 0.4 | new | new | 22.9 / 9.4 | new |
| `/projections/fahey register` | new | 0.7 / 0.5 | new | new | 21.5 / 8.6 | new |
| `/projections/foucaut-sinusoidal register` | new | 0.5 / 0.4 | new | new | 21.8 / 8.8 | new |
| `/projections/ginzburg-4 register` | new | 0.5 / 0.4 | new | new | 22.1 / 9.0 | new |
| `/projections/ginzburg-5 register` | new | 0.5 / 0.3 | new | new | 22.1 / 9.0 | new |
| `/projections/ginzburg-8 register` | new | 0.5 / 0.4 | new | new | 21.6 / 8.7 | new |
| `/projections/gringorten-quincuncial register` | new | 10.7 / 4.8 | new | new | 33.2 / 13.6 | new |
| `/projections/guyou register` | new | 0.5 / 0.3 | new | new | 23.6 / 9.6 | new |
| `/projections/hill register` | new | 0.5 / 0.4 | new | new | 21.9 / 8.9 | new |
| `/projections/homolosine register` | new | 1.5 / 0.8 | new | new | 21.9 / 8.8 | new |
| `/projections/hufnagel register` | new | 0.5 / 0.4 | new | new | 22.4 / 9.0 | new |
| `/projections/hyperelliptical register` | new | 0.6 / 0.4 | new | new | 22.8 / 9.2 | new |
| `/projections/interrupted-mollweide register` | new | 15.1 / 6.7 | new | new | 35.5 / 14.5 | new |
| `/projections/interrupted-sinusoidal register` | new | 14.8 / 6.6 | new | new | 35.2 / 14.3 | new |
| `/projections/lagrange register` | new | 0.4 / 0.3 | new | new | 21.7 / 8.8 | new |
| `/projections/larrivee register` | new | 0.5 / 0.3 | new | new | 21.8 / 8.8 | new |
| `/projections/laskowski register` | new | 0.5 / 0.4 | new | new | 22.0 / 8.9 | new |
| `/projections/rectangular-polyconic register` | new | 0.5 / 0.4 | new | new | 21.9 / 8.8 | new |
| `/projections/van-der-grinten-3 register` | new | 0.5 / 0.4 | new | new | 21.7 / 8.7 | new |
| `/overlays warmRegionPaths` | 32.0 / 13.0 | 33.3 / 13.6 | +604 | 47.8 / 18.8 | 49.2 / 19.4 | +617 |
| `/overlays cullingState` | 10.2 / 4.2 | 10.6 / 4.4 | +144 | 21.3 / 8.6 | 21.7 / 8.7 | +142 |
| `/overlays pointInView` | 13.9 / 5.7 | 14.2 / 5.9 | +157 | 25.0 / 10.1 | 25.3 / 10.2 | +163 |
| `/overlays viewGeometry, pointInView` | 37.3 / 14.9 | 37.6 / 15.1 | +165 | 48.4 / 19.3 | 48.8 / 19.4 | +163 |
| `. projectionLabels` | 3.5 / 1.5 | 5.5 / 2.3 | +736 | 3.5 / 1.5 | 5.5 / 2.3 | +736 |
| `/overlays featurePaths` | 1.8 / 0.9 | 2.7 / 1.3 | +397 | 16.8 / 6.6 | 17.7 / 7.0 | +391 |
| `/raster createMapRaster` | 2.0 / 1.0 | 2.0 / 1.0 | +6 | 2.0 / 1.0 | 2.0 / 1.0 | +6 |
| `/raster/worker serveMapRaster` | 5.7 / 2.6 | 5.8 / 2.7 | +59 | 28.3 / 11.3 | 28.4 / 11.4 | +52 |
| `/view/interact createCameraController` | 3.4 / 1.7 | 4.4 / 2.0 | +363 | 3.4 / 1.7 | 4.4 / 2.0 | +363 |
| `/view/interact mountCameraView` | 8.9 / 3.8 | 9.9 / 4.1 | +360 | 8.9 / 3.8 | 9.9 / 4.1 | +360 |
| `/view/interact rotatingCameras, mapCameras` | new | 6.3 / 2.8 | new | new | 27.7 / 11.1 | new |
| `/view/interact rotateGesture` | new | 1.4 / 0.7 | new | new | 1.4 / 0.7 | new |
| `/view/interact attachGestures, dragPan, pinchZoom, wheelZoom` | 3.5 / 1.5 | 3.5 / 1.5 | +7 | 3.5 / 1.5 | 3.5 / 1.5 | +7 |
| `/content/seeds seedPartition` | 17.4 / 7.4 | 19.2 / 8.1 | +699 | 17.4 / 7.4 | 19.2 / 8.1 | +699 |
| `/labels layoutLabels, gridLabelIndex` | 2.5 / 1.3 | 3.0 / 1.6 | +280 | 2.5 / 1.3 | 3.0 / 1.6 | +280 |
| `/labels layoutLabels, regionLabelAnchors, regionLabelCandidates` | 9.1 / 4.2 | 9.7 / 4.4 | +269 | 9.1 / 4.2 | 9.7 / 4.4 | +269 |
| `/site routeVercel, lintVercelConfig` | 5.7 / 2.6 | 6.5 / 2.8 | +265 | 5.7 / 2.6 | 6.5 / 2.8 | +265 |
| `/site runSmoke` | 9.3 / 4.1 | 10.1 / 4.4 | +257 | 9.3 / 4.1 | 10.1 / 4.4 | +257 |
| `/overlays woundForSphere` | 0.5 / 0.3 | 1.3 / 0.7 | +372 | 0.5 / 0.3 | 1.3 / 0.7 | +371 |
| `/labels layoutLabels` | 2.4 / 1.3 | 3.0 / 1.6 | +282 | 2.4 / 1.3 | 3.0 / 1.6 | +282 |
| `/labels graticuleLabelRequests` | 2.9 / 1.6 | 3.5 / 1.9 | +287 | 2.9 / 1.6 | 3.5 / 1.9 | +287 |
| `/labels curvedLabelCandidates, glyphAdvances, drawGlyphs` | new | 2.0 / 1.1 | new | new | 2.0 / 1.1 | new |
| `/overlays createRegionPainter, drawPlaneRegions` | 68.0 / 27.3 | 69.8 / 28.1 | +741 | 84.0 / 33.1 | 85.7 / 33.9 | +795 |
| `/overlays drawRegions, drawPlaneRegions` | 34.1 / 13.9 | 35.4 / 14.5 | +612 | 49.9 / 19.8 | 51.2 / 20.4 | +611 |
| `/guides subsolarPoint, starDirection` | new | 0.7 / 0.4 | new | new | 0.6 / 0.4 | new |
| `/geodesy/bodies bodyShape` | new | 2.7 / 1.5 | new | new | 2.7 / 1.5 | new |
| `/content/sphere-surface sphereSurface` | 2.2 / 1.1 | 3.6 / 1.7 | +622 | 2.2 / 1.1 | 3.6 / 1.7 | +622 |
| `/content buildSearchIndex, searchContent, searchDocumentsOf` | 7.4 / 3.3 | 7.4 / 3.3 | +19 | 7.4 / 3.3 | 7.4 / 3.3 | +19 |
| `/content createScanSearch` | 4.3 / 2.2 | 4.4 / 2.2 | +28 | 4.3 / 2.2 | 4.4 / 2.2 | +28 |
| `/content/search-facets searchFacetsOf, facetFilter` | new | 3.5 / 1.4 | new | new | 3.5 / 1.4 | new |
| `/content/search-facets facetFilter` | new | 0.6 / 0.4 | new | new | 0.6 / 0.4 | new |
| `/react/model PlacementBadge` | new | 1.7 / 0.9 | new | new | 1.7 / 0.9 | new |
| `/react/model VerificationMark` | new | 0.9 / 0.5 | new | new | 0.9 / 0.5 | new |
| `/react/model LocatorCite` | new | 3.2 / 1.6 | new | new | 3.2 / 1.6 | new |
| `/react/model NameCard` | new | 4.8 / 2.1 | new | new | 4.8 / 2.1 | new |
| `/react/model TimeText, EraList` | new | 6.5 / 2.9 | new | new | 6.5 / 2.9 | new |
| `/react/model NestingDiagram` | new | 4.4 / 2.3 | new | new | 4.4 / 2.3 | new |
| `/site routeVercel` | 2.6 / 1.3 | 3.5 / 1.5 | +271 | 2.6 / 1.3 | 3.5 / 1.5 | +271 |
| `/site runSiteChecks` | 14.4 / 6.0 | 19.5 / 8.0 | +1952 | 14.4 / 6.0 | 19.5 / 8.0 | +1952 |
| `/site measureFirstScreen` | new | 4.0 / 1.9 | new | new | 4.0 / 1.9 | new |
| `/site measureSite` | new | 7.4 / 3.2 | new | new | 7.4 / 3.2 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 34.2 / 14.0 | 35.5 / 14.6 | +598 | 50.0 / 19.8 | 51.3 / 20.4 | +618 |
| `/overlays drawRegions, frames: equirectangular` | 34.1 / 14.0 | 35.5 / 14.6 | +609 | 50.0 / 19.8 | 51.3 / 20.4 | +617 |
| `/overlays drawRegions, frames: all thirteen` | 37.6 / 15.2 | 38.9 / 15.8 | +599 | 53.0 / 20.9 | 54.4 / 21.5 | +599 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 37.1 / 14.9 | 37.5 / 15.1 | +166 | 48.3 / 19.2 | 48.6 / 19.4 | +170 |
| `/overlays viewGeometry, frames: equirectangular` | 37.1 / 14.9 | 37.4 / 15.1 | +173 | 48.2 / 19.2 | 48.6 / 19.4 | +168 |
| `/overlays viewGeometry, frames: all thirteen` | 40.5 / 16.1 | 40.9 / 16.2 | +154 | 51.3 / 20.3 | 51.7 / 20.5 | +159 |

## 0.16.0 and 0.17.0

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.16.0 as
installed from its release tarball (`dajiaohuang-orbcraft-0.16.0.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.17.0) and from 0.17.0 (`bun run build:lib` at the release commit, the five lines merged; the same
`dist` as the 0.17.0 tarball). kB minified / kB gzip; the difference is 0.17.0 − 0.16.0 in gzip bytes. Rows within 3
bytes both ways are left out: the other 160 of 215 rows (every entry of 0.16.0 but `.`, `./content`, `/seeds`,
`/frames`, `/antimeridian`, `/repair`, `./react/content`, `./raster`, `./raster/worker`, `./view`, `./overlays`,
`./geodesy` and `./bundler`; `/view mountMapView`, `/overlays drawRegions` and `featurePaths`, the frame probes,
`/content/repair repairRegionLayer`, `/geodesy sphereArea, sphereCentroid` and every projection, `/gpu`, `/guides` and
`/geodesy/triaxial` probe). The probes from `/view/interact createCameraController` to `/overlays borderClasses,
borderKinds` came with lib-interact-0170; those from `. ringWinding` to `/bundler precompressAssets,
PRECOMPRESS_DATA_EXTENSIONS` are new in this release's tool, for the other four lines, which measured with probes of
their own (`tests/unit/shaking-0170-*.spec.mjs`) and committed none. After the merge the tool has no probe twice and
none of the lines lost one (215 rows, every one of 0.16.0's 198 among them).

The lines measured on their own branches against ad5df2f (`docs/labels-0170.md`, `sitekit-0170.md`,
`interact-0170.md`, `model-0170.md`, `geometry-0170.md`). Merged, every row is what one line measured or the sum of two:
`./content` +1,223 is lib-model +981 and lib-geometry +244; `./overlays` +1,356, `createRegionPainter` +208,
`planeCameras` +158 and `serveMapRaster` +91 are lib-interact's; `./bundler` +152 lib-sitekit's; `.` +354,
`ringWinding` +186, `./geodesy` +600, `./content/repair` +4,809, `/seeds` +326, `encodeRegionLayers` +73 and
`refineRegionLayer` +66 lib-geometry's; `parseContentPack` +96, `auditContentPack` +324, `outlineContentPack` +165,
`TimeAxis` +77 and `./content/frames` +786 lib-model's. lib-labels changed no row.

- **Changed without being used**: `ringWinding` +186 and `rewindForD3` +315 (rings round a pole and bands, #111; no
  line measured `rewindForD3`, which uses `ringWinding`); `seedPartition` +328 (composite masks, block kinds);
  `encodeRegionLayers` +73 (the `verify` hook); `refineRegionLayer` +66 (the `surface` hook); `splitAtAntimeridian`
  +31 and `splitLayerAtAntimeridian` +32 (`caps`); `createRegionPainter` +208 (the groups of `borders`);
  `planeCameras` +158 (`fit`); `serveMapRaster` +91 (picking lines in the Worker); `parseContentPack` +96,
  `auditContentPack` +324, `outlineContentPack` +165 and `TimeAxis` +77 (the model fields); `precompressAssets` +145
  and `vercelBrotliRoutes` +20 (the shared list of extensions). `mountMapView` is unchanged to the byte, and so are
  `repairRegionLayer` (10.5 kB gzip), `sphereArea` and `sphereCentroid`.
- **Larger by what they export** (`export *`): `./content/repair` +4,809 (`roundingGuard`; a named import of
  `repairRegionLayer` takes none of it), `./overlays` +1,356 (`borderClasses` and the pickers of `./overlays/pick`),
  `./content` +1,223 (`eraAt`, `MODEL_PROFILE`, the registry's new maps), `./content/frames` +786 (`nestingTree`,
  `frameTree`, `nestedLayout`), `./geodesy` +600 (`windForSphere`), `.` +354 and `./bundler` +152
  (`PRECOMPRESS_DATA_EXTENSIONS`, `PRECOMPRESS_EXTENSIONS`, `extensionPattern`).
- **New entries**: `./labels`, `./view/interact`, `./overlays/pick`, `./content/model`, `./content/levels`,
  `./content/sphere-surface` in the browser and `./site` in Node (measured for Node, as `./server` and `./bundler`).
  None is re-exported by `.`, `./content`, `./view` or `./geodesy`; `./overlays` re-exports `./overlays/pick`.
  `./site` loads `scripts/phone-perf.mjs` (`./perf`) at run time only for a smoke test that launches a browser; the bin
  `orbcraft-site` (`scripts/site.mjs`) is outside `dist` and not measured, as `./perf` is not.

| Entry or import | 0.16.0 | 0.17.0 | Δ gzip, bytes | `--d3`: 0.16.0 | `--d3`: 0.17.0 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 28.6 / 9.9 | 29.3 / 10.2 | +354 | 51.0 / 18.6 | 51.7 / 19.0 | +353 |
| `./react/content` | 27.6 / 10.8 | 28.0 / 10.9 | +157 | 27.6 / 10.8 | 28.0 / 10.9 | +157 |
| `./content` | 152.8 / 56.8 | 156.6 / 58.0 | +1223 | 166.6 / 62.2 | 170.3 / 63.5 | +1247 |
| `./content/seeds` | 16.6 / 7.1 | 17.4 / 7.4 | +326 | 16.6 / 7.1 | 17.4 / 7.4 | +326 |
| `./content/frames` | 3.9 / 1.5 | 5.6 / 2.3 | +786 | 3.9 / 1.5 | 5.6 / 2.3 | +786 |
| `./content/antimeridian` | 4.4 / 2.0 | 4.4 / 2.0 | +30 | 4.4 / 2.0 | 4.4 / 2.0 | +30 |
| `./content/repair` | 26.1 / 10.5 | 38.2 / 15.4 | +4809 | 26.1 / 10.5 | 38.2 / 15.4 | +4809 |
| `./content/model` | new | 22.8 / 8.4 | new | new | 22.8 / 8.4 | new |
| `./content/levels` | new | 24.3 / 9.8 | new | new | 24.3 / 9.8 | new |
| `./content/sphere-surface` | new | 2.2 / 1.1 | new | new | 2.2 / 1.1 | new |
| `./raster` | 3.3 / 1.6 | 3.4 / 1.6 | +15 | 3.3 / 1.6 | 3.4 / 1.6 | +15 |
| `./raster/worker` | 5.5 / 2.6 | 5.7 / 2.6 | +91 | 28.1 / 11.2 | 28.3 / 11.3 | +80 |
| `./view` | 16.1 / 6.4 | 16.1 / 6.4 | +11 | 42.1 / 16.2 | 42.2 / 16.2 | +12 |
| `./view/interact` | new | 16.5 / 6.8 | new | new | 39.1 / 15.4 | new |
| `./overlays/pick` | new | 2.2 / 1.1 | new | new | 13.6 / 5.5 | new |
| `./overlays` | 100.6 / 39.9 | 104.0 / 41.3 | +1356 | 120.6 / 47.2 | 124.0 / 48.5 | +1337 |
| `./geodesy` | 21.7 / 9.4 | 23.3 / 10.0 | +600 | 40.4 / 16.3 | 42.0 / 16.9 | +613 |
| `./labels` | new | 13.8 / 6.3 | new | new | 13.8 / 6.3 | new |
| `./bundler` | 33.7 / 12.2 | 34.1 / 12.4 | +152 | 33.7 / 12.2 | 34.1 / 12.4 | +152 |
| `./site` | new | 27.6 / 11.2 | new | new | 27.6 / 11.2 | new |
| `/overlays createRegionPainter` | 60.3 / 24.4 | 60.6 / 24.6 | +208 | 76.3 / 30.2 | 76.5 / 30.4 | +154 |
| `/content parseContentPack, indexChronoScale` | 32.6 / 12.2 | 32.9 / 12.3 | +96 | 46.3 / 17.6 | 46.5 / 17.7 | +104 |
| `/react/content TimeAxis` | 9.8 / 4.2 | 10.0 / 4.2 | +77 | 9.8 / 4.2 | 10.0 / 4.2 | +77 |
| `/bundler precompressAssets` | 1.9 / 1.0 | 2.3 / 1.2 | +145 | 1.9 / 1.0 | 2.3 / 1.2 | +145 |
| `/bundler vercelBrotliRoutes` | 0.8 / 0.5 | 0.9 / 0.5 | +20 | 0.8 / 0.5 | 0.9 / 0.5 | +20 |
| `/overlays cullingState` | 10.2 / 4.2 | 10.2 / 4.2 | −4 | 21.3 / 8.6 | 21.3 / 8.6 | 0 |
| `/content encodeRegionLayers, decodeRegionLayers` | 13.5 / 4.9 | 13.6 / 5.0 | +73 | 13.5 / 4.9 | 13.6 / 5.0 | +73 |
| `/view planeCameras` | 1.4 / 0.7 | 1.7 / 0.8 | +158 | 17.2 / 6.7 | 17.5 / 6.9 | +157 |
| `/raster createMapRaster` | 2.0 / 1.0 | 2.0 / 1.0 | +13 | 2.0 / 1.0 | 2.0 / 1.0 | +13 |
| `/raster/worker serveMapRaster` | 5.5 / 2.6 | 5.7 / 2.6 | +91 | 28.1 / 11.2 | 28.3 / 11.3 | +82 |
| `/view/interact createCameraController` | new | 3.4 / 1.7 | new | new | 3.4 / 1.7 | new |
| `/view/interact mountCameraView` | new | 8.9 / 3.8 | new | new | 8.9 / 3.8 | new |
| `/view/interact mapCameras` | new | 5.3 / 2.4 | new | new | 26.8 / 10.7 | new |
| `/view/interact attachGestures, dragPan, pinchZoom, wheelZoom` | new | 3.5 / 1.5 | new | new | 3.5 / 1.5 | new |
| `/overlays/pick pickLine, pickPoint` | new | 1.1 / 0.6 | new | new | 1.0 / 0.6 | new |
| `/overlays/pick screenLines` | new | 0.3 / 0.2 | new | new | 11.6 / 4.6 | new |
| `/overlays borderClasses, borderKinds` | new | 0.9 / 0.5 | new | new | 0.9 / 0.5 | new |
| `. ringWinding` | 0.3 / 0.2 | 0.6 / 0.4 | +186 | 0.3 / 0.2 | 0.6 / 0.4 | +186 |
| `. rewindForD3` | 0.6 / 0.3 | 1.1 / 0.7 | +315 | 0.6 / 0.3 | 1.1 / 0.7 | +315 |
| `/geodesy windForSphere` | new | 1.7 / 0.9 | new | new | 1.6 / 0.8 | new |
| `/content refineRegionLayer` | 13.5 / 5.6 | 13.6 / 5.7 | +66 | 13.5 / 5.6 | 13.6 / 5.7 | +66 |
| `/content/seeds seedPartition` | 16.6 / 7.1 | 17.4 / 7.4 | +328 | 16.6 / 7.1 | 17.4 / 7.4 | +328 |
| `/content/antimeridian splitAtAntimeridian` | 4.1 / 1.8 | 4.1 / 1.9 | +31 | 4.1 / 1.8 | 4.1 / 1.9 | +31 |
| `/content/repair roundingGuard` | new | 38.2 / 15.3 | new | new | 38.2 / 15.3 | new |
| `/content/levels createDetailLoader` | new | 0.9 / 0.5 | new | new | 0.9 / 0.5 | new |
| `/content/levels encodeDetailSet, regionDetailEncoder` | new | 18.9 / 7.8 | new | new | 18.9 / 7.8 | new |
| `/content/model modelProfile` | new | 14.3 / 5.2 | new | new | 14.3 / 5.2 | new |
| `/labels layoutLabels, gridLabelIndex` | new | 2.5 / 1.3 | new | new | 2.5 / 1.3 | new |
| `/labels layoutLabels, regionLabelAnchors, regionLabelCandidates` | new | 9.1 / 4.2 | new | new | 9.1 / 4.2 | new |
| `/site routeVercel, lintVercelConfig` | new | 5.7 / 2.6 | new | new | 5.7 / 2.6 | new |
| `/site runSmoke` | new | 9.3 / 4.1 | new | new | 9.3 / 4.1 | new |
| `/bundler precompressAssets, PRECOMPRESS_DATA_EXTENSIONS` | new | 2.4 / 1.2 | new | new | 2.4 / 1.2 | new |
| `/content auditContentPack` | 11.0 / 3.8 | 11.9 / 4.1 | +324 | 11.0 / 3.8 | 11.9 / 4.1 | +324 |
| `/content outlineContentPack` | 2.1 / 0.9 | 2.6 / 1.0 | +165 | 2.1 / 0.9 | 2.6 / 1.0 | +165 |
| `/content/antimeridian splitLayerAtAntimeridian` | 4.2 / 1.9 | 4.2 / 1.9 | +32 | 4.2 / 1.9 | 4.2 / 1.9 | +32 |


## 0.15.9 and 0.16.0

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.15.9 as
installed from its release tarball (`dajiaohuang-orbcraft-0.15.9.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.16.0) and from 0.16.0 (`bun run build:lib` at the release commit, the four lines merged; the same
`dist` as the 0.16.0 tarball). kB minified / kB gzip; the difference is 0.16.0 − 0.15.9 in gzip bytes. Rows within 3
bytes both ways are left out: the other 141 of 184 rows (every entry that existed in 0.15.9 but `./content`,
`./overlays` and `./view`; `./geodesy`, `./data`, `./react`, `./bundler` and `.` to the byte; `/overlays viewGeometry`,
`planeGeometry`, `drawPlaneRegions` and `placeMapLabels`; `/content parseContentPack, indexChronoScale` and the record
and region encoders; every projection, `/gpu`, `/guides` and `/geodesy` probe). The probes from `/overlays
woundForSphere` to `/data/contours contourLines` are new in this release's tool; those from `/overlays featurePaths`
to `/raster/worker serveMapRaster` came with lib-render-0160.

`./perf` (`scripts/phone-perf.mjs`, the bin `orbcraft-phone-perf`) is not measured: it is a Node script shipped as it
is, outside `dist`, that drives a browser, never code a site bundles (`vite.config.ts` and the tool leave it out).

The sections below measured each line of work on its own branch (lib-worlds and lib-worlds2 against 497727f,
lib-data in `docs/data-0160.md`, lib-render against 42ba10f). Merged, every row is the sum of what the lines
measured, to within 4 B gzip (`./content` +242: lib-worlds2 +32 and lib-data +210; `./overlays` +694: lib-worlds2 +520
and lib-render +174; `/overlays drawRegions` +269, lib-worlds2 alone +270; `featurePaths` +424 and `mountMapView` +47 as
lib-render measured), so the numbers of those sections and of the four write-ups stand.

- **Changed without being used**: `featurePaths` +424 (the winding for the sphere of #97, every user of it gets the
  fix); `drawRegions` +269 and its frame probes +265…270 (the outlines without `seams`, paid without the option);
  `createRegionPainter` +241 (`seams` and `labelBoxes`); `mountMapView` +47 (the branches for `MapViewState.cameras`);
  `auditContentPack` +163 and `./content` +242 (the audit options, `regionLayerRef`, and +36 for the `datings` option of
  `outlineContentPack`). `warmRegionPaths` +7 is the same code minified anew.
- **Larger by what they export**: `./view` +1,869 (the plane camera, `fitCamera`, `afterFirstPaint`; `export *`
  bundles everything, a named import takes its own: `tests/unit/shaking-0160-render.spec.mjs`) and `./overlays` +694.
- **New entries**: eleven in `dist` (`./content/seeds`, `/days`, `/frames`, `/antimeridian`, `/nearest`,
  `/transform`, `/repair`, `/union`, `./data/shapefile`, `./data/contours`, `./geodesy/locate`) and `./raster`,
  `./raster/worker`. None is re-exported by `./content`, `./data`, `./geodesy` or `./view`
  (`tests/unit/shaking-0160-*.spec.mjs`). The page side of the Worker raster, `createMapRaster`, is 1.0 kB gzip and
  carries no d3. `isSeamStep`, which a painter is handed for `seams`, is 0.1 kB alone.

| Entry or import | 0.15.9 | 0.16.0 | Δ gzip, bytes | `--d3`: 0.15.9 | `--d3`: 0.16.0 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `./content` | 152.1 / 56.5 | 152.8 / 56.8 | +242 | 165.8 / 62.0 | 166.6 / 62.2 | +251 |
| `./content/seeds` | new | 16.6 / 7.1 | new | new | 16.6 / 7.1 | new |
| `./content/days` | new | 5.1 / 2.2 | new | new | 5.1 / 2.2 | new |
| `./content/frames` | new | 3.9 / 1.5 | new | new | 3.9 / 1.5 | new |
| `./content/antimeridian` | new | 4.4 / 2.0 | new | new | 4.4 / 2.0 | new |
| `./content/nearest` | new | 8.0 / 3.4 | new | new | 8.0 / 3.4 | new |
| `./content/transform` | new | 1.2 / 0.6 | new | new | 1.2 / 0.6 | new |
| `./content/repair` | new | 26.1 / 10.5 | new | new | 26.1 / 10.5 | new |
| `./content/union` | new | 9.5 / 3.9 | new | new | 9.5 / 3.9 | new |
| `./data/shapefile` | new | 5.6 / 2.6 | new | new | 5.6 / 2.6 | new |
| `./data/contours` | new | 5.1 / 2.5 | new | new | 5.1 / 2.5 | new |
| `./raster` | new | 3.3 / 1.6 | new | new | 3.3 / 1.6 | new |
| `./raster/worker` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |
| `./view` | 10.9 / 4.6 | 16.1 / 6.4 | +1869 | 35.8 / 14.0 | 42.1 / 16.2 | +2193 |
| `./overlays` | 98.9 / 39.2 | 100.6 / 39.9 | +694 | 118.8 / 46.5 | 120.6 / 47.2 | +676 |
| `./geodesy/locate` | new | 8.4 / 3.5 | new | new | 8.4 / 3.5 | new |
| `/overlays drawRegions` | 33.4 / 13.6 | 34.0 / 13.9 | +269 | 49.2 / 19.5 | 49.8 / 19.7 | +251 |
| `/overlays createRegionPainter` | 59.7 / 24.2 | 60.3 / 24.4 | +241 | 75.6 / 30.0 | 76.3 / 30.2 | +198 |
| `/view mountMapView` | 8.3 / 3.5 | 8.5 / 3.6 | +47 | 29.7 / 11.8 | 29.9 / 11.9 | +49 |
| `/overlays warmRegionPaths` | 32.0 / 13.0 | 32.0 / 13.0 | +7 | 47.8 / 18.8 | 47.8 / 18.8 | +10 |
| `/overlays featurePaths` | 0.8 / 0.5 | 1.8 / 0.9 | +424 | 15.9 / 6.2 | 16.8 / 6.6 | +397 |
| `/view fitCamera` | new | 4.3 / 1.9 | new | new | 25.7 / 10.3 | new |
| `/view planeCameras` | new | 1.4 / 0.7 | new | new | 17.2 / 6.7 | new |
| `/view planeScaleBar` | new | 0.6 / 0.4 | new | new | 0.5 / 0.4 | new |
| `/view afterFirstPaint` | new | 1.3 / 0.6 | new | new | 1.2 / 0.6 | new |
| `/raster createMapRaster` | new | 2.0 / 1.0 | new | new | 2.0 / 1.0 | new |
| `/raster/worker serveMapRaster` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |
| `/overlays woundForSphere` | new | 0.5 / 0.3 | new | new | 0.5 / 0.3 | new |
| `/view createPlaneProjection` | new | 0.6 / 0.4 | new | new | 16.4 / 6.4 | new |
| `/content regionLayerRef` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `/content auditContentPack` | 10.6 / 3.6 | 11.0 / 3.8 | +163 | 10.6 / 3.6 | 11.0 / 3.8 | +163 |
| `/content outlineContentPack` | 2.0 / 0.8 | 2.1 / 0.9 | +36 | 2.0 / 0.8 | 2.1 / 0.9 | +36 |
| `/content/days createDayCalendar, formatDay` | new | 3.8 / 1.7 | new | new | 3.8 / 1.7 | new |
| `/content/frames frameConverter` | new | 3.8 / 1.5 | new | new | 3.8 / 1.5 | new |
| `/content/antimeridian isSeamStep` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `/content/antimeridian splitLayerAtAntimeridian` | new | 4.2 / 1.9 | new | new | 4.2 / 1.9 | new |
| `/content/transform densifyEdge` | new | 0.3 / 0.2 | new | new | 0.3 / 0.2 | new |
| `/content/union unionRegions` | new | 9.4 / 3.8 | new | new | 9.4 / 3.8 | new |
| `/data/shapefile readDbf` | new | 1.3 / 0.8 | new | new | 1.3 / 0.8 | new |
| `/data/contours contourLines` | new | 2.1 / 1.3 | new | new | 2.1 / 1.3 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 33.5 / 13.7 | 34.2 / 14.0 | +270 | 49.4 / 19.6 | 50.0 / 19.8 | +254 |
| `/overlays drawRegions, frames: equirectangular` | 33.5 / 13.7 | 34.1 / 14.0 | +265 | 49.4 / 19.5 | 50.0 / 19.8 | +269 |
| `/overlays drawRegions, frames: all thirteen` | 36.9 / 14.9 | 37.6 / 15.2 | +265 | 52.4 / 20.7 | 53.0 / 20.9 | +269 |

## 0.16.0, lib-render-0160

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`, seven probes new in
this line), bundled from `next` at 42ba10f and from lib-render-0160 (`bun run build:lib` on each). kB minified / kB
gzip; the difference is lib-render-0160 − 42ba10f in gzip bytes. 152 of 166 rows (external d3) are the same to within
3 B. Why each grows: `docs/render-0160.md`, "Sizes" (`mountMapView` +47 is the one import that grows without using
anything new; `warmRegionPaths` and the `drawRegions` frame probes are the same minified to the byte).

| Entry or probe | 42ba10f | lib-render-0160 | gzip Δ | `--d3` 42ba10f | `--d3` lib-render-0160 | gzip Δ |
|---|---:|---:|---:|---:|---:|---:|
| `./raster` | new | 3.3 / 1.6 | new | new | 3.3 / 1.6 | new |
| `./raster/worker` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |
| `./view` | 10.9 / 4.6 | 16.1 / 6.4 | +1869 | 35.8 / 14.0 | 42.1 / 16.2 | +2193 |
| `./overlays` | 100.1 / 39.7 | 100.6 / 39.9 | +174 | 120.1 / 47.0 | 120.6 / 47.2 | +167 |
| `/overlays featurePaths` | 0.8 / 0.5 | 1.8 / 0.9 | +424 | 15.9 / 6.2 | 16.8 / 6.6 | +397 |
| `/view mountMapView` | 8.3 / 3.5 | 8.5 / 3.6 | +47 | 29.7 / 11.8 | 29.9 / 11.9 | +49 |
| `/overlays warmRegionPaths` | 32.0 / 13.0 | 32.0 / 13.0 | +12 | 47.8 / 18.8 | 47.8 / 18.8 | ±3 |
| `/overlays drawRegions, frames: …` | 50.0 / 19.8 | 50.0 / 19.8 | ±3 | 50.0 / 19.8 | 50.0 / 19.8 | +8, +6, −4 |
| `/view fitCamera` | new | 4.3 / 1.9 | new | new | 25.7 / 10.3 | new |
| `/view planeCameras` | new | 1.4 / 0.7 | new | new | 17.2 / 6.7 | new |
| `/view planeScaleBar` | new | 0.6 / 0.4 | new | new | 0.5 / 0.4 | new |
| `/view afterFirstPaint` | new | 1.3 / 0.6 | new | new | 1.2 / 0.6 | new |
| `/raster createMapRaster` | new | 2.0 / 1.0 | new | new | 2.0 / 1.0 | new |
| `/raster/worker serveMapRaster` | new | 5.5 / 2.6 | new | new | 28.1 / 11.2 | new |

## 0.16.0, lib-worlds-0160 and lib-worlds2-0160

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from `next` at
497727f (0.15.9 with lib-worlds-0160 merged, which added `./content/seeds`, `./content/days` and `./content/frames`)
and from lib-worlds2-0160 (`bun run build:lib` on each). kB minified / kB gzip; the difference is lib-worlds2-0160 −
497727f in gzip bytes. Rows within 3 B both ways are left out except the three entries of lib-worlds-0160: 144 of
157 rows are the same to the byte, `drawPlaneRegions` the same minified (9,002 B) and within 1 B gzip,
`warmRegionPaths` within 6 B minified (its chunk is minified anew). Why each grows: `docs/worlds2-0160.md`, "Sizes".

| Entry or probe | 497727f | lib-worlds2-0160 | gzip Δ | 497727f `--d3` | lib-worlds2-0160 `--d3` | gzip Δ |
|---|---:|---:|---:|---:|---:|---:|
| `./content` | 152.1 / 56.5 | 152.2 / 56.6 | +32 | 165.8 / 62.0 | 166.0 / 62.0 | +29 |
| `./content/seeds` | 15.7 / 6.9 | 16.6 / 7.1 | +199 | 15.7 / 6.9 | 16.6 / 7.1 | +199 |
| `./content/days` | 5.1 / 2.2 | 5.1 / 2.2 | +0 | 5.1 / 2.2 | 5.1 / 2.2 | +0 |
| `./content/frames` | 3.9 / 1.5 | 3.9 / 1.5 | +0 | 3.9 / 1.5 | 3.9 / 1.5 | +0 |
| `./content/antimeridian` | new | 4.4 / 2.0 | new | new | 4.4 / 2.0 | new |
| `./content/nearest` | new | 8.0 / 3.4 | new | new | 8.0 / 3.4 | new |
| `./content/transform` | new | 1.2 / 0.6 | new | new | 1.2 / 0.6 | new |
| `./overlays` | 98.9 / 39.2 | 100.1 / 39.7 | +520 | 118.8 / 46.5 | 120.1 / 47.0 | +509 |
| `/overlays drawRegions` | 33.4 / 13.6 | 34.0 / 13.9 | +270 | 49.2 / 19.5 | 49.8 / 19.7 | +253 |
| `/overlays createRegionPainter` | 59.7 / 24.2 | 60.3 / 24.4 | +237 | 75.6 / 30.0 | 76.3 / 30.2 | +197 |
| `/overlays warmRegionPaths` | 32.0 / 13.0 | 32.0 / 13.0 | −5 | 47.8 / 18.8 | 47.8 / 18.8 | +12 |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 33.5 / 13.7 | 34.2 / 14.0 | +268 | 49.4 / 19.6 | 50.0 / 19.8 | +246 |
| `/overlays drawRegions, frames: equirectangular` | 33.5 / 13.7 | 34.1 / 14.0 | +262 | 49.4 / 19.5 | 50.0 / 19.8 | +263 |
| `/overlays drawRegions, frames: all thirteen` | 36.9 / 14.9 | 37.6 / 15.2 | +264 | 52.4 / 20.7 | 53.0 / 20.9 | +273 |

- `./content/seeds`, `./content/days` and `./content/frames` (lib-worlds-0160) are entries of their own: `./content`
  does not re-export them, nor the three entries of lib-worlds2-0160 (`tests/unit/shaking-0160-worlds2.spec.mjs`).
- `./content` +32: the `datings` option of `outlineContentPack`. `/overlays` +520: `seams` and `labelBoxes` of the
  region painter (+237) and `seams` of `drawRegions` (+270). `drawPlaneRegions` is the same to the byte: the outlines
  without seams are drawn by `drawRegions` alone, and what it shares with `drawPlaneRegions` is as it was.

## 0.15.8 and 0.15.9

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.15.8 as
installed from its release tarball (`dajiaohuang-orbcraft-0.15.8.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.15.9) and from 0.15.9 (`bun run build:lib` at the release commit, the four lines merged; the same
`dist` as the 0.15.9 tarball). kB minified / kB gzip; the difference is 0.15.9 − 0.15.8 in gzip bytes. Rows within 3
bytes both ways are left out: the other 102 entries and probes (`./guides`, `./canvas`, `./editor`, `./gpu` and its ten
maps, `./three*`, `./data*`, `./integrations*`, `./simulation`, `/geodesy Ellipsoid`, `triaxialGeodesicDirect` and
`triaxialGeodesicCut`, `/overlays planeGeometry`, `drawPlaneRegions`, `placeMapLabels`, `mapLabelBoxes`, the other
`/bundler` functions, `/content encodeRegionLayers, decodeRegionLayers`, `. projectionNames` and the `Name` and `Label`
probes, ...) are the same to within 3 B gzip, most of them to the byte. The probes from `/geodesy sphereLength` to
`/content encodeRegionLayers, decodeRegionLayers` are new in this release's tool.

The sections below this one measured each line of work on its own branch (lib-bundle and lib-view against 0.15.8,
lib-geodesy in `docs/geodesy-0159.md`, lib-content against 9fd4fb6). Merged, every row is what its line measured, to
within 2 B gzip (`./overlays` +275, lib-view alone +277; `/overlays viewGeometry, frames: all thirteen` +157, lib-view
alone +155), so the numbers of those sections and of the four write-ups stand.

- **Smaller**: `createProjection`, `matchZoom`, `fitZoom` and the entries that import them (`./view`, `./react`,
  `./terrain`, `mountMapView`), 70–96 B: the projection functions' error messages are written for development only
  (`docs/bundle-0159.md`, #59). `cullingState` −91: the clip circle of a frameless map is asked of d3 (§2 of
  `docs/view-0159.md`).
- **Larger**: every import that culls a view of a sphere, 157–195 B (`docs/view-0159.md`, "Sizes"); `.` and
  `./projections` +169 and +147 for `projectionLabels` (a page that does not import it is unchanged); `./geodesy` +153
  and `sphereLength` +155 for the closing edges of polygon rings (`docs/geodesy-0159.md`; the new triaxial measures are
  only in `./geodesy/triaxial`); `./content` +1,586 for the record encoding (imports that do not name it are unchanged);
  `/bundler` +1,494 at build time in Node.
- `pointInView` alone is 5.7 kB gzip (it rests on the frames and caps of the culling); beside `viewGeometry` it adds
  124 B (14,823 → 14,947).

| Entry or import | 0.15.8 | 0.15.9 | Δ gzip, bytes | `--d3`: 0.15.8 | `--d3`: 0.15.9 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 27.9 / 9.7 | 28.6 / 9.9 | +169 | 50.4 / 18.4 | 51.0 / 18.6 | +167 |
| `./react` | 78.2 / 34.0 | 78.1 / 33.9 | −70 | 105.5 / 44.1 | 105.4 / 44.0 | −80 |
| `./terrain` | 69.6 / 31.4 | 69.5 / 31.3 | −96 | 91.1 / 39.7 | 90.9 / 39.7 | −77 |
| `./content` | 147.4 / 54.9 | 152.1 / 56.5 | +1586 | 161.1 / 60.4 | 165.8 / 62.0 | +1559 |
| `./view` | 11.0 / 4.6 | 10.9 / 4.6 | −72 | 35.9 / 14.1 | 35.8 / 14.0 | −73 |
| `./overlays` | 98.6 / 38.9 | 98.9 / 39.2 | +275 | 118.6 / 46.2 | 118.8 / 46.5 | +295 |
| `./projections` | 38.7 / 10.6 | 39.3 / 10.7 | +147 | 71.4 / 23.6 | 72.1 / 23.8 | +145 |
| `./geodesy` | 21.4 / 9.3 | 21.7 / 9.4 | +153 | 40.0 / 16.2 | 40.4 / 16.3 | +121 |
| `./geodesy/triaxial` | new | 14.9 / 6.1 | new | new | 14.8 / 6.0 | new |
| `./bundler` | 28.0 / 10.7 | 33.7 / 12.2 | +1499 | 28.0 / 10.7 | 33.7 / 12.2 | +1499 |
| `. createProjection, normalizeCamera, invertPoint` | 3.7 / 1.7 | 3.6 / 1.7 | −74 | 25.2 / 10.1 | 25.1 / 10.0 | −73 |
| `/overlays drawRegions` | 33.2 / 13.5 | 33.4 / 13.6 | +182 | 49.0 / 19.3 | 49.2 / 19.5 | +191 |
| `/overlays viewGeometry` | 37.1 / 14.6 | 37.0 / 14.8 | +177 | 48.2 / 19.0 | 48.1 / 19.1 | +161 |
| `/overlays createRegionPainter` | 59.5 / 24.0 | 59.7 / 24.2 | +194 | 75.4 / 29.8 | 75.6 / 30.0 | +190 |
| `/view mountMapView` | 8.4 / 3.6 | 8.3 / 3.5 | −72 | 29.8 / 11.9 | 29.7 / 11.8 | −76 |
| `/content parseContentPack, indexChronoScale` | 32.6 / 12.2 | 32.6 / 12.2 | −4 | 46.3 / 17.6 | 46.3 / 17.6 | −11 |
| `. fitZoom` | 1.4 / 0.7 | 1.3 / 0.7 | −81 | 1.3 / 0.7 | 1.1 / 0.6 | −81 |
| `/projections/mollweide register` | 1.0 / 0.6 | 1.0 / 0.6 | +2 | 21.9 / 8.8 | 22.0 / 8.8 | −6 |
| `/projections/conic-conformal register` | 3.4 / 1.7 | 3.5 / 1.7 | −5 | 24.4 / 9.9 | 24.4 / 9.9 | −4 |
| `. createProjection` | 3.2 / 1.5 | 3.1 / 1.4 | −70 | 24.6 / 9.8 | 24.5 / 9.8 | −74 |
| `. matchZoom` | 1.3 / 0.7 | 1.1 / 0.7 | −76 | 1.1 / 0.7 | 1.0 / 0.6 | −72 |
| `. registerProjection` | 0.5 / 0.3 | 0.5 / 0.3 | +5 | 0.4 / 0.3 | 0.4 / 0.3 | +4 |
| `/projections/conic-equal-area register` | 3.3 / 1.6 | 3.3 / 1.6 | −4 | 24.3 / 9.8 | 24.3 / 9.8 | −2 |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | 6.3 / 2.6 | 6.3 / 2.6 | +9 | 6.3 / 2.6 | 6.3 / 2.6 | +9 |
| `/overlays viewGeometry, setViewIdle, sliceIdle` | 37.3 / 14.7 | 37.2 / 14.9 | +162 | 48.5 / 19.1 | 48.4 / 19.2 | +168 |
| `/overlays viewGeometry, cullingState` | 38.2 / 15.1 | 38.2 / 15.3 | +164 | 49.4 / 19.4 | 49.3 / 19.6 | +164 |
| `. createProjection, normalizeCamera, registeredProjections, matchZoom` | 4.0 / 1.8 | 3.8 / 1.8 | −54 | 25.5 / 10.2 | 25.3 / 10.1 | −60 |
| `/bundler copySharedChunks` | 18.1 / 6.8 | 23.7 / 8.3 | +1494 | 18.1 / 6.8 | 23.7 / 8.3 | +1494 |
| `/bundler copySharedChunks, DEFAULT_COPY_MAX_BYTES` | 18.2 / 6.9 | 23.8 / 8.3 | +1494 | 18.2 / 6.9 | 23.8 / 8.3 | +1494 |
| `/overlays warmRegionPaths` | 31.8 / 12.8 | 32.0 / 13.0 | +179 | 47.6 / 18.6 | 47.8 / 18.8 | +174 |
| `/overlays cullingState` | 10.5 / 4.3 | 10.2 / 4.2 | −91 | 21.6 / 8.7 | 21.3 / 8.6 | −98 |
| `/geodesy sphereLength` | 0.3 / 0.3 | 0.7 / 0.4 | +155 | 12.0 / 4.8 | 12.4 / 5.0 | +118 |
| `/geodesy/triaxial triaxialGeodesicInverse` | new | 6.1 / 2.5 | new | new | 6.1 / 2.5 | new |
| `/geodesy/triaxial triaxialPolygonArea` | new | 9.5 / 4.1 | new | new | 9.5 / 4.1 | new |
| `/geodesy/triaxial triaxialLength` | new | 6.7 / 2.8 | new | new | 6.7 / 2.8 | new |
| `/geodesy/triaxial triaxialSurfaceArea` | new | 0.5 / 0.3 | new | new | 0.5 / 0.3 | new |
| `/geodesy/triaxial triaxialGeodesicCircle` | new | 3.9 / 2.0 | new | new | 3.9 / 2.0 | new |
| `/geodesy/triaxial triaxialRhumbDestination, triaxialRhumbInverse` | new | 3.8 / 1.6 | new | new | 3.7 / 1.5 | new |
| `/overlays pointInView` | new | 13.9 / 5.7 | new | new | 25.0 / 10.1 | new |
| `/overlays viewGeometry, pointInView` | new | 37.3 / 14.9 | new | new | 48.4 / 19.3 | new |
| `. projectionLabels` | new | 3.5 / 1.5 | new | new | 3.5 / 1.5 | new |
| `/content encodeRecords, decodeRecords` | new | 5.9 / 2.4 | new | new | 5.9 / 2.4 | new |
| `/content decodeRecords` | new | 2.5 / 1.1 | new | new | 2.5 / 1.1 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 33.3 / 13.5 | 33.5 / 13.7 | +186 | 49.2 / 19.4 | 49.4 / 19.6 | +192 |
| `/overlays drawRegions, frames: equirectangular` | 33.3 / 13.5 | 33.5 / 13.7 | +195 | 49.1 / 19.4 | 49.4 / 19.5 | +181 |
| `/overlays drawRegions, frames: all thirteen` | 36.7 / 14.7 | 36.9 / 14.9 | +177 | 52.2 / 20.5 | 52.4 / 20.7 | +181 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 37.2 / 14.7 | 37.1 / 14.9 | +164 | 48.4 / 19.0 | 48.3 / 19.2 | +177 |
| `/overlays viewGeometry, frames: equirectangular` | 37.2 / 14.7 | 37.1 / 14.9 | +161 | 48.3 / 19.0 | 48.2 / 19.2 | +159 |
| `/overlays viewGeometry, frames: all thirteen` | 40.6 / 15.9 | 40.5 / 16.1 | +157 | 51.4 / 20.1 | 51.3 / 20.3 | +167 |

## 0.15.9, lib-content: `/content`

`./content` and its probes (the probe method of `tools/perf/entry-sizes.mjs`: Bun.build, minified, dependencies external,
gzip level 9), bundled from `bun run build:lib` at 9fd4fb6 (next with lib-bundle, lib-geodesy and lib-view merged) and
from lib-content-0159 (`docs/content-0159.md`). kB minified / kB gzip. Imports that do not name the record encoding are
byte-identical, minified; `parseContentPack, indexChronoScale` gzips 4 B smaller at the same minified size.

| Entry or import | 9fd4fb6 | lib-content | Δ gzip, bytes |
| --- | ---: | ---: | ---: |
| `./content` | 147.4 / 54.9 | 152.1 / 56.5 | +1586 |
| `/content parseContentPack, indexChronoScale` | 32.6 / 12.2 | 32.6 / 12.2 | −4 |
| `/content encodeRegionLayers, decodeRegionLayers` | 13.5 / 4.9 | 13.5 / 4.9 | 0 |
| `/content decodeRegionLayers` | 4.1 / 1.6 | 4.1 / 1.6 | 0 |
| `/content encodeRegionTopology, decodeRegionTopology` | 7.4 / 2.8 | 7.4 / 2.8 | 0 |
| `/content encodeRecords, decodeRecords` | — | 5.9 / 2.4 | new |
| `/content decodeRecords` | — | 2.5 / 1.1 | new |

## 0.15.8 and 0.15.9, lib-bundle

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.15.8
(`bun run build:lib` at b15097e, kept with its `package.json` outside `dist`) and from the branch lib-bundle-0159.
kB minified / kB gzip; the difference is lib-bundle − 0.15.8 in gzip bytes. Rows within 3 bytes both ways are left
out: every other entry and probe, `splitModules`, `firstScreenGuard`, `precompressAssets` and `vercelBrotliRoutes`
among them, is the same size to within 3 B gzip.

- **Smaller**: the projection functions' error messages are written for development only (`docs/bundle-0159.md`,
  #59) and matchZoom's table holds one number per map: `createProjection` −70, `matchZoom` −76, `fitZoom` −81, and
  the entries that import them (`./view`, `./react`, `./terrain`, `mountMapView`) by as much. The tool bundles with
  Bun, which keeps the 40 characters of `nodeEnvWritten` where the development test folded; that is the +5 of
  `registerProjection` and the +2 of `/projections/mollweide register`. Vite 8.4.2 for production drops it:
  `registerProjection` 374 → 335, `/projections/mollweide register` 657 → 626, `createProjection` 1,694 → 1,593.
- **Larger**: `.` and `./projections` export `projectionLabels` (#37; a page that does not import it is unchanged,
  a `Label` import still 85 B), +169 and +147 when the whole entry is bundled. `/bundler`'s `copySharedChunks` runs
  at build time in Node: +1,494 B for moving values with state and the default limit per chunk (#53, #58).

| Entry or import | 0.15.8 | lib-bundle | Δ gzip, bytes | `--d3`: 0.15.8 | `--d3`: lib-bundle | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 27.9 / 9.7 | 28.6 / 9.9 | +169 | 50.4 / 18.4 | 51.0 / 18.6 | +167 |
| `./react` | 78.2 / 34.0 | 78.1 / 33.9 | −70 | 105.5 / 44.1 | 105.4 / 44.0 | −80 |
| `./terrain` | 69.6 / 31.4 | 69.5 / 31.3 | −96 | 91.1 / 39.7 | 90.9 / 39.7 | −77 |
| `./view` | 11.0 / 4.6 | 10.9 / 4.6 | −72 | 35.9 / 14.1 | 35.8 / 14.0 | −73 |
| `./projections` | 38.7 / 10.6 | 39.3 / 10.7 | +147 | 71.4 / 23.6 | 72.1 / 23.8 | +145 |
| `./bundler` | 28.0 / 10.7 | 33.7 / 12.2 | +1499 | 28.0 / 10.7 | 33.7 / 12.2 | +1499 |
| `. createProjection, normalizeCamera, invertPoint` | 3.7 / 1.7 | 3.6 / 1.7 | −74 | 25.2 / 10.1 | 25.1 / 10.0 | −73 |
| `/view mountMapView` | 8.4 / 3.6 | 8.3 / 3.5 | −72 | 29.8 / 11.9 | 29.7 / 11.8 | −76 |
| `. fitZoom` | 1.4 / 0.7 | 1.3 / 0.7 | −81 | 1.3 / 0.7 | 1.1 / 0.6 | −81 |
| `/projections/mollweide register` | 1.0 / 0.6 | 1.0 / 0.6 | +2 | 21.9 / 8.8 | 22.0 / 8.8 | −6 |
| `/projections/conic-conformal register` | 3.4 / 1.7 | 3.5 / 1.7 | −5 | 24.4 / 9.9 | 24.4 / 9.9 | −4 |
| `. createProjection` | 3.2 / 1.5 | 3.1 / 1.4 | −70 | 24.6 / 9.8 | 24.5 / 9.8 | −74 |
| `. matchZoom` | 1.3 / 0.7 | 1.1 / 0.7 | −76 | 1.1 / 0.7 | 1.0 / 0.6 | −72 |
| `. registerProjection` | 0.5 / 0.3 | 0.5 / 0.3 | +5 | 0.4 / 0.3 | 0.4 / 0.3 | +4 |
| `/projections/conic-equal-area register` | 3.3 / 1.6 | 3.3 / 1.6 | −4 | 24.3 / 9.8 | 24.3 / 9.8 | −2 |
| `. createProjection, normalizeCamera, registeredProjections, matchZoom` | 4.0 / 1.8 | 3.8 / 1.8 | −54 | 25.5 / 10.2 | 25.3 / 10.1 | −60 |
| `/bundler copySharedChunks` | 18.1 / 6.8 | 23.7 / 8.3 | +1494 | 18.1 / 6.8 | 23.7 / 8.3 | +1494 |
| `/bundler copySharedChunks, DEFAULT_COPY_MAX_BYTES` | 18.2 / 6.9 | 23.8 / 8.3 | +1494 | 18.2 / 6.9 | 23.8 / 8.3 | +1494 |

## 0.15.7 and 0.15.8

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.15.7 as
installed from its release tarball (`dajiaohuang-orbcraft-0.15.7.tgz`, unpacked inside this checkout so that `--d3`
resolves d3 as for 0.15.8) and from 0.15.8 (`bun run build:lib` at the release commit; the same `dist` as the 0.15.8
tarball). kB minified / kB gzip; the difference is 0.15.8 − 0.15.7 in gzip bytes. Rows within 3 bytes both ways
(`--d3` too) are left out: every other entry and probe is the same size to within 1 B gzip, `--d3` within 3 B (`.`, `./react`,
`./terrain`, `./editor`, `./projections` and every `./projections/<id>`, `./canvas`, `./data*`, `./three*`,
`./integrations*`, `./simulation`, `./content`, `/overlays viewGeometry`, `planeGeometry`, `placeMapLabels`,
`/geodesy Ellipsoid`, ...). The probes from `/bundler copySharedChunks, DEFAULT_COPY_MAX_BYTES` to
`/geodesy triaxialGeodesicDirect` are new in this release's tool, and measured on 0.15.7 where the names exist.
`drawRegions`, `createRegionPainter`, `warmRegionPaths` and `graticuleLabels` carry the new code also for a page that
uses none of the new options. The ten `./gpu/<id>` entries are 0.2 … 0.6 kB minified, 0.2 … 0.4 kB gzip each.

| Entry or import | 0.15.7 | 0.15.8 | Δ gzip, bytes | `--d3`: 0.15.7 | `--d3`: 0.15.8 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `./view` | 10.9 / 4.6 | 11.0 / 4.6 | +51 | 35.8 / 14.0 | 35.9 / 14.1 | +48 |
| `./overlays` | 97.0 / 38.3 | 98.6 / 38.9 | +628 | 117.0 / 45.5 | 118.6 / 46.2 | +649 |
| `./geodesy` | 18.3 / 8.0 | 21.4 / 9.3 | +1228 | 37.0 / 15.0 | 40.0 / 16.2 | +1218 |
| `./guides` | 11.8 / 5.1 | 12.6 / 5.4 | +306 | 23.6 / 9.7 | 24.4 / 10.0 | +313 |
| `./gpu` | new | 6.1 / 2.3 | new | new | 6.1 / 2.3 | new |
| `./bundler` | 27.9 / 10.7 | 28.0 / 10.7 | +52 | 27.9 / 10.7 | 28.0 / 10.7 | +52 |
| `/overlays drawRegions` | 32.3 / 13.1 | 33.2 / 13.5 | +327 | 48.1 / 19.0 | 49.0 / 19.3 | +311 |
| `/overlays drawPlaneRegions` | 9.0 / 4.0 | 9.0 / 4.0 | −29 | 24.2 / 9.7 | 24.1 / 9.7 | −29 |
| `/overlays createRegionPainter` | 58.4 / 23.6 | 59.5 / 24.0 | +368 | 74.4 / 29.4 | 75.4 / 29.8 | +377 |
| `/guides graticuleLabels` | 2.4 / 1.3 | 2.8 / 1.5 | +169 | 2.4 / 1.3 | 2.8 / 1.5 | +169 |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | 4.2 / 1.7 | 6.3 / 2.6 | +906 | 4.2 / 1.7 | 6.3 / 2.6 | +906 |
| `/overlays viewGeometry, cullingState` | 37.8 / 14.9 | 38.2 / 15.1 | +200 | 49.0 / 19.3 | 49.4 / 19.4 | +157 |
| `/bundler copySharedChunks` | 18.0 / 6.8 | 18.1 / 6.8 | +56 | 18.0 / 6.8 | 18.1 / 6.8 | +56 |
| `/bundler copySharedChunks, DEFAULT_COPY_MAX_BYTES` | 18.1 / 6.8 | 18.2 / 6.9 | +55 | 18.1 / 6.8 | 18.2 / 6.9 | +55 |
| `/gpu inverseShader, inverseUniforms` | new | 1.2 / 0.7 | new | new | 1.2 / 0.7 | new |
| `/gpu loadGlslInverse, hasGlslInverse` | new | 4.9 / 1.7 | new | new | 4.9 / 1.7 | new |
| `/gpu/mollweide inverse` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `/gpu/equal-earth inverse` | new | 0.6 / 0.4 | new | new | 0.6 / 0.4 | new |
| `/overlays warmRegionPaths` | 30.9 / 12.5 | 31.8 / 12.8 | +313 | 46.7 / 18.3 | 47.6 / 18.6 | +316 |
| `/overlays cullingState` | 10.1 / 4.2 | 10.5 / 4.3 | +147 | 21.2 / 8.5 | 21.6 / 8.7 | +146 |
| `/overlays mapLabelBoxes` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `/guides graticuleLabels, graticuleLabelBoxes` | new | 3.1 / 1.6 | new | new | 3.1 / 1.6 | new |
| `/geodesy triaxialGeodesicCut` | new | 3.5 / 1.8 | new | new | 3.5 / 1.8 | new |
| `/geodesy triaxialGeodesicDirect` | 1.7 / 0.9 | 2.0 / 1.1 | +158 | 1.7 / 0.9 | 2.0 / 1.1 | +158 |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 32.4 / 13.2 | 33.3 / 13.5 | +322 | 48.2 / 19.1 | 49.2 / 19.4 | +316 |
| `/overlays drawRegions, frames: equirectangular` | 32.4 / 13.2 | 33.3 / 13.5 | +321 | 48.2 / 19.1 | 49.1 / 19.4 | +317 |
| `/overlays drawRegions, frames: all thirteen` | 35.8 / 14.4 | 36.7 / 14.7 | +337 | 51.3 / 20.2 | 52.2 / 20.5 | +323 |

## 0.15.6 and 0.15.7

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`), bundled from 0.15.6 as
installed from its release tarball (`dajiaohuang-orbcraft-0.15.6.tgz`, 722123e, unpacked inside this checkout so that
`--d3` resolves d3 as for 0.15.7) and from 0.15.7 (`bun run build:lib` at the release commit; the same `dist` as the
0.15.7 tarball). kB minified / kB gzip; the difference is 0.15.7 − 0.15.6 in gzip bytes. Only `src/bundler` changed
in the sources: **no browser entry changed in code**. The library is now built with Vite 8.4.2 (0.15.6: 8.3.6), whose
minifier writes a few bytes differently: every browser entry and probe is within −12 … +7 B gzip (`--d3`: within
−70 … +6 B, `./three` −70, `./integrations*` −23 … −35, `./three/planet` −30), so those rows are left out.
**`/bundler` is now bundled for Node** (`target: 'node'`, as `/server`): it runs at build time, and since this release it
imports `node:zlib` for `precompressAssets`, which a browser bundle cannot resolve; 0.15.6 is measured the same way
(its numbers equal those of the section below). The probes `/bundler precompressAssets`, `vercelBrotliRoutes` and
`renameChanged` are new in this release's tool.

| Entry or import | 0.15.6 | 0.15.7 | Δ gzip, bytes |
| --- | ---: | ---: | ---: |
| `./bundler` | 20.3 / 7.4 | 27.9 / 10.7 | +3244 |
| `/bundler splitModules` | 9.0 / 3.5 | 9.0 / 3.5 | +3 |
| `/bundler copySharedChunks` (with `renameChanged`) | 13.5 / 4.9 | 18.0 / 6.8 | +1873 |
| `/bundler firstScreenGuard` | 1.1 / 0.6 | 1.2 / 0.7 | +80 |
| `/bundler precompressAssets` | new | 1.9 / 1.0 | new |
| `/bundler vercelBrotliRoutes` | new | 0.8 / 0.5 | new |
| `/bundler renameChanged` | new | 2.6 / 1.3 | new |

`--d3` gives the same `/bundler` rows (it imports no d3). No plugin import carries the precompression or zlib
(`tests/unit/bundler-precompress-0157.spec.mjs`); a page's build never imports `/bundler`.

## 0.15.5 and 0.15.6

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`, with d3-geo and
d3-geo-projection bundled as a site bundles them), bundled from 0.15.5 as installed from its release tarball
(`dajiaohuang-orbcraft-0.15.5.tgz`, ca94858) and from 0.15.6 (`bun run build:lib` at the release commit; the same
`dist` as the 0.15.6 tarball). kB minified / kB gzip; the difference is 0.15.6 − 0.15.5 in gzip bytes; rows within 3
bytes both ways are left out, and every other entry is the same size (`./geodesy`, `./canvas`, `./data` and every
`./data/*`, `./three` and its subentries, `./simulation`, `./worlds`, `./integrations/*`, ...; among the probes
`. fitZoom`, `. registerProjection`, the names and labels, `/overlays planeGeometry`, `drawPlaneRegions`,
`placeMapLabels`, the `/data/points` readers and writers, `/guides triaxialDistortion, groundFrame` and `/geodesy`).
**Since this release the tool bundles with `process.env.NODE_ENV` set to `"production"`**, as a site's production build
does, so the development warning of the culling (`docs/cull-dev-0156.md`, about 0.8 kB gzip) is not counted; 0.15.5 is
measured the same way (it has no such code, so its numbers equal those of the section below). The probes from
`/overlays viewGeometry, cullingState` to `/bundler firstScreenGuard` are new in this release's tool, and measured on
0.15.5 where the names exist.

| Entry or import | 0.15.5 | 0.15.6 | Δ gzip, bytes | `--d3`: 0.15.5 | `--d3`: 0.15.6 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 28.3 / 9.8 | 27.9 / 9.7 | −64 | 50.7 / 18.5 | 50.4 / 18.4 | −61 |
| `./react` | 78.2 / 33.9 | 78.2 / 34.0 | +7 | 105.5 / 44.1 | 105.5 / 44.1 | +2 |
| `./react/editor` | 20.6 / 7.4 | 20.6 / 7.4 | +26 | 34.3 / 12.4 | 34.3 / 12.4 | +23 |
| `./terrain` | 69.6 / 31.4 | 69.6 / 31.4 | +5 | 91.1 / 39.7 | 91.1 / 39.7 | ±0 |
| `./view` | 11.0 / 4.6 | 10.9 / 4.6 | +9 | 35.9 / 14.0 | 35.8 / 14.0 | +3 |
| `./overlays` | 95.7 / 37.9 | 97.1 / 38.3 | +384 | 115.6 / 45.2 | 117.0 / 45.6 | +373 |
| `./editor` | 29.9 / 10.9 | 29.9 / 10.9 | +18 | 43.5 / 15.9 | 43.6 / 15.9 | +19 |
| `./projections` | 36.5 / 9.7 | 38.7 / 10.6 | +835 | 69.3 / 22.8 | 71.4 / 23.6 | +825 |
| `./guides` | 11.1 / 4.7 | 11.8 / 5.1 | +313 | 22.9 / 9.4 | 23.6 / 9.7 | +303 |
| `./bundler` | 9.2 / 3.6 | 20.3 / 7.4 | +3825 | 9.2 / 3.6 | 20.3 / 7.4 | +3825 |
| `. createProjection, normalizeCamera, invertPoint` | 3.7 / 1.7 | 3.7 / 1.8 | +9 | 25.2 / 10.1 | 25.2 / 10.1 | +3 |
| `/projections measureUnitBounds` | 1.0 / 0.6 | 1.6 / 0.9 | +319 | 0.9 / 0.5 | 1.5 / 0.8 | +315 |
| `/overlays drawRegions` | 31.9 / 13.0 | 32.3 / 13.2 | +205 | 47.7 / 18.8 | 48.1 / 19.0 | +210 |
| `/overlays viewGeometry` | 36.7 / 14.5 | 37.1 / 14.7 | +191 | 47.8 / 18.8 | 48.2 / 19.0 | +207 |
| `/overlays createRegionPainter` | 58.0 / 23.5 | 58.5 / 23.6 | +102 | 74.0 / 29.3 | 74.4 / 29.4 | +126 |
| `/view mountMapView` | 8.4 / 3.6 | 8.4 / 3.6 | +7 | 29.8 / 11.9 | 29.8 / 11.9 | +5 |
| `/editor VectorEditor` | 20.2 / 7.2 | 20.3 / 7.2 | +21 | 33.9 / 12.2 | 34.0 / 12.2 | +25 |
| `/projections registerExtendedProjections` | 20.0 / 6.3 | 21.4 / 6.7 | +409 | 52.7 / 19.3 | 54.0 / 19.7 | +382 |
| `/projections/azimuthal-equal-area register` | 1.2 / 0.7 | 1.1 / 0.7 | −54 | 21.6 / 8.8 | 21.5 / 8.7 | −84 |
| `/projections/mollweide register` | 1.1 / 0.7 | 1.0 / 0.6 | −55 | 22.1 / 8.9 | 21.9 / 8.8 | −78 |
| `/projections/conic-conformal register` | 3.4 / 1.7 | 3.4 / 1.7 | +7 | 24.4 / 9.9 | 24.4 / 9.9 | −15 |
| `/projections/stereographic definition` | 0.7 / 0.5 | 0.7 / 0.5 | +9 | 21.2 / 8.5 | 21.2 / 8.5 | +9 |
| `. createProjection` | 3.2 / 1.5 | 3.2 / 1.5 | +8 | 24.7 / 9.8 | 24.6 / 9.8 | +2 |
| `. matchZoom` | 1.5 / 0.8 | 1.3 / 0.7 | −114 | 1.3 / 0.8 | 1.1 / 0.7 | −118 |
| `/projections/conic-equal-area register` | 3.4 / 1.7 | 3.3 / 1.6 | −52 | 24.4 / 9.9 | 24.3 / 9.8 | −73 |
| `/projections/transverse-mercator register` | 1.4 / 0.8 | 1.4 / 0.8 | −53 | 23.0 / 9.2 | 22.9 / 9.2 | −78 |
| `/guides graticuleLabels` | 1.7 / 1.0 | 2.4 / 1.3 | +336 | 1.7 / 1.0 | 2.4 / 1.3 | +336 |
| `/overlays viewGeometry, setViewIdle, sliceIdle` | 36.9 / 14.6 | 37.3 / 14.8 | +202 | 48.1 / 18.9 | 48.5 / 19.1 | +206 |
| `/overlays viewGeometry, cullingState` | new | 37.8 / 14.9 | new | new | 49.0 / 19.3 | new |
| `/overlays planeFrameProjection` | 0.3 / 0.2 | 0.4 / 0.3 | +82 | 16.1 / 6.3 | 16.2 / 6.4 | +62 |
| `. createProjection, normalizeCamera, registeredProjections, matchZoom` | 4.4 / 1.9 | 4.0 / 1.8 | −83 | 25.8 / 10.3 | 25.5 / 10.2 | −78 |
| `/projections measureCentreScale` | new | 0.4 / 0.3 | new | new | 0.4 / 0.3 | new |
| `/bundler splitModules` | 8.9 / 3.5 | 9.0 / 3.5 | −10 | 8.9 / 3.5 | 9.0 / 3.5 | −10 |
| `/bundler copySharedChunks` | new | 13.5 / 4.9 | new | new | 13.5 / 4.9 | new |
| `/bundler firstScreenGuard` | new | 1.1 / 0.6 | new | new | 1.1 / 0.6 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 32.0 / 13.0 | 32.4 / 13.2 | +208 | 47.8 / 18.9 | 48.3 / 19.1 | +214 |
| `/overlays drawRegions, frames: equirectangular` | 32.0 / 13.0 | 32.4 / 13.2 | +199 | 47.8 / 18.9 | 48.2 / 19.1 | +216 |
| `/overlays drawRegions, frames: all thirteen` | 35.4 / 14.2 | 35.8 / 14.4 | +219 | 50.9 / 19.9 | 51.3 / 20.2 | +234 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 36.8 / 14.5 | 37.2 / 14.7 | +200 | 48.0 / 18.8 | 48.4 / 19.0 | +191 |
| `/overlays viewGeometry, frames: equirectangular` | 36.8 / 14.5 | 37.2 / 14.7 | +202 | 47.9 / 18.8 | 48.3 / 19.0 | +202 |
| `/overlays viewGeometry, frames: all thirteen` | 40.2 / 15.8 | 40.6 / 15.9 | +193 | 51.0 / 20.0 | 51.4 / 20.2 | +197 |

Where the differences come from, one line of work at a time (the write-ups have each line's own table against
0.15.5):

- **The culling** (`docs/cull-dev-0156.md`): `viewGeometry` +191 B gzip, `drawRegions` +205 B, `createRegionPainter`
  +102 B, the same with any frames registered: the opposite point of the rectangle's cap (#46), the check that skips
  the circle probes of a framed map (#49) and the hook that would warn. `cullingState` beside `viewGeometry` adds
  0.2 kB. The warning itself is in development builds only (`viewGeometry` about 15.5 kB gzip there).
  `planeFrameProjection` +82 B draws the Sphere (#56). `./overlays` (`export *`) +0.4 kB.
- **`/projections`** (`docs/proj-0156.md`): `./projections` (`export *`) +0.8 kB and `registerExtendedProjections`
  +0.4 kB carry the 45 centre scales and the longer measures; `measureUnitBounds` +0.3 kB (#43); `register()` no longer
  calls `registerProjection` and is about 53 B smaller for Mollweide, the azimuthal equal-area map, transverse Mercator
  and Albers' conic (+7 B for the conformal conic, whose centre scale is a closed form of the parallels); `. matchZoom`
  −114 B reads the centre scale instead of measuring, Homo's import −83 B, `.` (`export *`) −64 B.
- **`/guides`** (`docs/labels-0156.md`): `graticuleLabels` +336 B (`order`, `step`, the clipped anchors, the plane
  frame's 180°, `side`); `./guides` +313 B. **`/editor`** `VectorEditor` +21 B and `/react/editor` +26 B
  (`keepSelection`).
- **`/bundler`** (`docs/bundler-0156.md`, build time only): +3.8 kB for `copySharedChunks` (4.9 kB gzip alone) and
  `firstScreenGuard` (0.6 kB); `splitModules` alone −10 B.

## 0.15.4 and 0.15.5

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`, with d3-geo and
d3-geo-projection bundled as a site bundles them), bundled from 0.15.4 as installed from its release tarball
(`dajiaohuang-orbcraft-0.15.4.tgz`, fb961e9) and from 0.15.5 (`bun run build:lib` at the release commit; the same
`dist` as the 0.15.5 tarball). kB minified / kB gzip; the difference is 0.15.5 − 0.15.4 in gzip bytes; rows within 3
bytes both ways are left out, and every other entry is the same size (`./bundler`, `./canvas`, `./data` and the other
`./data/*`, `./simulation`, `./worlds`, `./integrations/*`, ...; among the probes `. fitZoom`, the name constants,
`/projections measureUnitBounds`, `/editor createEditState, execute, undo, redo`, `/data/points readGpx, readKml,
readPointTable` and `/geodesy Ellipsoid`). The probes from `. createProjection` to `/overlays viewGeometry,
setViewIdle, sliceIdle` are new in this release's tool, and measured on 0.15.4 where the names exist.

| Entry or import | 0.15.4 | 0.15.5 | Δ gzip, bytes | `--d3`: 0.15.4 | `--d3`: 0.15.5 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 24.3 / 9.0 | 28.3 / 9.8 | +819 | 46.7 / 17.7 | 50.7 / 18.5 | +824 |
| `./react` | 78.2 / 33.9 | 78.2 / 33.9 | +21 | 105.5 / 44.1 | 105.5 / 44.1 | +3 |
| `./react/editor` | 20.2 / 7.2 | 20.6 / 7.4 | +135 | 33.9 / 12.2 | 34.3 / 12.4 | +141 |
| `./terrain` | 69.6 / 31.3 | 69.6 / 31.4 | +13 | 91.0 / 39.7 | 91.1 / 39.7 | +10 |
| `./three` | 36.5 / 13.8 | 36.5 / 13.8 | ±0 | 48.7 / 18.5 | 48.7 / 18.6 | +15 |
| `./data/points` | 17.5 / 6.6 | 18.3 / 6.9 | +241 | 17.5 / 6.6 | 18.3 / 6.9 | +241 |
| `./view` | 10.9 / 4.6 | 11.0 / 4.6 | +18 | 35.8 / 14.0 | 35.9 / 14.0 | +18 |
| `./overlays` | 90.1 / 35.8 | 95.7 / 37.9 | +2140 | 110.0 / 43.1 | 115.6 / 45.2 | +2134 |
| `./three/react` | 27.1 / 10.6 | 27.1 / 10.6 | +12 | 39.3 / 15.3 | 39.4 / 15.4 | +26 |
| `./editor` | 29.5 / 10.8 | 29.9 / 10.9 | +129 | 43.1 / 15.7 | 43.5 / 15.9 | +133 |
| `./projections` | 29.5 / 7.8 | 36.5 / 9.7 | +1934 | 62.2 / 20.9 | 69.3 / 22.8 | +1920 |
| `./geodesy` | 14.1 / 6.5 | 18.3 / 8.0 | +1513 | 32.8 / 13.5 | 37.0 / 15.0 | +1513 |
| `./guides` | 9.2 / 4.0 | 11.1 / 4.7 | +723 | 21.1 / 8.7 | 22.9 / 9.4 | +718 |
| `. createProjection, normalizeCamera, invertPoint` | 3.7 / 1.7 | 3.7 / 1.7 | +20 | 25.2 / 10.0 | 25.2 / 10.1 | +21 |
| `. normalizeCamera, invertPoint` | 1.2 / 0.7 | 1.2 / 0.7 | +10 | 1.1 / 0.6 | 1.1 / 0.6 | +7 |
| `/overlays drawRegions` | 30.1 / 12.2 | 31.9 / 13.0 | +723 | 45.9 / 18.1 | 47.7 / 18.8 | +663 |
| `/overlays viewGeometry` | 34.6 / 13.7 | 36.7 / 14.5 | +810 | 45.8 / 18.0 | 47.8 / 18.8 | +767 |
| `/overlays createRegionPainter` | 56.2 / 22.8 | 58.0 / 23.5 | +707 | 72.2 / 28.7 | 74.0 / 29.3 | +668 |
| `/view mountMapView` | 8.3 / 3.6 | 8.4 / 3.6 | +16 | 29.7 / 11.9 | 29.8 / 11.9 | +13 |
| `/editor VectorEditor` | 19.8 / 7.1 | 20.2 / 7.2 | +135 | 33.5 / 12.1 | 33.9 / 12.2 | +138 |
| `. projectionNames` | 6.2 / 1.7 | 6.4 / 1.7 | +11 | 6.2 / 1.7 | 6.4 / 1.7 | +11 |
| `/projections registerExtendedProjections` | 18.1 / 5.3 | 20.0 / 6.3 | +972 | 50.8 / 18.4 | 52.7 / 19.3 | +851 |
| `/projections/azimuthal-equal-area register` | 2.5 / 1.2 | 1.2 / 0.7 | −497 | 24.0 / 9.6 | 21.6 / 8.8 | −825 |
| `/projections/mollweide register` | 2.4 / 1.2 | 1.1 / 0.7 | −500 | 24.4 / 9.7 | 22.1 / 8.9 | −818 |
| `/projections/conic-conformal register` | 2.2 / 1.1 | 3.4 / 1.7 | +633 | 24.1 / 9.7 | 24.4 / 9.9 | +234 |
| `/projections/stereographic definition` | 0.7 / 0.5 | 0.7 / 0.5 | +7 | 21.2 / 8.5 | 21.2 / 8.5 | +7 |
| `. createProjection` | 3.2 / 1.5 | 3.2 / 1.5 | +20 | 24.6 / 9.8 | 24.7 / 9.8 | +4 |
| `. matchZoom` | 1.7 / 0.9 | 1.5 / 0.8 | −78 | 1.6 / 0.9 | 1.3 / 0.8 | −78 |
| `. registerProjection` | 1.8 / 0.9 | 0.5 / 0.3 | −573 | 23.3 / 9.3 | 0.4 / 0.3 | −9013 |
| `. mollweideLabel` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `/projections/conic-equal-area register` | 2.1 / 1.0 | 3.4 / 1.7 | +633 | 24.1 / 9.7 | 24.4 / 9.9 | +228 |
| `/projections/transverse-mercator register` | 2.1 / 1.0 | 1.4 / 0.8 | −166 | 23.8 / 9.5 | 23.0 / 9.2 | −237 |
| `/data/points writeDelimited, writeKml, writeGpx` | 6.8 / 2.9 | 7.1 / 3.0 | +125 | 6.8 / 2.9 | 7.1 / 3.0 | +125 |
| `/data/points writeDelimited, writeKmlPoints, writeGpxWaypoints` | new | 5.4 / 2.4 | new | new | 5.4 / 2.4 | new |
| `/guides graticuleLabels` | 0.9 / 0.6 | 1.7 / 1.0 | +369 | 0.9 / 0.6 | 1.7 / 1.0 | +369 |
| `/guides triaxialDistortion, groundFrame` | new | 1.6 / 0.8 | new | new | 1.6 / 0.8 | new |
| `/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse` | new | 4.2 / 1.7 | new | new | 4.2 / 1.7 | new |
| `/overlays viewGeometry, setViewIdle, sliceIdle` | new | 36.9 / 14.6 | new | new | 48.1 / 18.9 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 30.2 / 12.3 | 32.0 / 13.0 | +710 | 46.0 / 18.2 | 47.8 / 18.9 | +658 |
| `/overlays drawRegions, frames: equirectangular` | 30.2 / 12.3 | 32.0 / 13.0 | +711 | 46.0 / 18.2 | 47.8 / 18.9 | +655 |
| `/overlays drawRegions, frames: all thirteen` | 33.6 / 13.5 | 35.4 / 14.2 | +727 | 49.1 / 19.3 | 50.9 / 19.9 | +671 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 34.8 / 13.7 | 36.8 / 14.5 | +807 | 45.9 / 18.1 | 48.0 / 18.8 | +762 |
| `/overlays viewGeometry, frames: equirectangular` | 34.7 / 13.7 | 36.8 / 14.5 | +800 | 45.9 / 18.1 | 47.9 / 18.8 | +766 |

Where the differences come from, one line of work at a time (the write-ups have each line's own table against
0.15.4):

- **The culling** (`viewGeometry` +0.8 kB gzip, `drawRegions` and `createRegionPainter` +0.7 kB; every import that
  judges views): +0.26 kB for the dispatch to frames that read their own bounds, the roll, `capChordFree` and the idle
  hooks (`docs/frames-more-0155.md`), then +0.55 kB for the fix of maps that turn or clip otherwise than they say
  (the stream check, transverse Mercator's formula on d3's hidden turn, `circleHolds`; `docs/frames-core-0155.md`).
  None of it is frame code: `tests/unit/frame-shaking-0155.spec.mjs` holds that these imports carry no conic or
  transverse reading.
- **`/overlays`** (+2.1 kB through `export *`) adds the four frames, `setViewIdle` and `sliceIdle`;
  `setViewIdle, sliceIdle` beside `viewGeometry` cost about 0.1 kB.
- **`/projections`** (+1.9 kB) and `registerExtendedProjections` (+1.0 kB) carry the four frames on their definitions
  and the 50 labels (`export *` only); `register()` of a map without a frame is about 0.5 kB smaller, since the
  registry is a module of its own (`docs/zoom-names-0155.md`). The conic entries carry the cone reading: +0.6 kB
  against 0.15.4 (+1.1 kB against the registry split alone); transverse Mercator's entry is still 0.17 kB smaller.
  `. registerProjection` alone no longer brings the core table (−0.6 kB, −9.0 kB with d3); `. createProjection`
  +20 B for the registry boundary.
- **`.`** (+0.8 kB through `export *`): the 50 labels; named imports carry only those they name.
- **`/geodesy`** (+1.5 kB) and **`/guides`** (+0.7 kB): the triaxial geodesics and `triaxialDistortion`,
  `groundFrame`; `graticuleLabels` (+0.37 kB) carries `measure`, paired spacing and the seam labels
  (`docs/writers-triaxial-0155.md`, `docs/edit-labels-0155.md`). `distortion`, `localFrame`, `scaleBar`,
  `tissotIndicatrices`, `Ellipsoid` and the other guides imported by name are unchanged.
- **`/data/points`** (+0.24 kB): the point writers and `quoteEntities`; the full writers grow by 125 B, the point
  writers alone are 0.42 kB gzip smaller than them, and the readers alone are unchanged.
- **`/editor`**, `/react/editor` (+0.13 kB): `pointerDown`'s result and the still click.

Azeroth's map chunk (`createProjection`, `drawRegions` and `viewGeometry`; `bun tools/perf/chunk-modules.mjs`,
rolldown, minified, d3 external; bytes minified / gzip): 0.15.4 45,999 / 17,891, 0.15.5 48,080 / 18,746
(+2,081 / +855); `viewGeometry` alone 33,985 / 13,226 → 36,033 / 14,024, `createProjection` 3,124 / 1,444 →
3,163 / 1,461.

## 0.15.3 and 0.15.4

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs` (and `--d3`, with d3-geo and
d3-geo-projection bundled as a site bundles them), bundled from 0.15.3 as installed from its release tarball
(`dajiaohuang-orbcraft-0.15.3.tgz`, 0fa567f) and from 0.15.4 (`bun run build:lib` at the release commit; the same
`dist` as the 0.15.4 tarball). kB minified / kB gzip; the difference is 0.15.4 − 0.15.3 in gzip bytes; rows within 3
bytes both ways are left out, and every other entry is the same size. The probes `. equalEarthName … robinsonName
(six names)`, `. mollweideName`, `/projections/conic-conformal register` and `/projections/stereographic definition`
are new in this release's tool, and measured on 0.15.3 as well.

| Entry or import | 0.15.3 | 0.15.4 | Δ gzip, bytes | `--d3`: 0.15.3 | `--d3`: 0.15.4 | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 22.2 / 8.1 | 24.3 / 9.0 | +858 | 44.6 / 16.8 | 46.7 / 17.7 | +861 |
| `./react` | 78.2 / 33.9 | 78.2 / 33.9 | −8 | 105.5 / 44.1 | 105.5 / 44.1 | +12 |
| `./react/editor` | 20.2 / 7.2 | 20.2 / 7.2 | +4 | 33.9 / 12.2 | 33.9 / 12.2 | +7 |
| `./terrain` | 69.6 / 31.3 | 69.6 / 31.3 | −6 | 91.1 / 39.7 | 91.0 / 39.7 | −14 |
| `./three` | 36.5 / 13.8 | 36.5 / 13.8 | +5 | 48.7 / 18.5 | 48.7 / 18.5 | +6 |
| `./data/points` | 9.4 / 3.8 | 17.5 / 6.6 | +2826 | 9.4 / 3.8 | 17.5 / 6.6 | +2826 |
| `./view` | 11.0 / 4.6 | 10.9 / 4.6 | ±0 | 35.9 / 14.0 | 35.8 / 14.0 | +5 |
| `./overlays` | 87.8 / 34.8 | 90.1 / 35.8 | +947 | 107.8 / 42.1 | 110.0 / 43.1 | +919 |
| `./canvas` | 5.5 / 2.5 | 5.5 / 2.5 | +10 | 22.8 / 8.8 | 22.8 / 8.8 | +8 |
| `./three/react` | 27.1 / 10.6 | 27.1 / 10.6 | +10 | 39.3 / 15.3 | 39.3 / 15.3 | −13 |
| `./editor` | 29.5 / 10.7 | 29.5 / 10.8 | +5 | 43.1 / 15.7 | 43.1 / 15.7 | +6 |
| `./projections` | 20.3 / 6.1 | 29.5 / 7.8 | +1665 | 53.2 / 19.2 | 62.2 / 20.9 | +1697 |
| `./guides` | 6.5 / 2.9 | 9.2 / 4.0 | +1106 | 18.4 / 7.6 | 21.1 / 8.7 | +1108 |
| `./bundler` | 8.0 / 3.1 | 9.2 / 3.6 | +448 | 8.0 / 3.1 | 9.2 / 3.6 | +448 |
| `. createProjection, normalizeCamera, invertPoint` | 3.8 / 1.7 | 3.7 / 1.7 | −5 | 25.2 / 10.0 | 25.2 / 10.0 | −5 |
| `. normalizeCamera, invertPoint` | 1.2 / 0.6 | 1.2 / 0.7 | +15 | 1.0 / 0.6 | 1.1 / 0.6 | +12 |
| `/projections measureUnitBounds` | 1.0 / 0.6 | 1.0 / 0.6 | +9 | 0.9 / 0.5 | 0.9 / 0.5 | +9 |
| `/overlays drawRegions` | 29.8 / 12.1 | 30.1 / 12.2 | +125 | 45.6 / 18.0 | 45.9 / 18.1 | +141 |
| `/overlays viewGeometry` | 33.2 / 13.0 | 34.6 / 13.7 | +644 | 44.3 / 17.4 | 45.8 / 18.0 | +644 |
| `/overlays createRegionPainter` | 55.9 / 22.7 | 56.2 / 22.8 | +128 | 71.9 / 28.5 | 72.2 / 28.7 | +135 |
| `/view mountMapView` | 8.4 / 3.6 | 8.3 / 3.6 | −2 | 29.8 / 11.9 | 29.7 / 11.9 | −5 |
| `/editor VectorEditor` | 19.8 / 7.1 | 19.8 / 7.1 | +5 | 33.5 / 12.1 | 33.5 / 12.1 | +5 |
| `. projectionNames` | 6.0 / 1.5 | 6.2 / 1.7 | +195 | 6.0 / 1.5 | 6.2 / 1.7 | +195 |
| `. equalEarthName … robinsonName (six names)` | new | 0.8 / 0.4 | new | new | 0.8 / 0.4 | new |
| `. mollweideName` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `. fitZoom` | 1.4 / 0.7 | 1.4 / 0.7 | +22 | 1.2 / 0.7 | 1.3 / 0.7 | +24 |
| `/projections registerExtendedProjections` | 12.4 / 4.6 | 18.1 / 5.3 | +678 | 45.3 / 17.7 | 50.8 / 18.4 | +749 |
| `/projections/azimuthal-equal-area register` | 3.7 / 1.8 | 2.5 / 1.2 | −543 | 25.1 / 10.1 | 24.0 / 9.6 | −474 |
| `/projections/mollweide register` | 3.4 / 1.6 | 2.4 / 1.2 | −468 | 25.4 / 10.2 | 24.4 / 9.7 | −419 |
| `/projections/conic-conformal register` | 3.2 / 1.5 | 2.2 / 1.1 | −474 | 25.2 / 10.1 | 24.1 / 9.7 | −415 |
| `/projections/stereographic definition` | 1.8 / 1.1 | 0.7 / 0.5 | −606 | 22.2 / 9.0 | 21.2 / 8.5 | −472 |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 30.0 / 12.2 | 30.2 / 12.3 | +139 | 45.8 / 18.1 | 46.0 / 18.2 | +135 |
| `/overlays drawRegions, frames: equirectangular` | 29.9 / 12.2 | 30.2 / 12.3 | +142 | 45.8 / 18.1 | 46.0 / 18.2 | +139 |
| `/overlays drawRegions, frames: all thirteen` | 32.6 / 13.4 | 33.6 / 13.5 | +114 | 48.2 / 19.1 | 49.1 / 19.3 | +142 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 33.3 / 13.1 | 34.8 / 13.7 | +641 | 44.5 / 17.5 | 45.9 / 18.1 | +633 |
| `/overlays viewGeometry, frames: equirectangular` | 33.3 / 13.1 | 34.7 / 13.7 | +638 | 44.5 / 17.4 | 45.9 / 18.1 | +625 |
| `/overlays viewGeometry, frames: all thirteen` | 36.0 / 14.3 | 38.2 / 15.0 | +644 | 46.9 / 18.6 | 49.0 / 19.2 | +614 |

Where the differences come from, one line of work at a time:

- **`/data/points`** (+2.8 kB gzip through `export *`) carries the five writers (`docs/misc-apis.md`); a page that
  imports only the readers loads the same bytes as 0.15.3.
- **`/guides`** (+1.1 kB) carries `triaxialEllipsoid` and `minSpacingPx`; `nightHemisphere`, `terminator`,
  `solarAltitude` and `scaleBar` imported by name grow by 43–64 B, and the ellipsoid's code (1.0 kB) is loaded only
  with `triaxialEllipsoid`.
- **`.`** (+0.9 kB through `export *`) exports the 50 name constants and `matchZoom`; named imports carry neither
  (`. createProjection, normalizeCamera, invertPoint` −5 B). Under Bun each constant is named in
  `. projectionNames` (+195 B); Rolldown writes the table as 0.15.3 did.
- **`/projections`** (+1.7 kB) and `registerExtendedProjections` (+0.7 kB) carry 180 numbers of bounds and four copies
  of the azimuthal inverse instead of the measuring code, besides the names, `matchZoom` and `winkelTripelFrame`.
  Each `/projections/<id>` entry imports nothing else of `/projections`: 0.5–0.6 kB gzip less alone, and one chunk
  in a site (`docs/names-chunks.md`).
- **`/overlays`** (+0.9 kB) and `viewGeometry` (+0.6 kB): the culling has 0.9 kB minified less code for the same
  work, then gains the monotone shape (+1.2 kB minified, +0.43 kB gzip, in every bundle of the culling) and the idle
  preparation of `viewGeometry` (+1.0 kB, +0.44 kB) (`docs/frames-0154.md`); `/overlays` also carries
  `featurePaths`, `warmFeaturePaths` and `ViewRaster.prepare` (+0.2 kB). `drawRegions` and `createRegionPainter`,
  which take the shape but not the idle preparation, grow by 0.1 kB.
- **`/bundler`** (+0.4 kB, build time only) carries `minPartSize`, `isSplitPart`, `splitSource`, the hook filters
  and the cache.

Azeroth's map chunk (`createProjection`, `drawRegions` and `viewGeometry`; `bun tools/perf/chunk-modules.mjs`,
rolldown, minified; bytes minified / gzip):

| Import set | 0.15.2 | 0.15.3 | 0.15.4 | Δ vs 0.15.3 |
| --- | ---: | ---: | ---: | ---: |
| Azeroth's map chunk, d3 external | 41,261 / 16,130 | 44,633 / 17,264 | 45,999 / 17,891 | +1,366 / +627 |
| Azeroth's map chunk, d3 bundled | 63,998 / 24,593 | 67,312 / 25,692 | 68,683 / 26,325 | +1,371 / +633 |

### The lines of work measured on their branches

Before the merge, each branch measured itself against 0.15.3. These rows are those of the branch alone, and the
table above supersedes them.

**Names by id, one chunk for each projection** (`docs/names-chunks.md`), the entries and probes of
`bun tools/perf/entry-sizes.mjs` (and `--d3`); kB minified / kB gzip:

| Entry or import | 0.15.3 | branch | Δ gzip, bytes | `--d3`: 0.15.3 | `--d3`: branch | Δ gzip, bytes |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `.` | 22.2 / 8.1 | 23.6 / 8.7 | +617 | 44.6 / 16.8 | 46.0 / 17.4 | +603 |
| `./projections` | 20.3 / 6.1 | 28.2 / 7.2 | +1127 | 53.2 / 19.2 | 60.9 / 20.4 | +1174 |
| `./bundler` | 8.0 / 3.1 | 9.2 / 3.6 | +448 | 8.0 / 3.1 | 9.2 / 3.6 | +448 |
| `. projectionNames` | 6.0 / 1.5 | 6.2 / 1.7 | +195 | 6.0 / 1.5 | 6.2 / 1.7 | +195 |
| `. equalEarthName … robinsonName (six names)` | new | 0.8 / 0.4 | new | new | 0.8 / 0.4 | new |
| `. mollweideName` | new | 0.1 / 0.1 | new | new | 0.1 / 0.1 | new |
| `/projections registerExtendedProjections` | 12.4 / 4.6 | 17.9 / 5.2 | +591 | 45.3 / 17.7 | 50.6 / 18.3 | +651 |
| `/projections/azimuthal-equal-area register` | 3.7 / 1.8 | 2.6 / 1.2 | −540 | 25.1 / 10.1 | 24.0 / 9.6 | −473 |
| `/projections/mollweide register` | 3.4 / 1.6 | 2.5 / 1.2 | −471 | 25.4 / 10.2 | 24.4 / 9.7 | −416 |
| `/projections/conic-conformal register` | 3.2 / 1.5 | 2.2 / 1.1 | −468 | 25.2 / 10.1 | 24.2 / 9.7 | −410 |
| `/projections/stereographic definition` | 1.8 / 1.1 | 0.7 / 0.5 | −606 | 22.2 / 9.0 | 21.2 / 8.5 | −472 |
| `/overlays drawRegions, frames: all thirteen` | 32.6 / 13.4 | 33.4 / 13.3 | −22 | 48.2 / 19.1 | 48.9 / 19.2 | +19 |

**The culling made smaller** (`docs/frames-0154.md`), `bun tools/perf/entry-sizes.mjs`, d3 external, at the branch's
commit before the monotone shape and the idle preparation were added (bytes minified / gzip):

| Entry or import | 0.15.3 | this branch | Δ |
| --- | ---: | ---: | ---: |
| `./overlays` | 87,790 / 34,844 | 86,949 / 34,620 | −841 / −224 |
| `/overlays drawRegions` | 29,791 / 12,103 | 29,074 / 11,895 | −717 / −208 |
| `/overlays viewGeometry` | 33,168 / 13,015 | 32,330 / 12,782 | −838 / −233 |
| `/overlays createRegionPainter` | 55,948 / 22,688 | 55,227 / 22,476 | −721 / −212 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 33,348 / 13,094 | 32,480 / 12,871 | −868 / −223 |
| `/overlays viewGeometry, frames: all thirteen` | 36,013 / 14,311 | 35,094 / 14,073 | −919 / −238 |
| `. createProjection, normalizeCamera, invertPoint` | 3,768 / 1,726 | 3,679 / 1,710 | −89 / −16 |

## 0.15.2 and 0.15.3

Every entry of `package.json` and the probes of `bun tools/perf/entry-sizes.mjs`, bundled from
0.15.2 as installed from its release tarball (`dajiaohuang-orbcraft-0.15.2.tgz`, built at 25a56b3)
and from 0.15.3 (next at f420a0d, `bun run build:lib`; the same bytes as the installed 0.15.3
tarball). kB minified / kB gzip; the difference is 0.15.3 − 0.15.2 in gzip bytes; rows within 3
bytes are left out, and every other entry is the same size. The sections below take the four lines
of work one at a time.

d3 and every other dependency external:

| Entry or import | 0.15.2 | 0.15.3 | Δ gzip, bytes |
| --- | ---: | ---: | ---: |
| `.` | 14.5 / 6.1 | 22.2 / 8.1 | +2003 |
| `./react` | 77.7 / 33.8 | 78.2 / 33.9 | +166 |
| `./react/editor` | 17.3 / 6.2 | 20.2 / 7.2 | +967 |
| `./terrain` | 69.1 / 31.2 | 69.6 / 31.3 | +180 |
| `./view` | 10.5 / 4.4 | 11.0 / 4.6 | +156 |
| `./overlays` | 84.5 / 33.7 | 87.8 / 34.8 | +1101 |
| `./editor` | 26.3 / 9.7 | 29.5 / 10.7 | +1025 |
| `./projections` | 8.1 / 3.2 | 20.3 / 6.1 | +2938 |
| `./bundler` | new | 8.0 / 3.1 | new |
| `. createProjection, normalizeCamera, invertPoint` | 3.3 / 1.6 | 3.8 / 1.7 | +164 |
| `/projections measureUnitBounds` | 1.9 / 1.0 | 1.0 / 0.6 | −378 |
| `/overlays drawRegions` | 28.8 / 11.9 | 29.8 / 12.1 | +204 |
| `/overlays viewGeometry` | 29.9 / 12.0 | 33.2 / 13.0 | +1032 |
| `/overlays createRegionPainter` | 55.0 / 22.5 | 55.9 / 22.7 | +193 |
| `/view mountMapView` | 7.9 / 3.4 | 8.4 / 3.6 | +154 |
| `/editor createEditState, execute, undo, redo` | 7.4 / 2.7 | 7.8 / 2.8 | +162 |
| `/editor VectorEditor` | 17.0 / 6.1 | 19.8 / 7.1 | +944 |
| `. projectionNames` | new | 6.0 / 1.5 | new |
| `. fitZoom` | new | 1.4 / 0.7 | new |
| `/projections registerExtendedProjections` | 7.8 / 3.1 | 12.4 / 4.6 | +1590 |
| `/projections/azimuthal-equal-area register` | new | 3.7 / 1.8 | new |
| `/projections/mollweide register` | new | 3.4 / 1.6 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 28.8 / 11.9 | 30.0 / 12.2 | +273 |
| `/overlays drawRegions, frames: equirectangular` | 28.8 / 11.9 | 29.9 / 12.2 | +262 |
| `/overlays drawRegions, frames: all thirteen` | 28.8 / 11.9 | 32.6 / 13.4 | +1465 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 29.9 / 12.0 | 33.3 / 13.1 | +1111 |
| `/overlays viewGeometry, frames: equirectangular` | 29.9 / 12.0 | 33.3 / 13.1 | +1109 |
| `/overlays viewGeometry, frames: all thirteen` | 29.9 / 12.0 | 36.0 / 14.3 | +2328 |

d3-geo and d3-geo-projection bundled as a site bundles them (`--d3`):

| Entry or import | 0.15.2 | 0.15.3 | Δ gzip, bytes |
| --- | ---: | ---: | ---: |
| `.` | 37.0 / 14.8 | 44.6 / 16.8 | +2012 |
| `./react` | 105.2 / 44.0 | 105.5 / 44.1 | +125 |
| `./react/editor` | 31.0 / 11.3 | 33.9 / 12.2 | +968 |
| `./terrain` | 90.7 / 39.6 | 91.1 / 39.7 | +125 |
| `./view` | 35.5 / 13.9 | 35.9 / 14.0 | +110 |
| `./overlays` | 104.4 / 41.0 | 107.8 / 42.1 | +1180 |
| `./three/react` | 39.3 / 15.4 | 39.3 / 15.3 | −18 |
| `./editor` | 39.9 / 14.7 | 43.1 / 15.7 | +1031 |
| `./projections` | 42.6 / 16.5 | 53.2 / 19.2 | +2642 |
| `./bundler` | new | 8.0 / 3.1 | new |
| `. createProjection, normalizeCamera, invertPoint` | 24.9 / 9.9 | 25.2 / 10.0 | +112 |
| `/overlays drawRegions` | 44.6 / 17.7 | 45.6 / 18.0 | +257 |
| `/overlays viewGeometry` | 40.9 / 16.3 | 44.3 / 17.4 | +1085 |
| `/overlays createRegionPainter` | 70.9 / 28.3 | 71.9 / 28.5 | +252 |
| `/view mountMapView` | 29.5 / 11.8 | 29.8 / 11.9 | +108 |
| `/editor createEditState, execute, undo, redo` | 19.4 / 7.3 | 19.8 / 7.4 | +143 |
| `/editor VectorEditor` | 30.6 / 11.1 | 33.5 / 12.1 | +950 |
| `. projectionNames` | new | 6.0 / 1.5 | new |
| `. fitZoom` | new | 1.2 / 0.7 | new |
| `/projections registerExtendedProjections` | 42.2 / 16.4 | 45.3 / 17.7 | +1279 |
| `/projections/azimuthal-equal-area register` | new | 25.1 / 10.1 | new |
| `/projections/mollweide register` | new | 25.4 / 10.2 | new |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 44.6 / 17.7 | 45.8 / 18.1 | +341 |
| `/overlays drawRegions, frames: equirectangular` | 44.6 / 17.7 | 45.8 / 18.1 | +327 |
| `/overlays drawRegions, frames: all thirteen` | 44.6 / 17.7 | 48.2 / 19.1 | +1401 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 40.9 / 16.3 | 44.5 / 17.5 | +1166 |
| `/overlays viewGeometry, frames: equirectangular` | 40.9 / 16.3 | 44.5 / 17.4 | +1162 |
| `/overlays viewGeometry, frames: all thirteen` | 40.9 / 16.3 | 46.9 / 18.6 | +2301 |

- `.` grows by `projectionNames` (1.5 kB gzip) and `fitZoom`, which `export *` takes; a site that
  imports names carries neither (section "0.15.2, next and the editor and projection APIs merged").
- `/overlays`, `viewGeometry` and the frame probes carry the tables of `beyondFrame` and the share
  of the sphere a view shows (`docs/view-cost.md`), about +1.5 kB gzip on `viewGeometry` and +0.7 kB
  on `drawRegions` and `createRegionPainter`; the split of the frames takes about 0.5 kB off each
  where a site registers the frames of the maps it draws (`docs/cull-split.md`).
- `/editor` and `/react/editor` carry the plane surface, click adding and hover (`docs/editor-api.md`).
- `/projections` carries the eight frames, `projectionNames` and `fitZoom`; `measureUnitBounds`
  alone no longer carries the definitions.
- `/bundler` is new and runs at build time only.

## 0.15.2, next and the editor and projection APIs merged

The split frames (`docs/cull-split.md`, next at 54d1110) and the editor and projection APIs
(`docs/editor-api.md`, `t3/editor-projection-apis` at f2814ba) merged, with the eight catalogue frames
moved into the definitions of `/projections/<id>`. Measured with `bun tools/perf/entry-sizes.mjs
<package root>` (and `--d3`) on 0.15.2 (25a56b3), next (54d1110) and the merge, each `bun run
build:lib`. kB minified / kB gzip; the differences are the merge's, in gzip bytes. Rows within 3
bytes of both columns are left out.

d3 and every other dependency external:

| Entry or import | 0.15.2 | next (split frames) | merged | Δ gzip vs 0.15.2 | Δ gzip vs next |
| --- | ---: | ---: | ---: | ---: | ---: |
| `.` | 14.5 / 6.1 | 15.2 / 6.3 | 22.2 / 8.1 | +2003 | +1774 |
| `./react` | 77.7 / 33.8 | 78.2 / 33.9 | 78.2 / 33.9 | +166 | +1 |
| `./react/editor` | 17.3 / 6.2 | 17.3 / 6.3 | 20.2 / 7.2 | +967 | +961 |
| `./terrain` | 69.1 / 31.2 | 69.6 / 31.4 | 69.6 / 31.3 | +180 | −1 |
| `./view` | 10.5 / 4.4 | 11.0 / 4.6 | 11.0 / 4.6 | +156 | +0 |
| `./overlays` | 84.5 / 33.7 | 83.4 / 33.2 | 83.4 / 33.2 | −514 | −5 |
| `./editor` | 26.3 / 9.7 | 26.3 / 9.7 | 29.5 / 10.7 | +1025 | +1025 |
| `./projections` | 8.1 / 3.2 | 10.8 / 4.3 | 20.3 / 6.1 | +2938 | +1852 |
| `. createProjection, normalizeCamera, invertPoint` | 3.3 / 1.6 | 3.8 / 1.7 | 3.8 / 1.7 | +164 | +1 |
| `/projections measureUnitBounds` | 1.9 / 1.0 | 1.9 / 1.0 | 1.0 / 0.6 | −378 | −377 |
| `/overlays drawRegions` | 28.8 / 11.9 | 27.8 / 11.4 | 27.8 / 11.4 | −523 | +0 |
| `/overlays viewGeometry` | 29.9 / 12.0 | 28.8 / 11.5 | 28.8 / 11.5 | −516 | +0 |
| `/overlays createRegionPainter` | 55.0 / 22.5 | 53.9 / 22.0 | 53.9 / 22.0 | −507 | +0 |
| `/view mountMapView` | 7.9 / 3.4 | 8.4 / 3.6 | 8.4 / 3.6 | +154 | −1 |
| `/editor createEditState, execute, undo, redo` | 7.4 / 2.7 | 7.4 / 2.7 | 7.8 / 2.8 | +162 | +162 |
| `/editor VectorEditor` | 17.0 / 6.1 | 17.0 / 6.1 | 19.8 / 7.1 | +944 | +944 |
| `. projectionNames` | new | new | 6.0 / 1.5 |  |  |
| `. fitZoom` | new | new | 1.4 / 0.7 |  |  |
| `/projections registerExtendedProjections` | 7.8 / 3.1 | 10.0 / 4.0 | 12.4 / 4.6 | +1590 | +633 |
| `/projections/azimuthal-equal-area register` | new | new | 3.7 / 1.8 |  |  |
| `/projections/mollweide register` | new | new | 3.4 / 1.6 |  |  |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 28.8 / 11.9 | 27.9 / 11.5 | 27.9 / 11.5 | −443 | +0 |
| `/overlays drawRegions, frames: equirectangular` | 28.8 / 11.9 | 27.9 / 11.4 | 27.9 / 11.4 | −453 | +1 |
| `/overlays drawRegions, frames: all thirteen` | 28.8 / 11.9 | 30.7 / 12.7 | 30.6 / 12.7 | +752 | −12 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 29.9 / 12.0 | 29.0 / 11.5 | 29.0 / 11.5 | −443 | +1 |
| `/overlays viewGeometry, frames: equirectangular` | 29.9 / 12.0 | 28.9 / 11.5 | 28.9 / 11.5 | −449 | +2 |
| `/overlays viewGeometry, frames: all thirteen` | 29.9 / 12.0 | 31.8 / 12.8 | 31.6 / 12.7 | +760 | −7 |

d3-geo and d3-geo-projection bundled as a site bundles them (`--d3`):

| Entry or import | 0.15.2 | next (split frames) | merged | Δ gzip vs 0.15.2 | Δ gzip vs next |
| --- | ---: | ---: | ---: | ---: | ---: |
| `.` | 37.0 / 14.8 | 37.6 / 15.0 | 44.6 / 16.8 | +2012 | +1832 |
| `./react` | 105.2 / 44.0 | 105.5 / 44.1 | 105.5 / 44.1 | +125 | +0 |
| `./react/editor` | 31.0 / 11.3 | 31.0 / 11.3 | 33.9 / 12.2 | +968 | +967 |
| `./terrain` | 90.7 / 39.6 | 91.1 / 39.7 | 91.1 / 39.7 | +125 | +0 |
| `./view` | 35.5 / 13.9 | 35.9 / 14.0 | 35.9 / 14.0 | +110 | −2 |
| `./overlays` | 104.4 / 41.0 | 103.4 / 40.5 | 103.4 / 40.5 | −471 | +0 |
| `./three/react` | 39.3 / 15.4 | 39.3 / 15.3 | 39.3 / 15.3 | −18 | +0 |
| `./editor` | 39.9 / 14.7 | 39.9 / 14.7 | 43.1 / 15.7 | +1031 | +1030 |
| `./projections` | 42.6 / 16.5 | 45.0 / 17.4 | 53.2 / 19.2 | +2642 | +1756 |
| `. createProjection, normalizeCamera, invertPoint` | 24.9 / 9.9 | 25.2 / 10.0 | 25.2 / 10.0 | +112 | +0 |
| `/overlays drawRegions` | 44.6 / 17.7 | 43.6 / 17.3 | 43.6 / 17.3 | −452 | +0 |
| `/overlays viewGeometry` | 40.9 / 16.3 | 39.9 / 15.8 | 39.9 / 15.8 | −452 | +0 |
| `/overlays createRegionPainter` | 70.9 / 28.3 | 69.9 / 27.8 | 69.9 / 27.8 | −431 | +0 |
| `/view mountMapView` | 29.5 / 11.8 | 29.8 / 11.9 | 29.8 / 11.9 | +108 | +0 |
| `/editor createEditState, execute, undo, redo` | 19.4 / 7.3 | 19.4 / 7.3 | 19.8 / 7.4 | +143 | +143 |
| `/editor VectorEditor` | 30.6 / 11.1 | 30.6 / 11.1 | 33.5 / 12.1 | +950 | +952 |
| `. projectionNames` | new | new | 6.0 / 1.5 |  |  |
| `. fitZoom` | new | new | 1.2 / 0.7 |  |  |
| `/projections registerExtendedProjections` | 42.2 / 16.4 | 44.2 / 17.2 | 45.3 / 17.7 | +1279 | +531 |
| `/projections/azimuthal-equal-area register` | new | new | 25.1 / 10.1 |  |  |
| `/projections/mollweide register` | new | new | 25.4 / 10.2 |  |  |
| `/overlays drawRegions, frames: Equal Earth + orthographic` | 44.6 / 17.7 | 43.7 / 17.3 | 43.7 / 17.3 | −385 | +0 |
| `/overlays drawRegions, frames: equirectangular` | 44.6 / 17.7 | 43.7 / 17.3 | 43.7 / 17.3 | −399 | +0 |
| `/overlays drawRegions, frames: all thirteen` | 44.6 / 17.7 | 45.5 / 18.1 | 46.2 / 18.4 | +682 | +278 |
| `/overlays viewGeometry, frames: Equal Earth + orthographic` | 40.9 / 16.3 | 40.1 / 15.9 | 40.1 / 15.9 | −377 | +0 |
| `/overlays viewGeometry, frames: equirectangular` | 40.9 / 16.3 | 40.1 / 15.9 | 40.1 / 15.9 | −394 | +0 |
| `/overlays viewGeometry, frames: all thirteen` | 40.9 / 16.3 | 41.8 / 16.7 | 42.6 / 17.0 | +694 | +291 |

- `.` grows by `projectionNames` (1.5 kB gzip) and `fitZoom`, which `export *` takes. A site that
  imports names does not carry them: under Vite 8 with d3 bundled, `createProjection, wrapSigned,
  normalizeCamera, invertPoint` from `.` is 31,220 / 10,295 bytes (0.15.2 31,210 / 10,243, next
  31,664 / 10,388) and holds none of the names; `import * as orbcraft` using `createProjection` only
  is 30,430 / 10,038 and holds none either; `createProjection, projectionNames` is 37,517 / 11,400.
- The frames of the four azimuthal maps are the raw functions the catalogue draws them with
  (`src/projections/azimuthal.ts`), not d3-geo's, so that a lazy `/projections/<id>` takes none of
  d3's azimuthal code into the importer. A bundle that registers all thirteen frames and bundles d3
  carries those four formulas beside d3's own azimuthal helpers: +278 bytes for `drawRegions`, +291
  for `viewGeometry` against next. With d3 external the same bundle is 7 to 12 bytes smaller, since
  the frames no longer come with the names of every d3-geo-projection import of `/projections`.
- `/projections/<id>` entries carry their frame: `azimuthal-equal-area` grows from 1.6 to 1.8 kB
  gzip and `mollweide` from 1.3 to 1.6 (the formula and `core/frames.js`, which createProjection
  registers in), and under Vite a map page that loads two azimuthal maps later still adds at most
  200 bytes to its first chunk (`tests/unit/projection-apis.spec.mjs`).

## 0.15.2 and the split frames

What a site's chunks loaded on demand put into its first chunk (d3-geo and d3-array are one file
each) is measured in `docs/bundling.md`, with the configuration that keeps it out (`/bundler`).

The formulas by which the view culling knows a map, registered one map at a time
(`docs/cull-split.md`), measured on 0.15.2 (its `dist`, built at 25a56b3) and on the branch
`t3/split-projection-frames` (`bun run build:lib`) with `bun tools/perf/entry-sizes.mjs <package root>`
as in the sections below, and again with `--d3`, which bundles d3-geo and d3-geo-projection as a
site bundles them. The frame probes import `drawRegions` or `viewGeometry` from `/overlays` and
register the frames of some maps (`registerProjectionFrame`, the core frames from `.` and the
others from `/projections`); 0.15.2 has nothing to register and carries all thirteen formulas, so
its column is the function alone. Bytes minified / gzip; the difference is in gzip bytes.

| Import | 0.15.2 | split | Δ gzip | 0.15.2, d3 bundled | split, d3 bundled | Δ gzip |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `drawRegions`, frames: Equal Earth + orthographic | 28,847 / 11,899 | 27,939 / 11,456 | −443 | 44,572 / 17,732 | 43,749 / 17,347 | −385 |
| `drawRegions`, frames: equirectangular | 28,847 / 11,899 | 27,902 / 11,445 | −454 | 44,572 / 17,732 | 43,712 / 17,333 | −399 |
| `drawRegions`, frames: all thirteen | 28,847 / 11,899 | 30,709 / 12,663 | +764 | 44,572 / 17,732 | 45,451 / 18,136 | +404 |
| `viewGeometry`, frames: Equal Earth + orthographic | 29,899 / 11,983 | 28,987 / 11,539 | −444 | 40,945 / 16,286 | 40,122 / 15,909 | −377 |
| `viewGeometry`, frames: equirectangular | 29,899 / 11,983 | 28,950 / 11,532 | −451 | 40,945 / 16,286 | 40,085 / 15,892 | −394 |
| `viewGeometry`, frames: all thirteen | 29,899 / 11,983 | 31,759 / 12,750 | +767 | 40,945 / 16,286 | 41,822 / 16,689 | +403 |
| `drawRegions`, no frame | 28,847 / 11,899 | 27,759 / 11,376 | −523 | 44,572 / 17,732 | 43,569 / 17,280 | −452 |
| `.` createProjection, `/overlays` drawRegions, viewGeometry (as Azeroth imports them) | 41,421 / 16,577 | 40,676 / 16,156 | −421 | 66,202 / 25,825 | 65,547 / 25,463 | −362 |

With d3 external, an import of the frames from `/projections` keeps the names of every
d3-geo-projection import of that entry (Bun leaves an unused import of an external module in
place), which is most of the +764 of all thirteen; with d3 bundled the cost of registering all
thirteen is the thirteen frame objects, the registry and the call, +404. The formulas themselves
were about 1.0 kB minified, 0.45 kB gzip of `drawRegions` with d3 bundled; the rest of the growth
of `/overlays` since 0.14.4 is the culling, not the formulas.

Entries that change (d3 external; with d3 bundled in brackets):

| Entry or import | 0.15.2 | split | Δ gzip | Why |
| --- | ---: | ---: | ---: | --- |
| `.` | 14,474 / 6,097 | 15,213 / 6,326 | +229 (+180) | the five core frames, the registry |
| `./projections` | 8,147 / 3,184 | 10,811 / 4,270 | +1,086 (+886) | the eight catalogue frames, with the four formulas written here |
| `./overlays` | 84,505 / 33,743 | 83,413 / 33,234 | −509 (−471) | no formula |
| `./react` | 77,717 / 33,770 | 78,222 / 33,935 | +165 (+125) | createProjection registers the frame of its map |
| `./terrain` | 69,140 / 31,169 | 69,648 / 31,350 | +181 (+125) | the same |
| `./view` | 10,478 / 4,410 | 10,985 / 4,566 | +156 (+112) | the same |
| `.` createProjection, normalizeCamera, invertPoint | 3,273 / 1,562 | 3,768 / 1,725 | +163 (+112) | the same |
| `/view` mountMapView | 7,910 / 3,417 | 8,415 / 3,572 | +155 (+108) | the same |
| `/overlays` viewGeometry | 29,899 / 11,983 | 28,809 / 11,467 | −516 (−452) | no formula |
| `/overlays` createRegionPainter | 54,994 / 22,495 | 53,902 / 21,988 | −507 (−431) | no formula |

Every other entry and import is the same size to the byte. `tests/unit/frame-split.spec.mjs`
bundles `drawRegions` with the Equal Earth and orthographic frames and fails if another formula
comes with it.

## 0.15.2 and the editor and projection APIs

The entries and probes as in the section below, from 0.15.2 (25a56b3) and from the branch
`t3/editor-projection-apis` with the editor and projection APIs of `docs/editor-api.md` (a4ca20a), with `bun tools/perf/entry-sizes.mjs <package root>`: d3 and every other
dependency external, kB minified / kB gzip, the difference in gzip bytes. The probes `/editor VectorEditor`,
`. projectionNames`, `. fitZoom`, `/projections registerExtendedProjections` and two of the 45 entries
`/projections/<id>` were added to the tool; the pattern export `./projections/*` itself is measured through them.

| Entry or import | 0.15.2 | editor branch | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `.` | 14.5 / 6.1 | 21.5 / 7.9 | +1773 | `projectionNames` (the data, 1.5 kB gzip) and `fitZoom`; `export *` takes both |
| `./projections` | 8.1 / 3.2 | 17.7 / 5.0 | +1828 | the same re-exported, and the four azimuthal maps written on `geoProjection` (d3's code before, external here) |
| `./editor` | 26.3 / 9.7 | 29.5 / 10.7 | +1027 | the plane, click to add, hover notifications |
| `./react/editor` | 17.3 / 6.2 | 20.2 / 7.2 | +967 | the same, through `VectorEditor` |
| `/editor VectorEditor` | 17.0 / 6.1 | 19.8 / 7.1 | +943 | the same |
| `/editor createEditState, execute, undo, redo` | 7.4 / 2.7 | 7.8 / 2.8 | +162 | the surface of a state: translation, plane winding, straight segments |
| `/projections registerExtendedProjections` | 7.8 / 3.1 | 10.2 / 3.7 | +627 | the azimuthal maps' own code (d3's before), one module a definition |
| `/projections measureUnitBounds` | 1.9 / 1.0 | 1.0 / 0.6 | −378 | its own module, without the catalogue's names |
| `. projectionNames` | new | 6.0 / 1.5 | | the data |
| `. fitZoom` | new | 1.4 / 0.7 | | extents of the core five as numbers, the registry |
| `/projections/azimuthal-equal-area register` | new | 3.1 / 1.6 | | the definition, the shared `define` module, the registry |
| `/projections/mollweide register` | new | 2.7 / 1.3 | | the same, d3-geo-projection external |

Every other entry and import is within 3 bytes.

With d3 bundled, as an application bundles it (`tools/perf/lazy-projections.mjs`, Vite 8.3.6, gzip / brotli
bytes): a map page that loads the two azimuthal maps later gains 841 / 761 bytes on its first screen with
`registerExtendedProjections` in 0.15.2, 721 / 654 now, and 133 / 154 with the entries `/projections/<id>`, whose
lazy chunks are 1,234 / 1,108 bytes against the catalogue's 7,202 / 6,273 (`docs/editor-api.md`).

### d3-geo functions of lazy chunks land on the first screen under Vite

What follows is the state of 0.15.2. Since 0.15.3 `splitModules()` (`/bundler`, `docs/bundling.md`) splits d3-geo,
d3-array and d3-geo-projection into parts so that the functions only a lazy chunk uses stay out of the first one, and
since 0.15.6 `copySharedChunks()` puts the small chunks shared by maps loaded on demand into each map (in 0.15.9
every map is one request). The copy of d3-geo described below is no longer needed; `manualChunks` for d3 remains
only a choice for caching (it moves d3 to the first screen).

d3-geo is published as one module (`dist/d3-geo.mjs`). Rollup and Rolldown put a module in one chunk, and every
binding that any chunk takes from it is emitted there. A page that draws a map on its first screen holds d3-geo in its
first chunk; when it later imports `/projections` or `/editor` lazily, the d3-geo functions only those use
(d3's conic and transverse projections, `projectionMutator` and the raw functions of d3-geo-projection's parents;
`VectorEditor`'s `geoContains` and `geoArea` and what they need) are emitted in the first chunk too. The
lazy chunk then imports them from it.

Measured with `bun tools/perf/lazy-projections.mjs` on the page above (first screen = main chunk and what it imports
statically; gzip / brotli bytes):

| Lazy import | First screen grows by | Lazy chunks |
| --- | ---: | ---: |
| `/projections` `registerExtendedProjections` | 721 / 654 | 7,202 / 6,273 |
| the same, d3-geo in `manualChunks` | 719 / 556 (against the same page with that chunk) | 7,223 / 6,268 |
| the same, a copy of d3-geo for the lazy modules | 121 / 156 | 14,010 / 12,275 |
| `/projections/<id>` (two azimuthal maps) | 133 / 154 | 1,234 / 1,108 |
| `/editor` `VectorEditor` | 701 / 675 | 6,774 / 6,106 |
| the same, d3-geo in `manualChunks` | 718 / 631 (against the same page with that chunk) | 6,775 / 6,106 |
| the same, a copy of d3-geo for the lazy modules | 47 / 107 | 8,594 / 7,807 |

What helps:

1. **Projections: the entries `/projections/<id>`.** A page that offers a few projections of the catalogue loads
   each from its own entry. The azimuthal four take nothing from d3-geo that a core projection does not already use.
2. **A copy of d3-geo for the lazy modules.** d3-geo keeps no state, so two copies behave as one. Resolving
   `d3-geo` imported from the lazy modules to a second module id gives the lazy chunk its own copy of what it uses;
   the first screen keeps only what the page itself uses, and a reader pays the copy only on opening the lazy part
   (Azeroth's `vite.config.ts` does this):

   ```ts
   import {defineConfig, type Plugin} from 'vite'
   // Modules loaded only lazily: orbcraft's /projections and /editor, and your own lazy modules that import d3-geo.
   const lazyOnly = /[\\/](@dajiaohuang[\\/]orbcraft[\\/]dist[\\/](projections|editor)|src[\\/]my-lazy-module\.ts)/
   const lazyD3: Plugin = {
     name: 'lazy-d3-geo-copy', enforce: 'pre',
     async resolveId(source, importer, options) {
       if (source !== 'd3-geo' || !importer || !lazyOnly.test(importer)) return null
       const resolved = await this.resolve(source, importer, {...options, skipSelf: true})
       return resolved && {...resolved, id: resolved.id + '?lazy'}
     },
   }
   export default defineConfig({plugins: [lazyD3]})
   ```

   Match only modules that the first screen never imports: a module both load would carry the copy to the first
   screen as well.
3. **`manualChunks` alone does not help.** Putting d3-geo in a chunk of its own
   (`manualChunks: id => /[\\/]d3-geo[\\/]/.test(id) ? 'd3-geo' : undefined`) moves the same bytes into that chunk,
   which the first screen still loads, as the table shows. It is worth doing for caching (d3-geo changes less often than
   the page) but not for the size of the first screen.

`tests/unit/projection-apis.spec.mjs` builds these pages and holds the first and third observations: a lazy
`/editor` adds more than 500 B gzip to the first screen with or without a d3-geo chunk, and under 150 B with the copy.

## 0.15.1 and 0.15.2

Every entry of `package.json` and the imports below, bundled from 0.15.1 as installed from its
release tarball (`dajiaohuang-orbcraft-0.15.1.tgz`, built at 0d79e97) and from 0.15.2 (next at
e770445, `bun run build:lib`), with `bun tools/perf/entry-sizes.mjs <package root>` and the method
of the section "0.14.4 and 0.15.0" below. The probes `wrapSigned`, `normalizeCamera, invertPoint`
and `/projections measureUnitBounds` were added to the tool for this release; the 0.14.4 column is
the 0.14.4 tarball measured the same way. kB minified / kB gzip; the difference is 0.15.2 − 0.15.1
in gzip bytes.

| Entry or import | 0.14.4 | 0.15.1 | 0.15.2 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | ---: | --- |
| `.` | 12.7 / 5.3 | 14.1 / 6.0 | 14.5 / 6.1 | +70 | core definitions written as plain literals, Mercator's range written out |
| `./react` | 76.0 / 33.0 | 77.4 / 33.7 | 77.7 / 33.8 | +36 | the same, through createProjection |
| `./react/editor` | new | 18.3 / 6.8 | 17.3 / 6.2 | −564 | no core definitions where no projection is created |
| `./terrain` | 67.5 / 30.3 | 68.8 / 31.1 | 69.1 / 31.2 | +50 | the same as `.`, through the terrain raster |
| `./three` | 36.2 / 13.6 | 37.3 / 14.2 | 36.5 / 13.8 | −446 | no core definitions (normalizeCamera only) |
| `./view` | 8.7 / 3.6 | 10.2 / 4.4 | 10.5 / 4.4 | +41 | the same as `.`, through createProjection |
| `./overlays` | 74.8 / 30.0 | 85.6 / 34.3 | 84.5 / 33.7 | −579 | no core definitions (visiblePointProjector only) |
| `./canvas` | 5.4 / 2.4 | 6.5 / 3.0 | 5.5 / 2.5 | −548 | the same |
| `./three/react` | 26.8 / 10.5 | 27.9 / 11.0 | 27.1 / 10.6 | −454 | the same as `./three` |
| `./editor` | 7.5 / 3.2 | 27.3 / 10.2 | 26.3 / 9.7 | −513 | the same as `./overlays` |
| `./adapters` | 4.2 / 2.0 | 5.2 / 2.5 | 4.0 / 1.9 | −596 | wrapLongitude from the angle module |
| `./projections` | new | 7.7 / 3.1 | 8.1 / 3.2 | +127 | `/*#__PURE__*/` marks kept in the output for the application's bundler |
| `.` createProjection, normalizeCamera, invertPoint | 1.6 / 0.8 | 3.0 / 1.5 | 3.3 / 1.6 | +44 | as `.` |
| `.` wrapSigned | 0.2 / 0.2 | 1.2 / 0.8 | 0.1 / 0.1 | −645 | the angle module, with nothing at its top that runs |
| `.` normalizeCamera, invertPoint | 1.0 / 0.5 | 2.0 / 1.1 | 1.2 / 0.6 | −456 | latitude ranges of the core five without their definitions |
| `/projections` measureUnitBounds | new | 7.4 / 2.9 | 1.9 / 1.0 | −1955 | the catalogue no longer built where nothing reads it |
| `/view` mountMapView | 6.3 / 2.7 | 7.6 / 3.4 | 7.9 / 3.4 | +46 | as `.` |
| `/editor` decodeProject, encodeProject | 4.0 / 1.7 | 4.7 / 2.0 | 4.7 / 2.0 | +4 | catalogue ids built on first use |

Every other entry and import is the same size to the byte.

These numbers keep d3-geo and d3-geo-projection external, so they understate what the regression
cost an application, whose bundle takes d3 in. Bundled as an application bundles it (Vite 8.3.6, `build.lib`,
minified, d3 bundled, peers external, the comments naming each module's path removed; brotli at its
default quality; each version installed from its release tarball):

| Import | 0.14.4 | 0.15.1 | 0.15.2 |
| --- | ---: | ---: | ---: |
| `.` wrapSigned | 122 B | 8,155 B | 122 B |
| `.` normalizeCamera, invertPoint | 483 B | 8,481 B | 617 B |

`tests/unit/shaking-0152.spec.mjs` bundles these and other imports from `dist` with Bun and Vite,
d3 bundled, and fails if one of them carries a d3 projection or outgrows its bound.

## 0.15.0 and 0.15.1

Every entry of `package.json` and the imports below, bundled from 0.15.0 as installed from its
release tarball (`dajiaohuang-orbcraft-0.15.0.tgz`, built at f1cc5a5) and from 0.15.1 (next at
3e1f2ff, `bun run build:lib`), with `bun tools/perf/entry-sizes.mjs <package root>` and the method
of the section below. The two probes `placeMapLabels` and `createRegionPainter` were added to the
tool for this release. kB minified / kB gzip; the difference is in gzip bytes.

| Entry or import | 0.15.0 | 0.15.1 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `./overlays` | 83.0 / 33.3 | 85.6 / 34.3 | +990 | runs and groups of lines in `viewGeometry`, keep-outs |
| `./view` | 10.0 / 4.3 | 10.2 / 4.4 | +84 | `keepOut` in `placeMapLabels`, which `/view` re-exports |
| `/overlays` viewGeometry | 27.6 / 11.1 | 29.9 / 12.0 | +860 | caps of lines, runs of 8 stretches and 10° groups (`capOfCaps`) |
| `/overlays` placeMapLabels | 0.5 / 0.3 | 0.7 / 0.4 | +77 | `keepOut` |
| `/overlays` createRegionPainter | 54.9 / 22.5 | 55.0 / 22.5 | +36 | `labelKeepOut` |
| `/overlays` drawRegions | 28.8 / 11.9 | 28.8 / 11.9 | −2 | same bytes minified |
| `./react` | 77.4 / 33.7 | 77.4 / 33.7 | +1 | same bytes minified |

Every other entry and import is the same size to the byte. `drawRegions` does not judge stretches
of lines, so it carries none of the new caps.

## 0.14.4 and 0.15.0

Every entry of `package.json` and a few imports that sites make, bundled on 9dc971d (0.14.4) and on
0.15.0 (next at 28060ce, after the cull parity fixes of `docs/cull-exact.md`), with
`bun tools/perf/entry-sizes.mjs <checkout>` on each checkout's own `vite build`:

- each entry bundled alone as `export * from '<entry>'`, an import as `export {…} from '<entry>'`;
- `Bun.build` (Bun 1.4.4), `minify: true`, target browser (`/server`: Node), ESM;
- every dependency and peer dependency external (`d3-geo`, `d3-geo-projection`, `earcut`,
  `@mapbox/martini`, `diff`, React, Three and the engines), so the numbers are orbcraft's own code;
- gzip at zlib level 9; workers, WASM and other assets an entry points at by URL are not counted,
  WASM inlined in a script is (`/graph`, `/graph/kernel`).

Sizes are kB minified / kB gzip (1 kB = 1,000 bytes); the difference is in gzip bytes. Where an
entry grew, the growth was split between the lines by measuring at 7381896 (the five merges before
the cull line), 620c9a8 (after it) and c705f53 (before the cull parity fixes).

| Entry | 0.14.4 | 0.15.0 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `.` | 12.7 / 5.3 | 14.1 / 6.0 | +738 | projection registry and the core definitions (names, families, properties) |
| `./graph/kernel` | 253.5 / 97.5 | 253.5 / 97.5 | 0 |  |
| `./graph` | 256.9 / 99.0 | 256.9 / 99.0 | 0 |  |
| `./react` | 76.0 / 33.0 | 77.4 / 33.7 | +719 | projection registry, through createProjection |
| `./react/hooks` | 1.5 / 0.7 | 1.5 / 0.7 | 0 |  |
| `./react/content` | 27.3 / 10.7 | 27.6 / 10.8 | +103 | TimeAxis wheel listener |
| `./react/popup` | 1.2 / 0.7 | 1.2 / 0.7 | 0 |  |
| `./react/editor` | new | 18.3 / 6.8 |  | new |
| `./worlds/fantasy` | 4.8 / 2.3 | 4.8 / 2.3 | 0 |  |
| `./worlds/stellaris` | 34.5 / 11.1 | 34.5 / 11.1 | 0 |  |
| `./simulation/worker` | 0.5 / 0.3 | 0.5 / 0.3 | +2 | two job kinds |
| `./terrain/martini` | 0.2 / 0.2 | 0.2 / 0.2 | 0 |  |
| `./terrain/grid` | 2.6 / 1.3 | 2.6 / 1.3 | 0 |  |
| `./terrain` | 67.5 / 30.3 | 68.8 / 31.1 | +771 | projection registry, through the terrain raster |
| `./three` | 36.2 / 13.6 | 37.3 / 14.2 | +561 | projection registry |
| `./data` | 14.0 / 5.7 | 14.0 / 5.7 | 0 |  |
| `./content` | 147.4 / 54.9 | 147.4 / 54.9 | 0 |  |
| `./data/geotiff` | 12.3 / 5.0 | 12.3 / 5.0 | 0 |  |
| `./data/pmtiles` | 0.3 / 0.2 | 0.3 / 0.2 | 0 |  |
| `./data/xyz` | 1.0 / 0.6 | 1.0 / 0.6 | 0 |  |
| `./data/mvt` | new | 7.0 / 3.0 |  | new |
| `./data/topojson` | new | 3.8 / 1.5 |  | new |
| `./data/terrain-tiles` | new | 3.5 / 1.7 |  | new |
| `./data/points` | new | 9.4 / 3.8 |  | new |
| `./data/cache` | 14.3 / 5.1 | 14.3 / 5.1 | 0 |  |
| `./data/persistent` | 8.5 / 3.1 | 8.5 / 3.1 | 0 |  |
| `./data/verified` | 11.0 / 4.0 | 11.0 / 4.0 | 0 |  |
| `./data/concurrency` | 12.6 / 4.2 | 12.6 / 4.2 | 0 |  |
| `./data/shards` | 1.7 / 0.8 | 1.7 / 0.8 | 0 |  |
| `./server` | 5.1 / 2.4 | 5.1 / 2.4 | 0 |  |
| `./data/stream` | 6.7 / 2.6 | 6.7 / 2.6 | 0 |  |
| `./render/worker` | 7.8 / 2.6 | 7.8 / 2.6 | 0 |  |
| `./view` | 8.7 / 3.6 | 10.0 / 4.3 | +681 | projection registry, through createProjection |
| `./overlays` | 74.8 / 30.0 | 83.0 / 33.3 | +3336 | projection registry 0.59 kB, culling on more maps 1.07 kB, polygons round a pole and drawPlaneRegions 1.09 kB, cull parity fixes 0.59 kB (gzip) |
| `./canvas` | 5.4 / 2.4 | 6.5 / 3.0 | +628 | projection registry 0.55 kB, the view option of paintMapGeometry 0.08 kB (gzip) |
| `./three/planet` | 19.1 / 7.4 | 19.1 / 7.4 | 0 |  |
| `./three/stellar` | 7.6 / 2.9 | 7.6 / 2.9 | 0 |  |
| `./three/geometry` | 3.6 / 1.6 | 3.6 / 1.6 | 0 |  |
| `./three/atmosphere` | 0.7 / 0.4 | 0.7 / 0.4 | 0 |  |
| `./three/react` | 26.8 / 10.5 | 27.9 / 11.0 | +559 | projection registry |
| `./editor` | 7.5 / 3.2 | 27.3 / 10.2 | +7048 | vector editing (new modules) and the catalogue ids in isProjectionId |
| `./simulation` | 56.4 / 25.0 | 75.3 / 33.0 | +8011 | drainage, insolation, climate and biomes (new modules) |
| `./worlds` | 39.2 / 13.2 | 39.2 / 13.2 | 0 |  |
| `./integrations` | 1511.1 / 474.2 | 1511.1 / 474.2 | 0 |  |
| `./integrations/engines` | 1510.6 / 474.0 | 1510.6 / 474.0 | 0 |  |
| `./integrations/maplibre` | 737.4 / 240.7 | 737.4 / 240.7 | 0 |  |
| `./integrations/cesium` | 3.9 / 1.8 | 3.9 / 1.8 | 0 |  |
| `./integrations/openglobus` | 2.3 / 1.1 | 2.3 / 1.1 | 0 |  |
| `./integrations/itowns` | 767.5 / 231.3 | 767.5 / 231.3 | 0 |  |
| `./integrations/procedural` | 3.4 / 1.7 | 3.4 / 1.7 | 0 |  |
| `./integrations/three-globe` | 4.1 / 1.9 | 4.1 / 1.9 | 0 |  |
| `./integrations/tiles` | 0.6 / 0.3 | 0.6 / 0.3 | 0 |  |
| `./adapters` | 4.2 / 2.0 | 5.2 / 2.5 | +538 | projection registry, through the thematic helpers |
| `./projections` | new | 7.7 / 3.1 |  | new |
| `./procedural` | 2.0 / 1.0 | 2.0 / 1.0 | 0 |  |
| `./geodesy` | new | 14.1 / 6.5 |  | new |
| `./guides` | new | 6.5 / 2.9 |  | new |

| Import | 0.14.4 | 0.15.0 | Δ gzip, bytes | Why |
| --- | ---: | ---: | ---: | --- |
| `.` createProjection, normalizeCamera, invertPoint | 1.6 / 0.8 | 3.0 / 1.5 | +687 | projection registry |
| `/overlays` drawRegions | 22.5 / 9.5 | 28.8 / 11.9 | +2430 | culling on more maps 1.15 kB, polygons round a pole 1.04 kB, cull parity fixes 0.25 kB (gzip) |
| `/overlays` viewGeometry | 21.1 / 8.6 | 27.6 / 11.1 | +2491 | culling on more maps 1.04 kB, polygons round a pole 0.96 kB, cull parity fixes 0.50 kB (gzip) |
| `/overlays` planeGeometry | 5.5 / 2.4 | 5.5 / 2.4 | 0 |  |
| `/overlays` drawPlaneRegions | new | 9.0 / 4.0 |  | new |
| `/canvas` paintMapGeometry | 3.1 / 1.5 | 3.2 / 1.6 | +74 | view option |
| `/view` mountMapView | 6.3 / 2.7 | 7.6 / 3.4 | +681 | projection registry |
| `/content` parseContentPack, indexChronoScale | 32.6 / 12.2 | 32.6 / 12.2 | 0 |  |
| `/react/content` TimeAxis | 9.5 / 4.0 | 9.8 / 4.2 | +127 | wheel listener |
| `/editor` createEditState, execute, undo, redo | new | 7.4 / 2.7 |  | new |
| `/editor` decodeProject, encodeProject | 4.0 / 1.7 | 4.7 / 2.0 | +350 | catalogue ids in isProjectionId |
| `/simulation` diffuseTerrain, runSimulation | 53.2 / 23.7 | 53.2 / 23.7 | -1 |  |

### Where the growth from 0.14.4 to 0.15.0 comes from

- **The projection registry** (about 0.7 kB gzip). `createProjection` now looks a definition up in
  a registry that holds the five core definitions with their names in English and Chinese,
  families and properties, where 0.14.4 had a chain of conditionals. Every entry that creates a
  projection carries it: `.`, `/view`, `/canvas`, `/terrain`, `/three`, `/three/react`, `/react`,
  `/adapters` and `/overlays`. The 45 further projections are only in `/projections`.
- **Culling on more maps** (about 1.1 kB gzip on `drawRegions` and `viewGeometry`): the formulas
  of thirteen maps instead of three.
- **Polygons round a pole under a clip circle** (about 1.0 kB gzip on the same imports):
  `circleHeld`, which follows d3's `clipCircle` and `clipRejoin`. A page that draws regions on
  plane frames only can import `drawPlaneRegions` (9.0 / 4.0), which leaves the sphere out.
- **The cull parity fixes** (0.25 kB gzip on `drawRegions`, 0.50 on `viewGeometry`, 0.59 on all
  of `/overlays`): `onCut` where a part of a line would start, `chordFree` and `lineChordFree` for
  edges along the meridian of the centre of a clip circle, the border arcs of
  `createRegionPainter`, and the clearance of every point in `circleHeld`.
- **`/editor` and `/simulation`** grew by whole new modules; the imports sites made from them in
  0.14.4 are the same size, except `decodeProject`, which now knows the 50 catalogue ids (+0.35 kB
  gzip).
- **`TimeAxis`**: the non-passive wheel listener (+0.1 kB gzip).

Nothing else changed size.

</details>
