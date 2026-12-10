// Geodesy with an explicit body: spherical measures for a radius in metres, and geodesics after Karney on an
// ellipsoid given by its equatorial radius and flattening. Nothing here assumes the Earth.
export * from './sphere'
export {Ellipsoid, WGS84, geodesicPolygonArea} from './ellipsoid'
export type {EllipsoidShape, GeodesicInverse, GeodesicDirect} from './ellipsoid'
export {triaxialGeodesicDirect, triaxialGeodesicInverse} from './triaxial'
export type {TriaxialBody, TriaxialGeodesicDirect, TriaxialGeodesicInverse} from './triaxial'
