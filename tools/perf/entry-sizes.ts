#!/usr/bin/env bun
// Bundled size of every entry of a built package, and of a few imports that sites make.
//
//   bun tools/perf/entry-sizes.ts [packageRoot] [--json] [--d3] [--bundler=rolldown|bun] [--only=<text>]
//
// 0.47.0: the bundler is rolldown (Vite 8's, what sites ship) unless `--bundler=bun` asks for Bun.build, which the
// tool used before. Bun shakes some modules less (a module whose top level it cannot prove pure is kept whole), so its
// numbers can be larger than what a site ships: `regionChildren` was 8.9 kB in Bun and 112 B in rolldown. With
// rolldown one split build gives both numbers: `bytes` / `gzip` sum every chunk, lazy ones included, and `initialBytes`
// / `initialGzip` follow the static imports from the entry chunk. `--only=<text>` keeps the rows whose name contains it.
//
// packageRoot is a checkout whose dist/ is built (default: this one). Each entry is bundled
// alone as `export * from '<entry>'` (the probes import named symbols) with Bun.build, minified,
// for the browser (`/server` and `/bundler`, which run in Node, for Node; since 0.15.7 `/bundler` imports node:zlib); dependencies and peer dependencies stay external, so the
// numbers are the package's own code. With --d3, d3-geo and d3-geo-projection are bundled as a
// site bundles them. gzip is zlib level 9. Workers, WASM and other assets an entry points at by
// URL are not counted; WASM inlined in a script is. `process.env.NODE_ENV` is "production", as a site's
// production build defines it (since 0.15.6: the development warning of the culling is not counted).
// 0.35.0: each row also has `initialBytes` / `initialGzip`, the entry and its static imports when the bundle is split at
// every `import()` (what a page loads first); `bytes` / `gzip` stay the whole bundle as before, lazy chunks included.
// (`./integrations/maplibre`: 3.4 kB first, the rest is the vendored MapLibre worker it imports on demand.)
//
// The frame probes import a culling function and register the frames of some maps
// (`registerProjectionFrame`), as a site that draws those maps does; a package from before 0.15.3
// has no frames to register and carries the formulas of all thirteen maps, so there the probe is
// the function alone.
//
// 0.48: `--exports` bundles every named export of every entry alone (`export {name} from '<entry>'`, rolldown) in place
// of the entries and probes, several at a time, and prints one row per export (`./canvas pickVector`). An export that
// is light by itself but large in this list carries code run at module load or something it does not use; the
// 0.47 and 0.48 notes list what was found that way. `--min=<bytes>` prints only the rows of at least that many gzip
// bytes (the JSON keeps them all).
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {rolldown} from 'rolldown'
import {compressedSize} from '../../src/bundler/size'

const root = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? '.')
const json = process.argv.includes('--json'), withD3 = process.argv.includes('--d3')
const bundler = process.argv.find(arg => arg.startsWith('--bundler='))?.slice(10) ?? 'rolldown'
if (bundler !== 'rolldown' && bundler !== 'bun') throw Error(`--bundler=${bundler}: rolldown or bun`)
const only = process.argv.find(arg => arg.startsWith('--only='))?.slice(7)
const perExport = process.argv.includes('--exports'), atLeast = Number(process.argv.find(arg => arg.startsWith('--min='))?.slice(6) ?? 0)
if (perExport && bundler !== 'rolldown') throw Error('--exports bundles with rolldown')
const pkg: {exports: Record<string, {types: string; import: string}>; dependencies?: object; peerDependencies?: object} = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
// `./styles/*` (0.27.0) is a folder of CSS files, a string: it is not a module an application bundles.
pkg.exports = Object.fromEntries(Object.entries(pkg.exports).filter(([, target]) => typeof target !== 'string'))
const external = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.peerDependencies ?? {})]
  .filter(name => !withD3 || !name.startsWith('d3-')).flatMap(name => [name, name + '/*'])

