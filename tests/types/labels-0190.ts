// 0.19.0 lib-labels (docs/labels-0190.md): what sites wrote with casts in 0.17.0 type-checks without them.
import {geoEqualEarth, geoOrthographic, type GeoProjection} from 'd3-geo'
import type {Feature, MultiPolygon, Polygon} from '../../src/core/geojson'
import {topologyToLayers, type Region, type RegionTopology} from '../../src/content/index.ts'
import {graticule} from '../../src/guides/index.ts'
import {graticuleLabelRequests, labelProjector, regionLabelAnchors, regionLabelCandidates, type LabelProjection} from '../../src/labels/index.ts'

// #116: a d3 GeoProjection is a LabelProjection.
const ortho: GeoProjection = geoOrthographic()
const asLabel: LabelProjection = ortho
labelProjector(ortho)
graticuleLabelRequests(graticule(), geoEqualEarth(), {measure: () => [10, 10]})
// A plain function still is one.
labelProjector(([x, y]: [number, number]) => [x, y])

// #136: regionLabelAnchors takes a Region's geometry, a Region, a Feature, readonly coordinates.
declare const topology: RegionTopology
const [layer] = topologyToLayers(topology)
const anchors = regionLabelAnchors(layer.regions[0].geometry)
declare const region: Region
regionLabelAnchors(region)
declare const feature: Feature<Polygon | MultiPolygon>
regionLabelAnchors(feature)
const frozen = {type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]]} as const
regionLabelAnchors(frozen)
regionLabelCandidates(anchors, ortho, 10, 10)
export {asLabel}
