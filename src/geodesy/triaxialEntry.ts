// The triaxial geodesy in one entry, `@dajiaohuang/orbcraft/geodesy/triaxial` (since 0.15.9, #45): geodesics, cut
// points, lengths, areas, rhumb lines and circles on the body of `triaxialEllipsoid` (from /guides, the body
// `nightHemisphere`, `scaleBar` and `triaxialDistortion` take). `/geodesy` keeps exporting the three geodesic functions
// it had (0.15.5–0.15.8); what is new in 0.15.9 is here only, so that an import of all of `/geodesy` carries none of it.
// As all of /geodesy, it rests on d3-geo and the core types alone.
export {triaxialGeodesicCut, triaxialGeodesicDirect, triaxialGeodesicInverse} from './triaxial'
export type {TriaxialBody, TriaxialGeodesicCut, TriaxialGeodesicDirect, TriaxialGeodesicInverse} from './triaxial'
export {triaxialGeodesicCircle, triaxialGeodesicLine, triaxialLength, triaxialPolygonArea, triaxialSurfaceArea} from './triaxialMeasure'
export type {TriaxialMeasure} from './triaxialMeasure'
export {triaxialRhumbDestination, triaxialRhumbInverse} from './triaxialRhumb'
export type {TriaxialRhumb} from './triaxialRhumb'