/** What sites import from the entries they share; a probe is skipped where a symbol does not exist. */
type Probe = [string, string, string[]]
const probes: Probe[] = [
  ['. createProjection, normalizeCamera, invertPoint', '.', ['createProjection', 'normalizeCamera', 'invertPoint']],
  ['. wrapSigned', '.', ['wrapSigned']],
  ['/production prepare, render', './production', ['prepare', 'render']],
  ['/production prepare, inspect, glb', './production', ['prepare', 'inspect', 'glb']],
  ['/production/formats gltfPbr, lodChain', './production/formats', ['gltfPbr', 'lodChain']],
  ['. normalizeCamera, invertPoint', '.', ['normalizeCamera', 'invertPoint']],
  ['/projections measureUnitBounds', './projections', ['measureUnitBounds']],
  ['/overlays drawRegions', './overlays', ['drawRegions']],
  ['/themes themeFor', './themes', ['themeFor']],
  ['/themes shade, mergeTheme', './themes', ['shade', 'mergeTheme']],
  ['/themes themeFromCss', './themes', ['themeFromCss']],
  ['/overlays viewGeometry', './overlays', ['viewGeometry']],
  ['/overlays planeGeometry', './overlays', ['planeGeometry']],
  ['/overlays drawPlaneRegions', './overlays', ['drawPlaneRegions']],
  ['/overlays placeMapLabels', './overlays', ['placeMapLabels']],
  ['/overlays createRegionPainter', './overlays', ['createRegionPainter']],
  ['/canvas paintMapGeometry', './canvas', ['paintMapGeometry']],
  ['/view mountMapView', './view', ['mountMapView']],
  ['/content parseContentPack, indexChronoScale', './content', ['parseContentPack', 'indexChronoScale']],
  // 0.37.0: the same pack read with the topology checker (and its WASM) loaded on demand.
  ['/content parseContentPackAsync, indexChronoScale', './content', ['parseContentPackAsync', 'indexChronoScale']],
  ['/content validateContentPackAsync', './content', ['validateContentPackAsync']],
  ['/react/content TimeAxis', './react/content', ['TimeAxis']],
  ['/editor createEditState, execute, undo, redo', './editor', ['createEditState', 'execute', 'undo', 'redo']],
  ['/editor decodeProject, encodeProject', './editor', ['decodeProject', 'encodeProject']],
  ['/editor VectorEditor', './editor', ['VectorEditor']],
  ['/editor VectorEditor, sharedTopology', './editor', ['VectorEditor', 'sharedTopology']],
  ['/editor splitTool, joinTool', './editor', ['splitTool', 'joinTool']],
  ['/editor editorGesture', './editor', ['editorGesture']],
  ['/editor createSnapIndex, snapPointer', './editor', ['createSnapIndex', 'snapPointer']],
  ['/editor/check topologyCheck', './editor/check', ['topologyCheck']],
  ['. projectionNames', '.', ['projectionNames']],
  ['. equalEarthName … robinsonName (six names)', '.', ['equalEarthName', 'mercatorName', 'orthographicName', 'azimuthalEqualAreaName', 'mollweideName', 'robinsonName']],
  ['. mollweideName', '.', ['mollweideName']],
  ['. fitZoom', '.', ['fitZoom']],
  ['/projections registerExtendedProjections', './projections', ['registerExtendedProjections']],
  ['/projections/azimuthal-equal-area register', './projections/azimuthal-equal-area', ['register']],
  ['/projections/mollweide register', './projections/mollweide', ['register']],
  ['/projections/conic-conformal register', './projections/conic-conformal', ['register']],
  ['/projections/stereographic definition', './projections/stereographic', ['definition']],
  ['/projections/catalog mollweideChoice, equalEarthChoice', './projections/catalog', ['mollweideChoice', 'equalEarthChoice']],
  ['/projections/catalog projectionChoices', './projections/catalog', ['projectionChoices']],
  ['/simulation diffuseTerrain, runSimulation', './simulation', ['diffuseTerrain', 'runSimulation']],
  ['/physics stepRigid (WASM kernel inlined)', './physics', ['stepRigid']],
  ['/physics splitBody, allocateField, allocatePower', './physics', ['splitBody', 'allocateField', 'allocatePower']],
  ['. createProjection', '.', ['createProjection']],
  ['. matchZoom', '.', ['matchZoom']],
  ['. registerProjection', '.', ['registerProjection']],
  ['. mollweideLabel', '.', ['mollweideLabel']],
  ['/projections/conic-equal-area register', './projections/conic-equal-area', ['register']],
  ['/projections/transverse-mercator register', './projections/transverse-mercator', ['register']],
  ['/data/points readGpx, readKml, readPointTable', './data/points', ['readGpx', 'readKml', 'readPointTable']],
  ['/data/points writeDelimited, writeKml, writeGpx', './data/points', ['writeDelimited', 'writeKml', 'writeGpx']],
  ['/data/points writeDelimited, writeKmlPoints, writeGpxWaypoints', './data/points', ['writeDelimited', 'writeKmlPoints', 'writeGpxWaypoints']],
  ['/guides graticuleLabels', './guides', ['graticuleLabels']],
  ['/guides triaxialDistortion, groundFrame', './guides', ['triaxialDistortion', 'groundFrame']],
  ['/geodesy Ellipsoid', './geodesy', ['Ellipsoid']],
  ['/geodesy triaxialGeodesicDirect, triaxialGeodesicInverse', './geodesy', ['triaxialGeodesicDirect', 'triaxialGeodesicInverse']],
  ['/overlays viewGeometry, setViewIdle, sliceIdle', './overlays', ['viewGeometry', 'setViewIdle', 'sliceIdle']],
  ['/overlays viewGeometry, cullingState', './overlays', ['viewGeometry', 'cullingState']],
  ['/overlays planeFrameProjection', './overlays', ['planeFrameProjection']],
  ['. createProjection, normalizeCamera, registeredProjections, matchZoom', '.', ['createProjection', 'normalizeCamera', 'registeredProjections', 'matchZoom']],
  ['/projections measureCentreScale', './projections', ['measureCentreScale']],
  ['/bundler splitModules', './bundler', ['splitModules']],
  ['/bundler copySharedChunks', './bundler', ['copySharedChunks']],
  ['/bundler firstScreenGuard', './bundler', ['firstScreenGuard']],
  ['/bundler precompressAssets', './bundler', ['precompressAssets']],
  ['/bundler vercelBrotliRoutes', './bundler', ['vercelBrotliRoutes']],
  ['/bundler renameChanged', './bundler', ['renameChanged']],
  ['/bundler copySharedChunks, DEFAULT_COPY_MAX_BYTES', './bundler', ['copySharedChunks', 'DEFAULT_COPY_MAX_BYTES']],
  ['/gpu inverseShader, inverseUniforms', './gpu', ['inverseShader', 'inverseUniforms']],
  ['/gpu loadGlslInverse, hasGlslInverse', './gpu', ['loadGlslInverse', 'hasGlslInverse']],
  ['/gpu/mollweide inverse', './gpu/mollweide', ['inverse']],
  ['/production/gpu createGpuRenderer', './production/gpu', ['createGpuRenderer']],
  ['/production/webgpu createWebGpuRenderer', './production/webgpu', ['createWebGpuRenderer']],
  ['/production/webcodecs encodeVideo', './production/webcodecs', ['encodeVideo']],
  ['/production/webcodecs muxWebm', './production/webcodecs', ['muxWebm']],
  ['/production/light glslLight, wgslLight', './production/light', ['glslLight', 'wgslLight']],
  ['/gpu/equal-earth inverse', './gpu/equal-earth', ['inverse']],
  ['/gpu/hammer inverse', './gpu/hammer', ['inverse']],
  ['/gpu/natural-earth-2 inverse', './gpu/natural-earth-2', ['inverse']],
  ['/projections/interrupted-homolosine register', './projections/interrupted-homolosine', ['register']],
  ['/projections/interrupted-boggs register', './projections/interrupted-boggs', ['register']],
  ['/projections/peirce-quincuncial register', './projections/peirce-quincuncial', ['register']],
  ['/projections/berghaus register', './projections/berghaus', ['register']],
  ['/projections/van-der-grinten-2 register', './projections/van-der-grinten-2', ['register']],
  ['/projections defineInterruptedProjection', './projections', ['defineInterruptedProjection']],
  // 0.18.0: the other new maps of lib-proj-0180, one probe each, as their entries are under `./projections/*`.
  ['/projections/august register', './projections/august', ['register']],
  ['/projections/baker register', './projections/baker', ['register']],
  ['/projections/bottomley register', './projections/bottomley', ['register']],
  ['/projections/bromley register', './projections/bromley', ['register']],
  ['/projections/collignon register', './projections/collignon', ['register']],
  ['/projections/eisenlohr register', './projections/eisenlohr', ['register']],
  ['/projections/fahey register', './projections/fahey', ['register']],
  ['/projections/foucaut-sinusoidal register', './projections/foucaut-sinusoidal', ['register']],
  ['/projections/ginzburg-4 register', './projections/ginzburg-4', ['register']],
  ['/projections/ginzburg-5 register', './projections/ginzburg-5', ['register']],
  ['/projections/ginzburg-8 register', './projections/ginzburg-8', ['register']],
  ['/projections/gringorten-quincuncial register', './projections/gringorten-quincuncial', ['register']],
  ['/projections/guyou register', './projections/guyou', ['register']],
  ['/projections/hill register', './projections/hill', ['register']],
  ['/projections/homolosine register', './projections/homolosine', ['register']],
  ['/projections/hufnagel register', './projections/hufnagel', ['register']],
  ['/projections/hyperelliptical register', './projections/hyperelliptical', ['register']],
  ['/projections/interrupted-mollweide register', './projections/interrupted-mollweide', ['register']],
  ['/projections/interrupted-sinusoidal register', './projections/interrupted-sinusoidal', ['register']],
  ['/projections/lagrange register', './projections/lagrange', ['register']],
  ['/projections/larrivee register', './projections/larrivee', ['register']],
  ['/projections/laskowski register', './projections/laskowski', ['register']],
  ['/projections/rectangular-polyconic register', './projections/rectangular-polyconic', ['register']],
  ['/projections/van-der-grinten-3 register', './projections/van-der-grinten-3', ['register']],
  ['/overlays warmRegionPaths', './overlays', ['warmRegionPaths']],
  ['/overlays cullingState', './overlays', ['cullingState']],
  ['/overlays mapLabelBoxes', './overlays', ['mapLabelBoxes']],
  ['/guides graticuleLabels, graticuleLabelBoxes', './guides', ['graticuleLabels', 'graticuleLabelBoxes']],
  ['/geodesy triaxialGeodesicCut', './geodesy', ['triaxialGeodesicCut']],
  ['/geodesy triaxialGeodesicDirect', './geodesy', ['triaxialGeodesicDirect']],
  ['/geodesy sphereLength', './geodesy', ['sphereLength']],
  ['/geodesy/triaxial triaxialGeodesicInverse', './geodesy/triaxial', ['triaxialGeodesicInverse']],
  ['/geodesy/triaxial triaxialPolygonArea', './geodesy/triaxial', ['triaxialPolygonArea']],
  ['/geodesy/triaxial triaxialLength', './geodesy/triaxial', ['triaxialLength']],
  ['/geodesy/triaxial triaxialSurfaceArea', './geodesy/triaxial', ['triaxialSurfaceArea']],
  ['/geodesy/triaxial triaxialGeodesicCircle', './geodesy/triaxial', ['triaxialGeodesicCircle']],
  ['/geodesy/triaxial triaxialRhumbDestination, triaxialRhumbInverse', './geodesy/triaxial', ['triaxialRhumbDestination', 'triaxialRhumbInverse']],
  ['/overlays pointInView', './overlays', ['pointInView']],
  ['/overlays viewGeometry, pointInView', './overlays', ['viewGeometry', 'pointInView']],
  ['. projectionLabels', '.', ['projectionLabels']],
  ['/content encodeRecords, decodeRecords', './content', ['encodeRecords', 'decodeRecords']],
  ['/content decodeRecords', './content', ['decodeRecords']],
  ['/content encodeRegionLayers, decodeRegionLayers', './content', ['encodeRegionLayers', 'decodeRegionLayers']],
  ['/overlays featurePaths', './overlays', ['featurePaths']],
  ['/view fitCamera', './view', ['fitCamera']],
  ['/view planeCameras', './view', ['planeCameras']],
  ['/view planeScaleBar', './view', ['planeScaleBar']],
  ['/view afterFirstPaint', './view', ['afterFirstPaint']],
  ['/raster createMapRaster', './raster', ['createMapRaster']],
  ['/raster/worker serveMapRaster', './raster/worker', ['serveMapRaster']],
  ['/raster/regions serveRegionRaster', './raster/regions', ['serveRegionRaster']],
  ['/view/interact createCameraController', './view/interact', ['createCameraController']],
  ['/view/interact mountCameraView', './view/interact', ['mountCameraView']],
  ['/view/interact mapCameras', './view/interact', ['mapCameras']],
  ['/view/interact rotatingCameras, mapCameras', './view/interact', ['rotatingCameras', 'mapCameras']],
  ['/view/interact rotateGesture', './view/interact', ['rotateGesture']],
  ['/view/interact attachGestures, dragPan, pinchZoom, wheelZoom', './view/interact', ['attachGestures', 'dragPan', 'pinchZoom', 'wheelZoom']],
  ['/overlays/pick pickLine, pickPoint', './overlays/pick', ['pickLine', 'pickPoint']],
  ['/overlays/pick screenLines', './overlays/pick', ['screenLines']],
  ['/overlays borderClasses, borderKinds', './overlays', ['borderClasses', 'borderKinds']],
  // 0.17.0, the other four lines (docs/geometry-0170.md, labels-0170.md, model-0170.md, sitekit-0170.md).
  ['. ringWinding', '.', ['ringWinding']],
  ['. rewindForD3', '.', ['rewindForD3']],
  ['/geodesy sphereArea, sphereCentroid', './geodesy', ['sphereArea', 'sphereCentroid']],
  ['/geodesy windForSphere', './geodesy', ['windForSphere']],
  ['/content refineRegionLayer', './content', ['refineRegionLayer']],
  ['/content/seeds seedPartition', './content/seeds', ['seedPartition']],
  ['/content topologyBounds (0.20 #165)', './content', ['topologyBounds']],
  ['/content isEncodingCheckError (0.20 #175)', './content', ['isEncodingCheckError']],
  ['/content/repair roundingGuard', './content/repair', ['roundingGuard']],
  ['/simulation analyzeDrainage', './simulation', ['analyzeDrainage']],
  ['/content/antimeridian splitAtAntimeridian', './content/antimeridian', ['splitAtAntimeridian']],
  ['/content/repair repairRegionLayer', './content/repair', ['repairRegionLayer']],
  ['/content/levels createDetailLoader', './content/levels', ['createDetailLoader']],
  ['/content/levels encodeDetailSet, regionDetailEncoder', './content/levels', ['encodeDetailSet', 'regionDetailEncoder']],
  ['/content/model modelProfile', './content/model', ['modelProfile']],
  // 0.19.0 lib-model (docs/model-0190.md).
  ['/content/placing placeDescribed, placedRef', './content/placing', ['placeDescribed', 'placedRef']],
  ['/content/evidence-chunks createEvidenceLoader, evidenceChunkOf', './content/evidence-chunks', ['createEvidenceLoader', 'evidenceChunkOf']],
  ['/content/evidence-chunks splitEvidence', './content/evidence-chunks', ['splitEvidence']],
  ['/content/frames sectionLayout', './content/frames', ['sectionLayout']],
  ['/content/model placeGroups', './content/model', ['placeGroups']],
  ['/content/model placementDescription', './content/model', ['placementDescription']],
  ['/content/model sourcePointers, formatSourcePointer', './content/model', ['sourcePointers', 'formatSourcePointer']],
  // 0.20.0 lib-model (docs/model-0200.md).
  ['/content/model formatPlacement, placementRadiusM', './content/model', ['formatPlacement', 'placementRadiusM']],
  ['/content/frames frameMetric', './content/frames', ['frameMetric']],
  ['/content/search-facets citesFacet, sourceFacet, precisionFacet', './content/search-facets', ['citesFacet', 'sourceFacet', 'precisionFacet']],
  ['/content/days yearSlots', './content/days', ['yearSlots']],
  ['/labels layoutLabels, gridLabelIndex', './labels', ['layoutLabels', 'gridLabelIndex']],
  ['/labels layoutLabels, regionLabelAnchors, regionLabelCandidates', './labels', ['layoutLabels', 'regionLabelAnchors', 'regionLabelCandidates']],
  ['/site routeVercel, lintVercelConfig', './site', ['routeVercel', 'lintVercelConfig']],
  ['/site runSmoke', './site', ['runSmoke']],
  ['/bundler precompressAssets, PRECOMPRESS_DATA_EXTENSIONS', './bundler', ['precompressAssets', 'PRECOMPRESS_DATA_EXTENSIONS']],
  ['/overlays woundForSphere', './overlays', ['woundForSphere']],
  ['/labels layoutLabels', './labels', ['layoutLabels']],
  ['/labels gridLabelIndex', './labels', ['gridLabelIndex']],
  ['/labels graticuleLabelRequests', './labels', ['graticuleLabelRequests']],
  ['/labels curvedLabelCandidates, glyphAdvances, drawGlyphs', './labels', ['curvedLabelCandidates', 'glyphAdvances', 'drawGlyphs']],
  // 0.19.0 lib-labels (docs/labels-0190.md).
  ['/labels createLabelLayoutCache', './labels', ['createLabelLayoutCache']],
  ['/labels withFallbacks, shrinkOrShift, labelVariant', './labels', ['withFallbacks', 'shrinkOrShift', 'labelVariant']],
  ['/labels visibleRegionLabelCandidates', './labels', ['visibleRegionLabelCandidates']],
  ['/labels graticuleLabelRequests, graticuleProjectionCache', './labels', ['graticuleLabelRequests', 'graticuleProjectionCache']],
  // 0.20.0 lib-view (docs/view-0200.md).
  ['/view viewExtent', './view', ['viewExtent']],
  ['/guides viewGraticule', './guides', ['viewGraticule']],
  ['/overlays createRegionPainter, drawPlaneRegions', './overlays', ['createRegionPainter', 'drawPlaneRegions']],
  ['/overlays drawRegions, drawPlaneRegions', './overlays', ['drawRegions', 'drawPlaneRegions']],
  ['/view createPlaneProjection', './view', ['createPlaneProjection']],
  ['/content regionLayerRef', './content', ['regionLayerRef']],
  ['/content auditContentPack', './content', ['auditContentPack']],
  ['/content outlineContentPack', './content', ['outlineContentPack']],
  ['/content/days createDayCalendar, formatDay', './content/days', ['createDayCalendar', 'formatDay']],
  ['/content/frames frameConverter', './content/frames', ['frameConverter']],
  ['/content/antimeridian isSeamStep', './content/antimeridian', ['isSeamStep']],
  ['/content/antimeridian splitLayerAtAntimeridian', './content/antimeridian', ['splitLayerAtAntimeridian']],
  ['/content/transform densifyEdge', './content/transform', ['densifyEdge']],
  ['/content/union unionRegions', './content/union', ['unionRegions']],
  ['/content/union nestRings', './content/union', ['nestRings']],
  ['/content/seed-distance distanceCells', './content/seed-distance', ['distanceCells', 'weightedDistance', 'warpedDistance', 'barrierDistance']],
  ['/data/shapefile readDbf', './data/shapefile', ['readDbf']],
  ['/data/contours contourLines', './data/contours', ['contourLines']],
  // 0.23.0 lib-planar (docs/planar-0230.md).
  ['/geometry/planar pointInRings, ringArea', './geometry/planar', ['pointInRings', 'ringArea']],
  ['/geometry/planar poleOfInaccessibility', './geometry/planar', ['poleOfInaccessibility']],
  ['/geometry/simplify douglasPeucker', './geometry/simplify', ['douglasPeucker']],
  ['/content/union nestRings, linkDirectedEdges', './content/union', ['nestRings', 'linkDirectedEdges']],
  ['/guides nightHemisphere, scaleBar', './guides', ['nightHemisphere', 'scaleBar']],
  ['/guides subsolarPoint, starDirection', './guides', ['subsolarPoint', 'starDirection']],
  ['/geodesy/bodies bodyShape', './geodesy/bodies', ['bodyShape']],
  ['/geodesy/obliquity meanObliquity', './geodesy/obliquity', ['meanObliquity']],
  ['/content/search-facets facetOptions', './content/search-facets', ['facetOptions']],
  ['/content/sphere-surface sphereSurface', './content/sphere-surface', ['sphereSurface']],
  ['/content buildSearchIndex, searchContent, searchDocumentsOf', './content', ['buildSearchIndex', 'searchContent', 'searchDocumentsOf']],
  ['/content createScanSearch', './content', ['createScanSearch']],
  ['/content/search-facets searchFacetsOf, facetFilter', './content/search-facets', ['searchFacetsOf', 'facetFilter']],
  ['/content/search-facets facetFilter', './content/search-facets', ['facetFilter']],
  ['/react/content NameList, EvidenceList', './react/content', ['NameList', 'EvidenceList']],
  ['/react/model PlacementBadge', './react/model', ['PlacementBadge']],
  ['/react/model VerificationMark', './react/model', ['VerificationMark']],
  ['/react/model LocatorCite', './react/model', ['LocatorCite']],
  ['/react/model NameCard', './react/model', ['NameCard']],
  ['/react/ui Badge, StateMessage, Skeleton', './react/ui', ['Badge', 'StateMessage', 'Skeleton']],
  ['/react/model TimeText, EraList', './react/model', ['TimeText', 'EraList']],
  ['/react/model NestingDiagram', './react/model', ['NestingDiagram']],
  ['/site routeVercel', './site', ['routeVercel']],
  ['/site runSiteChecks', './site', ['runSiteChecks']],
  ['/site measureFirstScreen', './site', ['measureFirstScreen']],
  ['/site measureSite', './site', ['measureSite']],
  // 0.19.0 lib-interact (docs/interact-0190.md).
  ['/overlays/pick pickFirst, pointPicker', './overlays/pick', ['pickFirst', 'pointPicker']],
  ['/overlays/pick mapPicker, pickAll', './overlays/pick', ['mapPicker', 'pickAll']],
  ['/overlays/pick shapePicker', './overlays/pick', ['shapePicker']],
  ['/overlays/pick areaPicker, screenShape', './overlays/pick', ['areaPicker', 'screenShape']],
  ['/overlays/pick domPicker', './overlays/pick', ['domPicker']],
  ['/view/interact wheelZoom', './view/interact', ['wheelZoom']],
  ['/react/camera useCameraView', './react/camera', ['useCameraView']],
  ['/react/camera CameraView', './react/camera', ['CameraView']],
  // 0.19.0 lib-sitekit (docs/sitekit-0190.md).
  ['/site mapInteraction', './site', ['mapInteraction']],
  ['/site checkNamesOnly', './site', ['checkNamesOnly']],
  ['/site precompressState', './site', ['precompressState']],
  ['/bundler routePreload', './bundler', ['routePreload']],
  // 0.20.0 lib-tooling-0200: interaction steps (#163), the stored-binary loader and plugin (#169), the upload size (#177).
  ['/perf/steps runInteractionStep', './perf/steps', ['runInteractionStep']],
  ['/perf/steps measureInteractions', './perf/steps', ['measureInteractions']],
  ['/data/bytes fetchBytes', './data/bytes', ['fetchBytes']],
  // 0.24.0 lib-site-0240: the standalone build of ./data/bytes, the element zoom gestures, the non-null median.
  ['/data/bytes/standalone fetchBytes', './data/bytes/standalone', ['fetchBytes']],
  ['/view/interact attachZoomGestures', './view/interact', ['attachZoomGestures']],
  ['/perf/steps requireMedian', './perf/steps', ['requireMedian']],
  ['/bundler storeCompressed', './bundler', ['storeCompressed']],
  ['/site uploadSize', './site', ['uploadSize']],
  ['/site loadSiteConfig', './site', ['loadSiteConfig']],
  // 0.23.0 lib-raster-0230: terrain colour, hillshade, generators and WASM capability.
  ['/terrain renderTerrain', './terrain', ['renderTerrain']],
  ['/terrain generateTerrain', './terrain', ['generateTerrain']],
  ['/terrain detailPixels', './terrain', ['detailPixels']],
  ['/terrain sampleElevation', './terrain', ['sampleElevation']],
  ['/terrain renderElevationPalette', './terrain', ['renderElevationPalette']],
  ['/terrain/value-noise valueNoiseGenerator', './terrain/value-noise', ['valueNoiseGenerator']],
  // 0.41.0: the cell mixer is TypeScript; painting the epoch still brings the kernel. 0.42.0: the kernel is a chunk that
  // `paintTerrainEpoch` and `createEarthPainter` load on demand (`initialGzip` leaves it out, `gzip` counts it); the
  // climate pass is TypeScript; `fastInverse` has an entry of its own.
  ['/terrain/epochs terrainCells', './terrain/epochs', ['terrainCells']],
  ['/terrain/epochs paintTerrainEpoch', './terrain/epochs', ['paintTerrainEpoch']],
  ['/paleo/atlas createEarthPainter', './paleo/atlas', ['createEarthPainter']],
  ['/simulation illustrativeClimate', './simulation', ['illustrativeClimate']],
  ['/terrain/fast-inverse fastInverse', './terrain/fast-inverse', ['fastInverse']],
  ['/native hasWasm', './native', ['hasWasm']],
  ['/three PlanetObject', './three', ['PlanetObject']],
  // 0.24.0 lib-content-0240 (docs/content-0240.md): round-trip equality, profile wording, shorthand, label offsets.
  ['/content sameRegionLayers', './content', ['sameRegionLayers']],
  ['/content createRegistry', './content', ['createRegistry']],
  ['/content localized', './content', ['localized']],
  ['/content nameVerificationLabel, NAME_VERIFICATION_LABELS', './content', ['nameVerificationLabel', 'NAME_VERIFICATION_LABELS']],
  ['/content/model precisionLabel, formatPlacement', './content/model', ['precisionLabel', 'formatPlacement']],
  ['/content/model placementAlong', './content/model', ['placementAlong']],
  ['/content/placing expandWhere', './content/placing', ['expandWhere']],
  ['/labels regionLabelCandidates, regionLabelAnchors', './labels', ['regionLabelCandidates', 'regionLabelAnchors']],
  ['/labels offsetLabelCandidates, nudgeOffsets', './labels', ['offsetLabelCandidates', 'nudgeOffsets']],
  ['/react/content NameList', './react/content', ['NameList']],
  // 0.25.0 lib-content-0250 (docs/content-0250.md): locator shorthand, nature labels, typed JSON, ticks, frame comparison.
  ['/content fromJson', './content', ['fromJson']],
  ['/content claimNatureLabel, CLAIM_NATURE_LABELS', './content', ['claimNatureLabel', 'CLAIM_NATURE_LABELS']],
  ['/content calendarTicks, windowOfYears', './content', ['calendarTicks', 'windowOfYears']],
  ['/content/model formatLocator', './content/model', ['formatLocator']],
  ['/content/model textPolicyProblems', './content/model', ['textPolicyProblems']],
  ['/content/frames compareFrameConversion', './content/frames', ['compareFrameConversion']],
  ['/react/content Datings', './react/content', ['Datings']],
  ['/react/content ClaimBadge', './react/content', ['ClaimBadge']],
  ['/react/model LocatorCite', './react/model', ['LocatorCite']],
  ['/react/model NameCard', './react/model', ['NameCard']],
  ['/react/model NestingDiagram', './react/model', ['NestingDiagram']],
  // 0.24.0 lib-geo-0240 (docs/geo-0240.md).
  ['. skyLongitude, fromSkyLongitude', '.', ['skyLongitude', 'fromSkyLongitude']],
  ['. fromUnitVector', '.', ['fromUnitVector']],
  ['. interpolateGreatCircle', '.', ['interpolateGreatCircle']],
  ['. arcAngle', '.', ['arcAngle']],
  ['/geodesy polarCap', './geodesy', ['polarCap']],
  ['/geodesy sphereInsideBy, sphereSignedDistance', './geodesy', ['sphereInsideBy', 'sphereSignedDistance']],
  ['/geometry/planar pointInsideBy', './geometry/planar', ['pointInsideBy']],
  ['/content/frames cylindricalChart', './content/frames', ['cylindricalChart']],
  ['/terrain hillshadeShade', './terrain', ['hillshadeShade']],
  ['/terrain hillshadeGrid', './terrain', ['hillshadeGrid']],
  ['/terrain shadeElevationGrid', './terrain', ['shadeElevationGrid']],
  // 0.27.0 lib-ui (docs/ui-0270.md): the shell, the map controls, the relation graph, the map and camera in the URL.
  ['/react/shell Link, navigate', './react/shell', ['Link', 'navigate']],
  ['/react/shell SiteShell', './react/shell', ['SiteShell']],
  ['/react/shell LanguageToggle, useLanguage', './react/shell', ['LanguageToggle', 'useLanguage']],
  ['/react/shell SearchBox', './react/shell', ['SearchBox']],
  ['/react/shell SearchHits', './react/shell', ['SearchHits']],
  ['/react/shell EntryCard', './react/shell', ['EntryCard']],
  ['/react/shell Chips', './react/shell', ['Chips']],
  ['/react/map-ui ZoomControls', './react/map-ui', ['ZoomControls']],
  ['/react/map-ui ProjectionSelect', './react/map-ui', ['ProjectionSelect']],
  ['/react/map-ui LayerToggles', './react/map-ui', ['LayerToggles']],
  ['/react/map-ui Legend', './react/map-ui', ['Legend']],
  ['/react/map-ui ScaleBar', './react/map-ui', ['ScaleBar']],
  ['/react/map-ui FullscreenButton', './react/map-ui', ['FullscreenButton']],
  ['/react/map-ui MapCard', './react/map-ui', ['MapCard']],
  ['/react/map-ui Drawer', './react/map-ui', ['Drawer']],
  ['/react/graph RelationGraph', './react/graph', ['RelationGraph']],
  ['/view createMapCameraUrl', './view', ['createMapCameraUrl']],
  ['/react/camera useMapCameraUrl', './react/camera', ['useMapCameraUrl']],
  ['/adapters fromLegacyView, toLegacyView, updateLegacyView', './adapters', ['fromLegacyView', 'toLegacyView', 'updateLegacyView']],
  // 0.45.0: a constant of the navigation (its point inverse is made on first use), and the kernel preloader.
  ['/view/navigation ZOOM_MIN, ZOOM_MAX', './view/navigation', ['ZOOM_MIN', 'ZOOM_MAX']],
  ['/view/navigation screenPoint', './view/navigation', ['screenPoint']],
  ['/view preloadKernels', './view', ['preloadKernels']],
  // 0.46.0: querying a prebuilt index against building one; constants and small helpers whose modules ran code at load.
  ['/content searchContent', './content', ['searchContent']],
  ['/content buildSearchIndex', './content', ['buildSearchIndex']],
  ['/solar/catalog SOLAR_G', './solar/catalog', ['SOLAR_G']],
  ['/solar/catalog solarCatalogSources', './solar/catalog', ['solarCatalogSources']],
  ['/geodesy/gravity GM_DE440', './geodesy/gravity', ['GM_DE440']],
  ['/three unitPosition, positionLonLat', './three', ['unitPosition', 'positionLonLat']],
  ['/three EARTH_ATMOSPHERE', './three', ['EARTH_ATMOSPHERE']],
]
/** The frames of the core five, from `.`, and of the catalogue, from `/projections`. */
const CORE_FRAMES = ['equalEarthFrame', 'mercatorFrame', 'orthographicFrame', 'equirectangularFrame', 'naturalEarthFrame']
const CATALOGUE_FRAMES = ['stereographicFrame', 'azimuthalEqualAreaFrame', 'azimuthalEquidistantFrame', 'gnomonicFrame', 'sinusoidalFrame', 'mollweideFrame', 'eckert4Frame', 'robinsonFrame']
const frameSets: [string, string[]][] = [['Equal Earth + orthographic', ['equalEarthFrame', 'orthographicFrame']], ['equirectangular', ['equirectangularFrame']], ['all thirteen', [...CORE_FRAMES, ...CATALOGUE_FRAMES]]]
const frameProbes = ['drawRegions', 'viewGeometry'].flatMap(symbol => frameSets.map(([label, frames]): Probe => [`/overlays ${symbol}, frames: ${label}`, symbol, frames]))

