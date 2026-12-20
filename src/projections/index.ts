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
import {definition as august} from './by-id/august'
import {definition as baker} from './by-id/baker'
import {definition as bottomley} from './by-id/bottomley'
import {definition as bromley} from './by-id/bromley'
import {definition as collignon} from './by-id/collignon'
import {definition as eisenlohr} from './by-id/eisenlohr'
import {definition as fahey} from './by-id/fahey'
import {definition as foucautSinusoidal} from './by-id/foucaut-sinusoidal'
import {definition as ginzburg4} from './by-id/ginzburg-4'
import {definition as ginzburg5} from './by-id/ginzburg-5'
import {definition as ginzburg8} from './by-id/ginzburg-8'
import {definition as guyou} from './by-id/guyou'
import {definition as hill} from './by-id/hill'
import {definition as homolosine} from './by-id/homolosine'
import {definition as hufnagel} from './by-id/hufnagel'
import {definition as hyperelliptical} from './by-id/hyperelliptical'
import {definition as lagrange} from './by-id/lagrange'
import {definition as larrivee} from './by-id/larrivee'
import {definition as laskowski} from './by-id/laskowski'
import {definition as rectangularPolyconic} from './by-id/rectangular-polyconic'
import {definition as vanDerGrinten2} from './by-id/van-der-grinten-2'
import {definition as vanDerGrinten3} from './by-id/van-der-grinten-3'
import {definition as interruptedHomolosine} from './by-id/interrupted-homolosine'
import {definition as interruptedMollweide} from './by-id/interrupted-mollweide'
import {definition as interruptedBoggs} from './by-id/interrupted-boggs'
import {definition as interruptedSinusoidal} from './by-id/interrupted-sinusoidal'
import {definition as berghaus} from './by-id/berghaus'
import {definition as peirceQuincuncial} from './by-id/peirce-quincuncial'
import {definition as gringortenQuincuncial} from './by-id/gringorten-quincuncial'
import {definition as wagner1} from './by-id/wagner-1'
import {definition as wagner2} from './by-id/wagner-2'
import {definition as wagner3} from './by-id/wagner-3'
import {definition as putninsP2} from './by-id/putnins-p2'
import {definition as putninsP3} from './by-id/putnins-p3'
import {definition as putninsP3p} from './by-id/putnins-p3p'
import {definition as putninsP4p} from './by-id/putnins-p4p'
import {definition as putninsP5} from './by-id/putnins-p5'
import {definition as putninsP5p} from './by-id/putnins-p5p'
import {definition as putninsP6} from './by-id/putnins-p6'
import {definition as putninsP6p} from './by-id/putnins-p6p'
import {definition as werenskiold1} from './by-id/werenskiold-1'
import {definition as kavrayskiy5} from './by-id/kavrayskiy-5'
import {definition as quarticAuthalic} from './by-id/quartic-authalic'
import {definition as mcbrydeThomasSine} from './by-id/mcbryde-thomas-sine'
import {definition as hatano} from './by-id/hatano'
import {definition as winkel1} from './by-id/winkel-1'
import {definition as hoboDyer} from './by-id/hobo-dyer'
import {definition as trystanEdwards} from './by-id/trystan-edwards'
import {definition as smythEqualSurface} from './by-id/smyth-equal-surface'
import {definition as balthasart} from './by-id/balthasart'
import {definition as toblerWorldInASquare} from './by-id/tobler-world-in-a-square'
import {definition as braun} from './by-id/braun'
import {definition as gallIsographic} from './by-id/gall-isographic'
import {definition as cassini} from './by-id/cassini'
import {definition as transverseCylindricalEqualArea} from './by-id/transverse-cylindrical-equal-area'
import {definition as airy} from './by-id/airy'
import {definition as nicolosi} from './by-id/nicolosi'
import {definition as ginzburg6} from './by-id/ginzburg-6'
import {definition as ginzburg9} from './by-id/ginzburg-9'
import {definition as eckertGreifendorff} from './by-id/eckert-greifendorff'

