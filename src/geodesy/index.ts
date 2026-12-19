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
