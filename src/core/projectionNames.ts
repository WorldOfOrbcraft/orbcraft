// Names, families and properties of every projection of the core and of `/projections`, as plain data: a page that
// lists the projections a reader may choose (a menu, a legend) takes these without any d3 projection. Kept equal to
// the definitions by a unit test.
import type {ProjectionDefinition} from './projection'
import type {CoreProjectionId, ExtendedProjectionId} from './types'

/** What a menu needs to name a projection: no `create`, no bounds. */
export type ProjectionName = Pick<ProjectionDefinition, 'id' | 'name' | 'family' | 'properties'>
/** The name of a projection alone, in English and Chinese: the `name` of its ProjectionName. */
export type ProjectionLabel = ProjectionDefinition['name']

// Two constants for each projection, its id in camel case and `Label`, then `Name` (`equal-earth` → `equalEarthLabel`,
// `equalEarthName`): a page that names a few projections imports those and its bundle carries those alone; the tables
// below hold the same objects. A `Label` is the name alone ({en, zh}, no id, family or properties), for a page that
// knows its ids and shows only the names; it equals the `name` of the `Name` (a literal of its own, so that neither
// constant brings the other to a bundle).
// 0.37.0: each projection's two constants are a module of their own (`./names/<id>`), and this module holds the tables.
// A bundler puts a module in one chunk with every statement any page uses of it; with the 79 names and the tables in
// one module, a page whose map route named four (through `/projections/catalog`) and whose later chunk read
// `projectionNames` loaded all 79 on the route (evo-neon: 3.02 KiB gzip of its map route).
import {equalEarthLabel, equalEarthName} from './names/equal-earth'
import {mercatorLabel, mercatorName} from './names/mercator'
import {orthographicLabel, orthographicName} from './names/orthographic'
import {equirectangularLabel, equirectangularName} from './names/equirectangular'
import {naturalEarthLabel, naturalEarthName} from './names/natural-earth'
import {azimuthalEqualAreaLabel, azimuthalEqualAreaName} from './names/azimuthal-equal-area'
import {azimuthalEquidistantLabel, azimuthalEquidistantName} from './names/azimuthal-equidistant'
import {stereographicLabel, stereographicName} from './names/stereographic'
import {gnomonicLabel, gnomonicName} from './names/gnomonic'
import {satelliteLabel, satelliteName} from './names/satellite'
import {conicConformalLabel, conicConformalName} from './names/conic-conformal'
import {conicEqualAreaLabel, conicEqualAreaName} from './names/conic-equal-area'
import {conicEquidistantLabel, conicEquidistantName} from './names/conic-equidistant'
import {transverseMercatorLabel, transverseMercatorName} from './names/transverse-mercator'
import {millerLabel, millerName} from './names/miller'
import {gallStereographicLabel, gallStereographicName} from './names/gall-stereographic'
import {lambertCylindricalEqualAreaLabel, lambertCylindricalEqualAreaName} from './names/lambert-cylindrical-equal-area'
import {behrmannLabel, behrmannName} from './names/behrmann'
import {gallPetersLabel, gallPetersName} from './names/gall-peters'
import {mollweideLabel, mollweideName} from './names/mollweide'
import {robinsonLabel, robinsonName} from './names/robinson'
import {winkelTripelLabel, winkelTripelName} from './names/winkel-tripel'
import {eckert1Label, eckert1Name} from './names/eckert-1'
import {eckert2Label, eckert2Name} from './names/eckert-2'
import {eckert3Label, eckert3Name} from './names/eckert-3'
import {eckert4Label, eckert4Name} from './names/eckert-4'
import {eckert5Label, eckert5Name} from './names/eckert-5'
import {eckert6Label, eckert6Name} from './names/eckert-6'
import {hammerLabel, hammerName} from './names/hammer'
import {aitoffLabel, aitoffName} from './names/aitoff'
import {sinusoidalLabel, sinusoidalName} from './names/sinusoidal'
import {wagner4Label, wagner4Name} from './names/wagner-4'
import {wagner6Label, wagner6Name} from './names/wagner-6'
import {wagner7Label, wagner7Name} from './names/wagner-7'
import {wagner8Label, wagner8Name} from './names/wagner-8'
import {kavrayskiy7Label, kavrayskiy7Name} from './names/kavrayskiy-7'
import {naturalEarth2Label, naturalEarth2Name} from './names/natural-earth-2'
import {pattersonLabel, pattersonName} from './names/patterson'
import {timesLabel, timesName} from './names/times'
import {crasterParabolicLabel, crasterParabolicName} from './names/craster-parabolic'
import {boggsEumorphicLabel, boggsEumorphicName} from './names/boggs-eumorphic'
import {foucautLabel, foucautName} from './names/foucaut'
import {loximuthalLabel, loximuthalName} from './names/loximuthal'
import {mtFlatPolarParabolicLabel, mtFlatPolarParabolicName} from './names/mt-flat-polar-parabolic'
import {mtFlatPolarQuarticLabel, mtFlatPolarQuarticName} from './names/mt-flat-polar-quartic'
import {mtFlatPolarSinusoidalLabel, mtFlatPolarSinusoidalName} from './names/mt-flat-polar-sinusoidal'
import {nellHammerLabel, nellHammerName} from './names/nell-hammer'
import {vanDerGrintenLabel, vanDerGrintenName} from './names/van-der-grinten'
import {bonneLabel, bonneName} from './names/bonne'
import {polyconicLabel, polyconicName} from './names/polyconic'
import {augustLabel, augustName} from './names/august'
import {bakerLabel, bakerName} from './names/baker'
import {bottomleyLabel, bottomleyName} from './names/bottomley'
import {bromleyLabel, bromleyName} from './names/bromley'
import {collignonLabel, collignonName} from './names/collignon'
import {eisenlohrLabel, eisenlohrName} from './names/eisenlohr'
import {faheyLabel, faheyName} from './names/fahey'
import {foucautSinusoidalLabel, foucautSinusoidalName} from './names/foucaut-sinusoidal'
import {ginzburg4Label, ginzburg4Name} from './names/ginzburg-4'
import {ginzburg5Label, ginzburg5Name} from './names/ginzburg-5'
import {ginzburg8Label, ginzburg8Name} from './names/ginzburg-8'
import {guyouLabel, guyouName} from './names/guyou'
import {hillLabel, hillName} from './names/hill'
import {homolosineLabel, homolosineName} from './names/homolosine'
import {hufnagelLabel, hufnagelName} from './names/hufnagel'
import {hyperellipticalLabel, hyperellipticalName} from './names/hyperelliptical'
import {lagrangeLabel, lagrangeName} from './names/lagrange'
import {larriveeLabel, larriveeName} from './names/larrivee'
import {laskowskiLabel, laskowskiName} from './names/laskowski'
import {rectangularPolyconicLabel, rectangularPolyconicName} from './names/rectangular-polyconic'
import {vanDerGrinten2Label, vanDerGrinten2Name} from './names/van-der-grinten-2'
import {vanDerGrinten3Label, vanDerGrinten3Name} from './names/van-der-grinten-3'
import {interruptedHomolosineLabel, interruptedHomolosineName} from './names/interrupted-homolosine'
import {interruptedMollweideLabel, interruptedMollweideName} from './names/interrupted-mollweide'
import {interruptedBoggsLabel, interruptedBoggsName} from './names/interrupted-boggs'
import {interruptedSinusoidalLabel, interruptedSinusoidalName} from './names/interrupted-sinusoidal'
import {berghausLabel, berghausName} from './names/berghaus'
import {peirceQuincuncialLabel, peirceQuincuncialName} from './names/peirce-quincuncial'
import {gringortenQuincuncialLabel, gringortenQuincuncialName} from './names/gringorten-quincuncial'
import {wagner1Label, wagner1Name} from './names/wagner-1'
import {wagner2Label, wagner2Name} from './names/wagner-2'
import {wagner3Label, wagner3Name} from './names/wagner-3'
import {putninsP2Label, putninsP2Name} from './names/putnins-p2'
import {putninsP3Label, putninsP3Name} from './names/putnins-p3'
import {putninsP3pLabel, putninsP3pName} from './names/putnins-p3p'
import {putninsP4pLabel, putninsP4pName} from './names/putnins-p4p'
import {putninsP5Label, putninsP5Name} from './names/putnins-p5'
import {putninsP5pLabel, putninsP5pName} from './names/putnins-p5p'
import {putninsP6Label, putninsP6Name} from './names/putnins-p6'
import {putninsP6pLabel, putninsP6pName} from './names/putnins-p6p'
import {werenskiold1Label, werenskiold1Name} from './names/werenskiold-1'
import {kavrayskiy5Label, kavrayskiy5Name} from './names/kavrayskiy-5'
import {quarticAuthalicLabel, quarticAuthalicName} from './names/quartic-authalic'
import {mcbrydeThomasSineLabel, mcbrydeThomasSineName} from './names/mcbryde-thomas-sine'
import {hatanoLabel, hatanoName} from './names/hatano'
import {winkel1Label, winkel1Name} from './names/winkel-1'
import {hoboDyerLabel, hoboDyerName} from './names/hobo-dyer'
import {trystanEdwardsLabel, trystanEdwardsName} from './names/trystan-edwards'
import {smythEqualSurfaceLabel, smythEqualSurfaceName} from './names/smyth-equal-surface'
import {balthasartLabel, balthasartName} from './names/balthasart'
import {toblerWorldInASquareLabel, toblerWorldInASquareName} from './names/tobler-world-in-a-square'
import {braunLabel, braunName} from './names/braun'
import {gallIsographicLabel, gallIsographicName} from './names/gall-isographic'
import {cassiniLabel, cassiniName} from './names/cassini'
import {transverseCylindricalEqualAreaLabel, transverseCylindricalEqualAreaName} from './names/transverse-cylindrical-equal-area'
import {airyLabel, airyName} from './names/airy'
import {nicolosiLabel, nicolosiName} from './names/nicolosi'
import {ginzburg6Label, ginzburg6Name} from './names/ginzburg-6'
import {ginzburg9Label, ginzburg9Name} from './names/ginzburg-9'
import {eckertGreifendorffLabel, eckertGreifendorffName} from './names/eckert-greifendorff'

