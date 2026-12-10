// The frames of the catalogue's maps whose formula the view culling knows (`ProjectionFrame`). Each lives with the
// definition that carries it (`by-id/<id>.ts`, the entry `/projections/<id>`), so that registering one map brings
// its formula and no other; this module gathers them.
export {stereographicFrame} from './by-id/stereographic'
export {azimuthalEqualAreaFrame} from './by-id/azimuthal-equal-area'
export {azimuthalEquidistantFrame} from './by-id/azimuthal-equidistant'
export {gnomonicFrame} from './by-id/gnomonic'
export {sinusoidalFrame} from './by-id/sinusoidal'
export {mollweideFrame} from './by-id/mollweide'
export {eckert4Frame} from './by-id/eckert-4'
export {robinsonFrame} from './by-id/robinson'
export {winkelTripelFrame} from './by-id/winkel-tripel'
export {conicConformalFrame} from './by-id/conic-conformal'
export {conicEqualAreaFrame} from './by-id/conic-equal-area'
export {conicEquidistantFrame} from './by-id/conic-equidistant'
export {transverseMercatorFrame} from './by-id/transverse-mercator'