const work = mkdtempSync(join(tmpdir(), 'orbcraft-sizes-'))
/** Static imports of an output chunk (`import … from "./x.js"`, `export … from "./x.js"`), not `import("./x.js")`. */
const staticImports = (code: string) => [...code.matchAll(/\b(?:import|export)\s*(?:[\w*{}\s,$]*?from\s*)?["'](\.\/[^"']+)["']/g)].map(match => match[1]!.slice(2))
const isExternal = (id: string) => external.some(name => name.endsWith('/*') ? id.startsWith(name.slice(0, -1)) : id === name)
/** 0.47.0: the bundle as a site's Vite 8 build makes it, split at every `import()`, minified. */
async function measureRolldown(file: string, target: 'browser' | 'node') {
  const build = await rolldown({input: file, external: isExternal, platform: target, logLevel: 'silent', treeshake: true,
    transform: {define: {'process.env.NODE_ENV': '"production"'}}})
  try {
    const {output} = await build.generate({format: 'esm', minify: true})
    const chunks = new Map(output.filter(item => item.type === 'chunk').map(chunk => [chunk.fileName, chunk]))
    let bytes = 0, gzip = 0, initialBytes = 0, initialGzip = 0
    for (const chunk of chunks.values()) {
      bytes += Buffer.byteLength(chunk.code)
      gzip += compressedSize(chunk.code, {encoding: 'gzip'})
    }
    const seen = new Set<string>(), stack = [...chunks.values()].filter(chunk => chunk.isEntry).map(chunk => chunk.fileName)
    while (stack.length) {
      const name = stack.pop()!
      if (seen.has(name) || !chunks.has(name)) continue
      seen.add(name)
      const chunk = chunks.get(name)!
      initialBytes += Buffer.byteLength(chunk.code)
      initialGzip += compressedSize(chunk.code, {encoding: 'gzip'})
      stack.push(...chunk.imports)
    }
    return {bytes, gzip, initialBytes, initialGzip}
  } catch (error) {
    return {error: String((error as Error).message ?? error).split('\n')[0]}
  } finally {await build.close()}
}
async function measure(name: string, code: string, target: 'browser' | 'node' = 'browser') {
  const file = join(work, name.replace(/[^a-z0-9]+/gi, '_') + '.mjs')
  writeFileSync(file, code)
  if (bundler === 'rolldown') return measureRolldown(file, target)
  const options: Bun.BuildConfig = {entrypoints: [file], minify: true, target, format: 'esm', external, throw: false, define: {'process.env.NODE_ENV': '"production"'}}
  const result = await Bun.build(options)
  if (!result.success) return {error: result.logs.map(log => log.message).join('; ')}
  let bytes = 0, gzip = 0
  for (const output of result.outputs) {
    if (output.kind !== 'entry-point' && output.kind !== 'chunk') continue
    const data = Buffer.from(await output.arrayBuffer())
    bytes += data.length
    gzip += compressedSize(data, {encoding: 'gzip'})
  }
  // 0.35.0: what a page loads before the entry runs, apart from what it loads on demand. With code splitting each
  // `import()` target is a chunk of its own; the initial part is the entry and the chunks it imports statically.
  // `bytes` above counts both (the lazy loaders of `./integrations`, `./react/map-ui` or `/projections/catalog`).
  const split = await Bun.build({...options, splitting: true, outdir: join(work, 'split-' + name.replace(/[^a-z0-9]+/gi, '_'))})
  let initialBytes = 0, initialGzip = 0
  if (split.success) {
    const texts = new Map<string, string>()
    for (const output of split.outputs) if (output.kind === 'entry-point' || output.kind === 'chunk') texts.set(output.path.split(/[\\/]/).pop()!, await output.text())
    const entry = split.outputs.find(output => output.kind === 'entry-point')
    const seen = new Set<string>(), stack = entry ? [entry.path.split(/[\\/]/).pop()!] : []
    while (stack.length) {
      const chunk = stack.pop()!
      if (seen.has(chunk) || !texts.has(chunk)) continue
      seen.add(chunk)
      stack.push(...staticImports(texts.get(chunk)!))
    }
    for (const chunk of seen) {
      initialBytes += Buffer.byteLength(texts.get(chunk)!)
      initialGzip += compressedSize(texts.get(chunk)!, {encoding: 'gzip'})
    }
  }
  return {bytes, gzip, initialBytes, initialGzip}
}