export {
  equalEarthLabel, equalEarthName, mercatorLabel, mercatorName, orthographicLabel, orthographicName, equirectangularLabel, equirectangularName,
  naturalEarthLabel, naturalEarthName, azimuthalEqualAreaLabel, azimuthalEqualAreaName, azimuthalEquidistantLabel, azimuthalEquidistantName, stereographicLabel, stereographicName,
  gnomonicLabel, gnomonicName, satelliteLabel, satelliteName, conicConformalLabel, conicConformalName, conicEqualAreaLabel, conicEqualAreaName,
  conicEquidistantLabel, conicEquidistantName, transverseMercatorLabel, transverseMercatorName, millerLabel, millerName, gallStereographicLabel, gallStereographicName,
  lambertCylindricalEqualAreaLabel, lambertCylindricalEqualAreaName, behrmannLabel, behrmannName, gallPetersLabel, gallPetersName, mollweideLabel, mollweideName,
  robinsonLabel, robinsonName, winkelTripelLabel, winkelTripelName, eckert1Label, eckert1Name, eckert2Label, eckert2Name,
  eckert3Label, eckert3Name, eckert4Label, eckert4Name, eckert5Label, eckert5Name, eckert6Label, eckert6Name,
  hammerLabel, hammerName, aitoffLabel, aitoffName, sinusoidalLabel, sinusoidalName, wagner4Label, wagner4Name,
  wagner6Label, wagner6Name, wagner7Label, wagner7Name, wagner8Label, wagner8Name, kavrayskiy7Label, kavrayskiy7Name,
  naturalEarth2Label, naturalEarth2Name, pattersonLabel, pattersonName, timesLabel, timesName, crasterParabolicLabel, crasterParabolicName,
  boggsEumorphicLabel, boggsEumorphicName, foucautLabel, foucautName, loximuthalLabel, loximuthalName, mtFlatPolarParabolicLabel, mtFlatPolarParabolicName,
  mtFlatPolarQuarticLabel, mtFlatPolarQuarticName, mtFlatPolarSinusoidalLabel, mtFlatPolarSinusoidalName, nellHammerLabel, nellHammerName, vanDerGrintenLabel, vanDerGrintenName,
  bonneLabel, bonneName, polyconicLabel, polyconicName, augustLabel, augustName, bakerLabel, bakerName,
  bottomleyLabel, bottomleyName, bromleyLabel, bromleyName, collignonLabel, collignonName, eisenlohrLabel, eisenlohrName,
  faheyLabel, faheyName, foucautSinusoidalLabel, foucautSinusoidalName, ginzburg4Label, ginzburg4Name, ginzburg5Label, ginzburg5Name,
  ginzburg8Label, ginzburg8Name, guyouLabel, guyouName, hillLabel, hillName, homolosineLabel, homolosineName,
  hufnagelLabel, hufnagelName, hyperellipticalLabel, hyperellipticalName, lagrangeLabel, lagrangeName, larriveeLabel, larriveeName,
  laskowskiLabel, laskowskiName, rectangularPolyconicLabel, rectangularPolyconicName, vanDerGrinten2Label, vanDerGrinten2Name, vanDerGrinten3Label, vanDerGrinten3Name,
  interruptedHomolosineLabel, interruptedHomolosineName, interruptedMollweideLabel, interruptedMollweideName, interruptedBoggsLabel, interruptedBoggsName, interruptedSinusoidalLabel, interruptedSinusoidalName,
  berghausLabel, berghausName, peirceQuincuncialLabel, peirceQuincuncialName, gringortenQuincuncialLabel, gringortenQuincuncialName,
  wagner1Label, wagner1Name, wagner2Label, wagner2Name, wagner3Label, wagner3Name, putninsP2Label, putninsP2Name,
  putninsP3Label, putninsP3Name, putninsP3pLabel, putninsP3pName, putninsP4pLabel, putninsP4pName, putninsP5Label,
  putninsP5Name, putninsP5pLabel, putninsP5pName, putninsP6Label, putninsP6Name, putninsP6pLabel, putninsP6pName,
  werenskiold1Label, werenskiold1Name, kavrayskiy5Label, kavrayskiy5Name, quarticAuthalicLabel, quarticAuthalicName,
  mcbrydeThomasSineLabel, mcbrydeThomasSineName, hatanoLabel, hatanoName, winkel1Label, winkel1Name, hoboDyerLabel,
  hoboDyerName, trystanEdwardsLabel, trystanEdwardsName, smythEqualSurfaceLabel, smythEqualSurfaceName,
  balthasartLabel, balthasartName, toblerWorldInASquareLabel, toblerWorldInASquareName, braunLabel, braunName,
  gallIsographicLabel, gallIsographicName, cassiniLabel, cassiniName, transverseCylindricalEqualAreaLabel,
  transverseCylindricalEqualAreaName, airyLabel, airyName, nicolosiLabel, nicolosiName, ginzburg6Label,
  ginzburg6Name, ginzburg9Label, ginzburg9Name, eckertGreifendorffLabel, eckertGreifendorffName,
}