export type {ProjectionDefinition, ProjectionFamily, ProjectionProperty, UnitBounds, InterruptedLayout, RawRows} from '../core/projection'
export {registerProjection, registeredProjections, projectionDefinition, coreProjectionDefinitions, fitZoom, matchZoom} from '../core/projection'
export * from '../core/projectionNames'
export {measureUnitBounds, measuredBounds} from './bounds'
export {measureCentreScale} from './centreScale'
export {registerProjectionFrame, registeredProjectionFrames, equalEarthFrame, mercatorFrame, orthographicFrame, equirectangularFrame, naturalEarthFrame, type ProjectionFrame, type FrameReading, type FrameBox} from '../core/frames'
export {stereographicFrame, azimuthalEqualAreaFrame, azimuthalEquidistantFrame, gnomonicFrame, sinusoidalFrame, mollweideFrame, eckert4Frame, robinsonFrame, winkelTripelFrame, conicConformalFrame, conicEqualAreaFrame, conicEquidistantFrame, transverseMercatorFrame,
  bakerFrame, bromleyFrame, faheyFrame, homolosineFrame, interruptedHomolosineFrame, interruptedMollweideFrame, interruptedBoggsFrame, interruptedSinusoidalFrame, berghausFrame, peirceQuincuncialFrame, gringortenQuincuncialFrame, eckert1Frame, eckert2Frame, eckert3Frame, eckert5Frame, eckert6Frame, wagner4Frame, wagner6Frame, kavrayskiy7Frame, naturalEarth2Frame, pattersonFrame, timesFrame, crasterParabolicFrame, boggsEumorphicFrame, foucautFrame, mtFlatPolarParabolicFrame, mtFlatPolarQuarticFrame, mtFlatPolarSinusoidalFrame, nellHammerFrame, millerFrame,
  wagner1Frame, wagner2Frame, wagner3Frame, putninsP2Frame, putninsP3Frame, putninsP3pFrame, putninsP4pFrame, putninsP5Frame, putninsP5pFrame, putninsP6Frame, putninsP6pFrame, werenskiold1Frame, kavrayskiy5Frame, quarticAuthalicFrame, mcbrydeThomasSineFrame, winkel1Frame, gallIsographicFrame} from './frames'
export {lobeClip, lobeOf, seamsOfLobes, interruptedRaw, lobedProjection, lobeReading, gridReading, interruptedFrame, defineInterruptedProjection, type SeamLayout, type Lobe, type Lobes, type LobeClip, type InterruptedOptions} from './lobes'
export {quincuncialStar, quincuncialSeams, berghausStar, berghausSeams} from './star'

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
  august, baker, bottomley, bromley, collignon, eisenlohr, fahey, foucautSinusoidal,
  ginzburg4, ginzburg5, ginzburg8, guyou, hill, homolosine, hufnagel,
  hyperelliptical, lagrange, larrivee, laskowski, rectangularPolyconic, vanDerGrinten2, vanDerGrinten3, interruptedHomolosine,
  interruptedMollweide, interruptedBoggs, interruptedSinusoidal, berghaus, peirceQuincuncial, gringortenQuincuncial,
  wagner1, wagner2, wagner3, putninsP2, putninsP3, putninsP3p, putninsP4p, putninsP5, putninsP5p, putninsP6,
  putninsP6p, werenskiold1, kavrayskiy5, quarticAuthalic, mcbrydeThomasSine, hatano, winkel1, hoboDyer,
  trystanEdwards, smythEqualSurface, balthasart, toblerWorldInASquare, braun, gallIsographic, cassini,
  transverseCylindricalEqualArea, airy, nicolosi, ginzburg6, ginzburg9, eckertGreifendorff,
]

/** Register the catalogue (or the given ids of it) with createProjection; registering twice is harmless. */
export function registerExtendedProjections(ids?: readonly ExtendedProjectionId[]): void {
  for (const definition of extendedProjections) if (!ids || ids.includes(definition.id as ExtendedProjectionId)) registerProjection(definition)
}
/** The core five and the catalogue, in that order. */
export const projectionCatalog: readonly ProjectionDefinition[] = /*#__PURE__*/ coreProjectionDefinitions.concat(extendedProjections)
