// Label layout (0.17.0): one collision set for region, point, line and graticule labels, each with candidate
// positions ranked by cost, placed by category and priority over a grid index. Extension points: any function that
// returns candidates is a generator, `cost` re-ranks them, `index` replaces the collision index, `order`/`compare` the
// ranking. The older label functions (`placeMapLabels`, `graticuleLabels`, the region painter's labels) are unchanged.
export {layoutLabels, gridLabelIndex, listLabelIndex, placedLabelBoxes, REGIONS_FIRST, POINTS_FIRST,
  type LabelBox, type LabelCandidates, type LabelRequest, type PlacedLabel, type LabelIndex, type LabelIndexFactory,
  type LabelCost, type LabelLayoutOptions, type LabelMarkers, type LabelMarkerCount} from './layout'
export {labelProjector, labelLineRuns, pointLabelCandidates, lineLabelCandidates, mapLabelCandidates, MAP_LABEL_LAYOUT, MAP_LABEL_HEIGHT, POINT_LABEL_POSITIONS, offsetLabelCandidates, nudgeOffsets,
  type LabelOffset, type LabelProjection, type LabelProjector, type LabelStreamSink, type PointLabelPosition, type PointLabelOptions, type LineLabelOptions} from './candidates'
export {regionLabelAnchors, regionLabelCandidates,
  type RegionLabelAnchor, type RegionLabelGeometry, type RegionLabelSource, type RegionAnchorGenerator, type RegionAnchorOptions, type RegionCandidateOptions} from './regions'
export {graticuleLabelRequests, graticuleRuns, graticuleProjectionCache, type GraticuleRimMode, type GraticuleLabelData, type GraticuleRequestOptions, type GraticuleEdge,
  type GraticuleProjectionCache} from './graticule'
// Text along curves and turned text (0.18.0): a box round each glyph (`LabelRequest.parts`), so the grid index serves.
export {curvedLabelCandidates, glyphAdvances, drawGlyphs, type CurvedLabelCandidates, type CurvedLabelOptions, type DrawGlyphsOptions} from './curved'
// River and range names from lines in the frame's positions (0.25.0).
export {curvedLineLabelCandidates, smoothRun, type CurvedLabelLine, type CurvedLineLabelOptions} from './curved'
// Labels across the frames of a gesture (0.19.0, #122, #148): the last layout kept, only what moved in, out or changed
// laid out again; cheaper modes while interacting. Fallbacks before a label is given up (#118). Region names from the
// part of a region on the canvas (#152).
export {createLabelLayoutCache, type LabelLayoutCache, type LabelLayoutCacheOptions, type LabelLayoutCacheCall, type LabelLayoutCacheStats,
  type LabelLayoutMode, type LabelInteraction} from './cache'
export {withFallbacks, shrinkOrShift, labelVariant, type LabelVariant, type LabelFallbackOptions} from './fallback'
export {visibleRegionLabelCandidates, visibleRegionPieces, piecePole, type VisibleRegionOptions} from './visible'
export {labelMarkers} from './markers'
export {createDiscIndex, type DiscIndex} from './discIndex'
// One label set per frame (0.25.0): painters' region names, places, lines and the graticule, markers, one layout.
export {createMapLabels, drawMapLabel, mapLabelKey, type MapLabels, type MapLabelData, type MapLabelCurve, type MapLabelLayoutOptions, type MapLabelStyle,
  type MapPointLabelOptions, type MapRegionLabelOptions, type LabelAnchorSource, type HandedRegionLabel} from './compose'
export {estimateTextWidth, type TextWidthEstimate} from './measure'
export {regionAnchorRadius} from './regions'
// Names of areas without a region painter, names along lines in one step, and placed labels for SVG and the DOM (0.26.0).
export {addAreaLabels, areaLabelAnchors, type AreaLabelItem, type AreaLabelOptions, type AreaLabelSource} from './areas'
export {addCurvedLineLabels, drawCurvedLabel, type CurvedNameItem, type CurvedNameOptions, type CurvedNameSource, type CurvedLabelStyle} from './curvedNames'
export {svgLabel, svgCurvedLabel, svgLabelPaint, type SvgLabelPaint, type SvgLabel, type SvgLabelOptions, type SvgGlyph, type SvgCurvedLabel} from './svg'