/** The core five, then the 105 of `/projections`, in the order of `projectionCatalog`: the objects of `./names`. */
export const projectionNames: readonly ProjectionName[] = [
  equalEarthName, mercatorName, orthographicName, equirectangularName, naturalEarthName, azimuthalEqualAreaName,
  azimuthalEquidistantName, stereographicName, gnomonicName, satelliteName, conicConformalName, conicEqualAreaName,
  conicEquidistantName, transverseMercatorName, millerName, gallStereographicName, lambertCylindricalEqualAreaName, behrmannName,
  gallPetersName, mollweideName, robinsonName, winkelTripelName, eckert1Name, eckert2Name,
  eckert3Name, eckert4Name, eckert5Name, eckert6Name, hammerName, aitoffName,
  sinusoidalName, wagner4Name, wagner6Name, wagner7Name, wagner8Name, kavrayskiy7Name,
  naturalEarth2Name, pattersonName, timesName, crasterParabolicName, boggsEumorphicName, foucautName,
  loximuthalName, mtFlatPolarParabolicName, mtFlatPolarQuarticName, mtFlatPolarSinusoidalName, nellHammerName, vanDerGrintenName,
  bonneName, polyconicName,
  augustName, bakerName, bottomleyName, bromleyName, collignonName, eisenlohrName,
  faheyName, foucautSinusoidalName, ginzburg4Name, ginzburg5Name, ginzburg8Name,
  guyouName, hillName, homolosineName, hufnagelName, hyperellipticalName, lagrangeName,
  larriveeName, laskowskiName, rectangularPolyconicName, vanDerGrinten2Name, vanDerGrinten3Name, interruptedHomolosineName,
  interruptedMollweideName, interruptedBoggsName, interruptedSinusoidalName, berghausName,
  peirceQuincuncialName, gringortenQuincuncialName,
  wagner1Name, wagner2Name, wagner3Name, putninsP2Name, putninsP3Name, putninsP3pName, putninsP4pName, putninsP5Name,
  putninsP5pName, putninsP6Name, putninsP6pName, werenskiold1Name, kavrayskiy5Name, quarticAuthalicName,
  mcbrydeThomasSineName, hatanoName, winkel1Name, hoboDyerName, trystanEdwardsName, smythEqualSurfaceName,
  balthasartName, toblerWorldInASquareName, braunName, gallIsographicName, cassiniName,
  transverseCylindricalEqualAreaName, airyName, nicolosiName, ginzburg6Name, ginzburg9Name, eckertGreifendorffName,
]

