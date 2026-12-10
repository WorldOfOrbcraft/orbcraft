// The projection catalogue beyond the core five: d3-geo's own and the stable, invertible ones of d3-geo-projection.
// Each definition is a module of its own (`by-id/<id>.ts`), also published as `/projections/<id>` for a page that
// loads one or two of them on demand; this entry holds them all.
import {coreProjectionDefinitions, type ProjectionDefinition} from '../core/projection'
import {registerProjection} from '../core/projectionRegistry'
import type {ExtendedProjectionId} from '../core/types'
import {definition as azimuthalEqualArea} from './by-id/azimuthal-equal-area'
import {definition as azimuthalEquidistant} from './by-id/azimuthal-equidistant'
import {definition as stereographic} from './by-id/stereographic'
import {definition as gnomonic} from './by-id/gnomonic'
import {definition as satellite} from './by-id/satellite'
import {definition as conicConformal} from './by-id/conic-conformal'
import {definition as conicEqualArea} from './by-id/conic-equal-area'
import {definition as conicEquidistant} from './by-id/conic-equidistant'
import {definition as transverseMercator} from './by-id/transverse-mercator'
import {definition as miller} from './by-id/miller'
import {definition as gallStereographic} from './by-id/gall-stereographic'
import {definition as lambertCylindricalEqualArea} from './by-id/lambert-cylindrical-equal-area'
import {definition as behrmann} from './by-id/behrmann'
import {definition as gallPeters} from './by-id/gall-peters'
import {definition as mollweide} from './by-id/mollweide'
import {definition as robinson} from './by-id/robinson'
import {definition as winkelTripel} from './by-id/winkel-tripel'
import {definition as eckert1} from './by-id/eckert-1'
import {definition as eckert2} from './by-id/eckert-2'
import {definition as eckert3} from './by-id/eckert-3'
import {definition as eckert4} from './by-id/eckert-4'
import {definition as eckert5} from './by-id/eckert-5'
import {definition as eckert6} from './by-id/eckert-6'
import {definition as hammer} from './by-id/hammer'
import {definition as aitoff} from './by-id/aitoff'
import {definition as sinusoidal} from './by-id/sinusoidal'
import {definition as wagner4} from './by-id/wagner-4'
import {definition as wagner6} from './by-id/wagner-6'
import {definition as wagner7} from './by-id/wagner-7'
import {definition as wagner8} from './by-id/wagner-8'
import {definition as kavrayskiy7} from './by-id/kavrayskiy-7'
import {definition as naturalEarth2} from './by-id/natural-earth-2'
import {definition as patterson} from './by-id/patterson'
import {definition as times} from './by-id/times'
import {definition as crasterParabolic} from './by-id/craster-parabolic'
import {definition as boggsEumorphic} from './by-id/boggs-eumorphic'
import {definition as foucaut} from './by-id/foucaut'
import {definition as loximuthal} from './by-id/loximuthal'
import {definition as mtFlatPolarParabolic} from './by-id/mt-flat-polar-parabolic'
import {definition as mtFlatPolarQuartic} from './by-id/mt-flat-polar-quartic'
import {definition as mtFlatPolarSinusoidal} from './by-id/mt-flat-polar-sinusoidal'
import {definition as nellHammer} from './by-id/nell-hammer'
import {definition as vanDerGrinten} from './by-id/van-der-grinten'
import {definition as bonne} from './by-id/bonne'
import {definition as polyconic} from './by-id/polyconic'

export type {ProjectionDefinition, ProjectionFamily, ProjectionProperty, UnitBounds} from '../core/projection'
export {registerProjection, registeredProjections, projectionDefinition, coreProjectionDefinitions, fitZoom, matchZoom} from '../core/projection'
export * from '../core/projectionNames'
export {measureUnitBounds, measuredBounds} from './bounds'
export {measureCentreScale} from './centreScale'
export {registerProjectionFrame, registeredProjectionFrames, equalEarthFrame, mercatorFrame, orthographicFrame, equirectangularFrame, naturalEarthFrame, type ProjectionFrame, type FrameReading, type FrameBox} from '../core/frames'
export {stereographicFrame, azimuthalEqualAreaFrame, azimuthalEquidistantFrame, gnomonicFrame, sinusoidalFrame, mollweideFrame, eckert4Frame, robinsonFrame, winkelTripelFrame, conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame, transverseMercatorFrame} from './frames'

/**
 * Every projection here has an inverse, so it can be panned, zoomed about a point, picked and drawn as a terrain
 * raster. Parameters are d3's defaults unless the name says otherwise (the standard parallel of Behrmann and
 * Gall–Peters, Gall's stereographic); the conic ones keep d3's default standard parallels.
 */
export const extendedProjections: readonly ProjectionDefinition[] = [
  azimuthalEqualArea, azimuthalEquidistant, stereographic, gnomonic, satellite, conicConformal, conicEqualArea,
  conicEquidistant, transverseMercator, miller, gallStereographic, lambertCylindricalEqualArea, behrmann, gallPeters,
  mollweide, robinson, winkelTripel, eckert1, eckert2, eckert3, eckert4, eckert5, eckert6, hammer, aitoff,
  sinusoidal, wagner4, wagner6, wagner7, wagner8, kavrayskiy7, naturalEarth2, patterson, times, crasterParabolic,
  boggsEumorphic, foucaut, loximuthal, mtFlatPolarParabolic, mtFlatPolarQuartic, mtFlatPolarSinusoidal, nellHammer,
  vanDerGrinten, bonne, polyconic,
]

/** Register the catalogue (or the given ids of it) with createProjection; registering twice is harmless. */
export function registerExtendedProjections(ids?: readonly ExtendedProjectionId[]): void {
  for (const definition of extendedProjections) if (!ids || ids.includes(definition.id as ExtendedProjectionId)) registerProjection(definition)
}
/** The core five and the catalogue, in that order. */
export const projectionCatalog: readonly ProjectionDefinition[] = /*#__PURE__*/ coreProjectionDefinitions.concat(extendedProjections)