/** The target of an entry, an export with a `*` (`./projections/*`) standing for each name it matches. */
function targetOf(entry: string) {
  if (pkg.exports[entry]) return pkg.exports[entry]
  for (const [pattern, target] of Object.entries(pkg.exports)) {
    const [head, tail] = pattern.split('*')
    if (tail === undefined || !entry.startsWith(head) || !entry.endsWith(tail)) continue
    const name = entry.slice(head.length, entry.length - tail.length)
    return {types: target.types.replace('*', name), import: target.import.replace('*', name)}
  }
}

const rows = []
/** Entries that run in Node. */
const nodeEntry = (entry: string) => entry === './server' || entry === './bundler' || entry === './site' ||
  entry === './production/cuda'
/** The names an entry exports, as rolldown reads them from its built module. */
async function exportNames(path: string, target: 'browser' | 'node') {
  const build = await rolldown({input: path, external: isExternal, platform: target, logLevel: 'silent'})
  try {
    const {output} = await build.generate({format: 'esm'})
    return output.flatMap(item => item.type === 'chunk' && item.isEntry ? item.exports : [])
  } finally {await build.close()}
}
/** Runs `tasks` with at most `width` at a time, in order of their results. */
async function pooled<T>(tasks: (() => Promise<T>)[], width: number): Promise<T[]> {
  const out: T[] = new Array(tasks.length)
  let next = 0
  await Promise.all(Array.from({length: Math.min(width, tasks.length)}, async () => {
    while (next < tasks.length) {const at = next++; out[at] = await tasks[at]()}
  }))
  return out
}
try {
  if (perExport) {
    const tasks: (() => Promise<{name: string} & Awaited<ReturnType<typeof measure>>>)[] = []
    for (const [entry, target] of Object.entries(pkg.exports)) {
      if (entry.includes('*') || !target.import.startsWith('./dist/') || (only && !entry.includes(only))) continue
      const path = join(root, target.import), platform = nodeEntry(entry) ? 'node' : 'browser'
      for (const symbol of await exportNames(path, platform)) {
        const name = `${entry} ${symbol}`, at = tasks.length
        tasks.push(async () => ({name, ...await measure(`export ${at} ${name}`, `export {${symbol === 'default' ? 'default' : symbol}} from ${JSON.stringify(path)}\n`, platform)}))
      }
    }
    rows.push(...await pooled(tasks, 6))
  } else {
  for (const [entry, target] of Object.entries(pkg.exports)) {
    // A pattern stands for many entries; the probes take some of them.
    if (entry.includes('*')) continue
    // `./perf` is a Node script that drives a browser, not code a site bundles.
    if (!target.import.startsWith('./dist/')) continue
    if (only && !entry.includes(only)) continue
    rows.push({name: entry, ...await measure('entry' + entry, `export * from ${JSON.stringify(join(root, target.import))}\n`, nodeEntry(entry) ? 'node' : 'browser')})
  }
  for (const [name, entry, symbols] of probes) {
    const target = targetOf(entry)
    if (!target || (only && !name.includes(only))) continue
    const exported = await import(join(root, target.import)).catch(() => null)
    if (exported && symbols.some(symbol => !(symbol in exported))) continue
    rows.push({name, probe: true, ...await measure('probe ' + name, `export {${symbols.join(', ')}} from ${JSON.stringify(join(root, target.import))}\n`, nodeEntry(entry) ? 'node' : 'browser')})
  }
  const at = (entry: string) => JSON.stringify(join(root, pkg.exports[entry].import))
  const registers = 'registerProjectionFrame' in (await import(join(root, pkg.exports['.'].import)).catch(() => ({})))
  for (const [name, symbol, frames] of frameProbes) {
    if (only && !name.includes(only)) continue
    const core = frames.filter(frame => CORE_FRAMES.includes(frame)), catalogue = frames.filter(frame => CATALOGUE_FRAMES.includes(frame))
    const code = `import {${symbol}} from ${at('./overlays')}\n` + (!registers ? '' :
      `import {registerProjectionFrame${core.map(frame => ', ' + frame).join('')}} from ${at('.')}\n` +
      (catalogue.length ? `import {${catalogue.join(', ')}} from ${at('./projections')}\n` : '') +
      `registerProjectionFrame(${frames.join(', ')})\n`) + `export {${symbol}}\n`
    rows.push({name, probe: true, ...await measure('frames ' + name, code)})
  }
  }
} finally {
  rmSync(join(work), {recursive: true, force: true})
}
if (json) console.log(JSON.stringify(rows))
else for (const row of rows) if (!perExport || !(row.gzip! < atLeast)) console.log(row.name.padEnd(52), row.error ?? `${row.bytes}\t${row.gzip}\tinitial ${row.initialBytes}\t${row.initialGzip}`)