/**
 * The name of every projection by its id, names alone (the `Label` constants, the same objects): for a page that looks a
 * name up by id at run time and needs no family or properties (0.15.9, #37). Its bundle is the 79 labels and their ids,
 * about 200 B gzip smaller than `projectionNames` (the strings are most of either); a page that names a few projections
 * imports their `Label` constants instead.
 */
export const projectionLabels: Readonly<Record<CoreProjectionId | ExtendedProjectionId, ProjectionLabel>> = {
  'equal-earth': equalEarthLabel, mercator: mercatorLabel, orthographic: orthographicLabel,
  equirectangular: equirectangularLabel, 'natural-earth': naturalEarthLabel,
  'azimuthal-equal-area': azimuthalEqualAreaLabel, 'azimuthal-equidistant': azimuthalEquidistantLabel,
  stereographic: stereographicLabel, gnomonic: gnomonicLabel, satellite: satelliteLabel,
  'conic-conformal': conicConformalLabel, 'conic-equal-area': conicEqualAreaLabel,
  'conic-equidistant': conicEquidistantLabel, 'transverse-mercator': transverseMercatorLabel, miller: millerLabel,
  'gall-stereographic': gallStereographicLabel, 'lambert-cylindrical-equal-area': lambertCylindricalEqualAreaLabel,
  behrmann: behrmannLabel, 'gall-peters': gallPetersLabel, mollweide: mollweideLabel, robinson: robinsonLabel,
  'winkel-tripel': winkelTripelLabel, 'eckert-1': eckert1Label, 'eckert-2': eckert2Label, 'eckert-3': eckert3Label,
  'eckert-4': eckert4Label, 'eckert-5': eckert5Label, 'eckert-6': eckert6Label, hammer: hammerLabel,
  aitoff: aitoffLabel, sinusoidal: sinusoidalLabel, 'wagner-4': wagner4Label, 'wagner-6': wagner6Label,
  'wagner-7': wagner7Label, 'wagner-8': wagner8Label, 'kavrayskiy-7': kavrayskiy7Label,
  'natural-earth-2': naturalEarth2Label, patterson: pattersonLabel, times: timesLabel,
  'craster-parabolic': crasterParabolicLabel, 'boggs-eumorphic': boggsEumorphicLabel, foucaut: foucautLabel,
  loximuthal: loximuthalLabel, 'mt-flat-polar-parabolic': mtFlatPolarParabolicLabel,
  'mt-flat-polar-quartic': mtFlatPolarQuarticLabel, 'mt-flat-polar-sinusoidal': mtFlatPolarSinusoidalLabel,
  'nell-hammer': nellHammerLabel, 'van-der-grinten': vanDerGrintenLabel, bonne: bonneLabel,
  polyconic: polyconicLabel,
  august: augustLabel, baker: bakerLabel, bottomley: bottomleyLabel, bromley: bromleyLabel,
  collignon: collignonLabel, eisenlohr: eisenlohrLabel, fahey: faheyLabel, 'foucaut-sinusoidal': foucautSinusoidalLabel,
  'ginzburg-4': ginzburg4Label, 'ginzburg-5': ginzburg5Label, 'ginzburg-8': ginzburg8Label,
  guyou: guyouLabel, hill: hillLabel, homolosine: homolosineLabel, hufnagel: hufnagelLabel,
  hyperelliptical: hyperellipticalLabel, lagrange: lagrangeLabel, larrivee: larriveeLabel, laskowski: laskowskiLabel,
  'rectangular-polyconic': rectangularPolyconicLabel, 'van-der-grinten-2': vanDerGrinten2Label, 'van-der-grinten-3': vanDerGrinten3Label, 'interrupted-homolosine': interruptedHomolosineLabel,
  'interrupted-mollweide': interruptedMollweideLabel, 'interrupted-boggs': interruptedBoggsLabel, 'interrupted-sinusoidal': interruptedSinusoidalLabel,
  berghaus: berghausLabel, 'peirce-quincuncial': peirceQuincuncialLabel, 'gringorten-quincuncial': gringortenQuincuncialLabel,
  'wagner-1': wagner1Label, 'wagner-2': wagner2Label, 'wagner-3': wagner3Label, 'putnins-p2': putninsP2Label,
  'putnins-p3': putninsP3Label, 'putnins-p3p': putninsP3pLabel, 'putnins-p4p': putninsP4pLabel,
  'putnins-p5': putninsP5Label, 'putnins-p5p': putninsP5pLabel, 'putnins-p6': putninsP6Label,
  'putnins-p6p': putninsP6pLabel, 'werenskiold-1': werenskiold1Label, 'kavrayskiy-5': kavrayskiy5Label,
  'quartic-authalic': quarticAuthalicLabel, 'mcbryde-thomas-sine': mcbrydeThomasSineLabel, hatano: hatanoLabel,
  'winkel-1': winkel1Label, 'hobo-dyer': hoboDyerLabel, 'trystan-edwards': trystanEdwardsLabel,
  'smyth-equal-surface': smythEqualSurfaceLabel, balthasart: balthasartLabel,
  'tobler-world-in-a-square': toblerWorldInASquareLabel, braun: braunLabel, 'gall-isographic': gallIsographicLabel,
  cassini: cassiniLabel, 'transverse-cylindrical-equal-area': transverseCylindricalEqualAreaLabel, airy: airyLabel,
  nicolosi: nicolosiLabel, 'ginzburg-6': ginzburg6Label, 'ginzburg-9': ginzburg9Label,
  'eckert-greifendorff': eckertGreifendorffLabel,
}
