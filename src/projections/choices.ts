// Every choice of the catalogue, in one list: `projectionChoices`, and with it the loaders of all 79 (0.37.0: a module
// of its own, apart from the choices it lists and from the lookups of `./choice`).
import {equalEarthChoice} from './choices/equal-earth'
import {mercatorChoice} from './choices/mercator'
import {orthographicChoice} from './choices/orthographic'
import {equirectangularChoice} from './choices/equirectangular'
import {naturalEarthChoice} from './choices/natural-earth'
import {azimuthalEqualAreaChoice} from './choices/azimuthal-equal-area'
import {azimuthalEquidistantChoice} from './choices/azimuthal-equidistant'
import {stereographicChoice} from './choices/stereographic'
import {gnomonicChoice} from './choices/gnomonic'
import {satelliteChoice} from './choices/satellite'
import {conicConformalChoice} from './choices/conic-conformal'
import {conicEqualAreaChoice} from './choices/conic-equal-area'
import {conicEquidistantChoice} from './choices/conic-equidistant'
import {transverseMercatorChoice} from './choices/transverse-mercator'
import {millerChoice} from './choices/miller'
import {gallStereographicChoice} from './choices/gall-stereographic'
import {lambertCylindricalEqualAreaChoice} from './choices/lambert-cylindrical-equal-area'
import {behrmannChoice} from './choices/behrmann'
import {gallPetersChoice} from './choices/gall-peters'
import {mollweideChoice} from './choices/mollweide'
import {robinsonChoice} from './choices/robinson'
import {winkelTripelChoice} from './choices/winkel-tripel'
import {eckert1Choice} from './choices/eckert-1'
import {eckert2Choice} from './choices/eckert-2'
import {eckert3Choice} from './choices/eckert-3'
import {eckert4Choice} from './choices/eckert-4'
import {eckert5Choice} from './choices/eckert-5'
import {eckert6Choice} from './choices/eckert-6'
import {hammerChoice} from './choices/hammer'
import {aitoffChoice} from './choices/aitoff'
import {sinusoidalChoice} from './choices/sinusoidal'
import {wagner4Choice} from './choices/wagner-4'
import {wagner6Choice} from './choices/wagner-6'
import {wagner7Choice} from './choices/wagner-7'
import {wagner8Choice} from './choices/wagner-8'
import {kavrayskiy7Choice} from './choices/kavrayskiy-7'
import {naturalEarth2Choice} from './choices/natural-earth-2'
import {pattersonChoice} from './choices/patterson'
import {timesChoice} from './choices/times'
import {crasterParabolicChoice} from './choices/craster-parabolic'
import {boggsEumorphicChoice} from './choices/boggs-eumorphic'
import {foucautChoice} from './choices/foucaut'
import {loximuthalChoice} from './choices/loximuthal'
import {mtFlatPolarParabolicChoice} from './choices/mt-flat-polar-parabolic'
import {mtFlatPolarQuarticChoice} from './choices/mt-flat-polar-quartic'
import {mtFlatPolarSinusoidalChoice} from './choices/mt-flat-polar-sinusoidal'
import {nellHammerChoice} from './choices/nell-hammer'
import {vanDerGrintenChoice} from './choices/van-der-grinten'
import {bonneChoice} from './choices/bonne'
import {polyconicChoice} from './choices/polyconic'
import {augustChoice} from './choices/august'
import {bakerChoice} from './choices/baker'
import {bottomleyChoice} from './choices/bottomley'
import {bromleyChoice} from './choices/bromley'
import {collignonChoice} from './choices/collignon'
import {eisenlohrChoice} from './choices/eisenlohr'
import {faheyChoice} from './choices/fahey'
import {foucautSinusoidalChoice} from './choices/foucaut-sinusoidal'
import {ginzburg4Choice} from './choices/ginzburg-4'
import {ginzburg5Choice} from './choices/ginzburg-5'
import {ginzburg8Choice} from './choices/ginzburg-8'
import {guyouChoice} from './choices/guyou'
import {hillChoice} from './choices/hill'
import {homolosineChoice} from './choices/homolosine'
import {hufnagelChoice} from './choices/hufnagel'
import {hyperellipticalChoice} from './choices/hyperelliptical'
import {lagrangeChoice} from './choices/lagrange'
import {larriveeChoice} from './choices/larrivee'
import {laskowskiChoice} from './choices/laskowski'
import {rectangularPolyconicChoice} from './choices/rectangular-polyconic'
import {vanDerGrinten2Choice} from './choices/van-der-grinten-2'
import {vanDerGrinten3Choice} from './choices/van-der-grinten-3'
import {interruptedHomolosineChoice} from './choices/interrupted-homolosine'
import {interruptedMollweideChoice} from './choices/interrupted-mollweide'
import {interruptedBoggsChoice} from './choices/interrupted-boggs'
import {interruptedSinusoidalChoice} from './choices/interrupted-sinusoidal'
import {berghausChoice} from './choices/berghaus'
import {peirceQuincuncialChoice} from './choices/peirce-quincuncial'
import {gringortenQuincuncialChoice} from './choices/gringorten-quincuncial'
import type {ProjectionChoice} from './choice'

/** Every choice: the core five, then the catalogue of `/projections`, in the order of `projectionCatalog` (all the loaders). */
export const projectionChoices: readonly ProjectionChoice[] = [
  equalEarthChoice, mercatorChoice, orthographicChoice, equirectangularChoice, naturalEarthChoice, azimuthalEqualAreaChoice,
  azimuthalEquidistantChoice, stereographicChoice, gnomonicChoice, satelliteChoice, conicConformalChoice, conicEqualAreaChoice,
  conicEquidistantChoice, transverseMercatorChoice, millerChoice, gallStereographicChoice, lambertCylindricalEqualAreaChoice, behrmannChoice,
  gallPetersChoice, mollweideChoice, robinsonChoice, winkelTripelChoice, eckert1Choice, eckert2Choice,
  eckert3Choice, eckert4Choice, eckert5Choice, eckert6Choice, hammerChoice, aitoffChoice,
  sinusoidalChoice, wagner4Choice, wagner6Choice, wagner7Choice, wagner8Choice, kavrayskiy7Choice,
  naturalEarth2Choice, pattersonChoice, timesChoice, crasterParabolicChoice, boggsEumorphicChoice, foucautChoice,
  loximuthalChoice, mtFlatPolarParabolicChoice, mtFlatPolarQuarticChoice, mtFlatPolarSinusoidalChoice, nellHammerChoice, vanDerGrintenChoice,
  bonneChoice, polyconicChoice, augustChoice, bakerChoice, bottomleyChoice, bromleyChoice,
  collignonChoice, eisenlohrChoice, faheyChoice, foucautSinusoidalChoice, ginzburg4Choice, ginzburg5Choice,
  ginzburg8Choice, guyouChoice, hillChoice, homolosineChoice, hufnagelChoice, hyperellipticalChoice,
  lagrangeChoice, larriveeChoice, laskowskiChoice, rectangularPolyconicChoice, vanDerGrinten2Choice, vanDerGrinten3Choice,
  interruptedHomolosineChoice, interruptedMollweideChoice, interruptedBoggsChoice, interruptedSinusoidalChoice, berghausChoice, peirceQuincuncialChoice,
  gringortenQuincuncialChoice,
]
