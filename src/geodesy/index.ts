// Geodesy with an explicit body: spherical measures for a radius in metres, and geodesics after Karney on an
// ellipsoid given by its equatorial radius and flattening. Nothing here assumes the Earth.
export * from './sphere'
export {polarCap, sphereSignedDistance, sphereInsideBy} from './sphereRegion'
export type {PolarEdge, PolarCapOptions} from './sphereRegion'
export {windPolygonForD3} from './sphereWinding'
export type {PolarCap} from './sphereWinding'
export {Ellipsoid, WGS84, geodesicPolygonArea} from './ellipsoid'
export type {EllipsoidShape, GeodesicInverse, GeodesicDirect} from './ellipsoid'
export {geodesicPath, geodesicPathLength, geodesicLine} from './ellipsoidPath'
export type {GeodesicLeg, GeodesicPath, GeodesicLineOptions} from './ellipsoidPath'
export {triaxialGeodesicCut, triaxialGeodesicDirect, triaxialGeodesicInverse} from './triaxial'
export type {TriaxialBody, TriaxialGeodesicCut, TriaxialGeodesicDirect, TriaxialGeodesicInverse} from './triaxial'
// 0.49: perimeter and signed area of a geodesic ring (docs/guides/projection-tools.md). The rhumb lines, the
// transverse Mercator (UTM), datum transformations and the auxiliary latitudes have entries of their own.
export {geodesicRingPerimeter, geodesicRingMeasure, geodesicPolygonPerimeter} from './ellipsoidPolygon'
export type {GeodesicRingMeasure} from './ellipsoidPolygon'
