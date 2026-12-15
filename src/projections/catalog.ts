// The projection picker's catalogue (0.25.0, docs/view-0250.md): every projection's name in English and Chinese, its
// family and properties, a group for a menu, and a loader that fetches and registers a projection of `/projections`
// when it is first chosen. A site lists the projections it offers (`[equalEarthChoice, mollweideChoice, ...]`); each
// choice is a constant of its own, so a bundle carries the names and the loaders of those alone, and each loader's
// projection comes as a chunk of its own when chosen. `projectionChoices` holds them all (and so every loader).
// Eight sites had written this table by hand (azeroth, scp, teyvat, ...).
import {forgetRange, registered} from '../core/projectionRegistry'
import type {ProjectionLabel, ProjectionName} from '../core/projectionNames'
import type {ProjectionId} from '../core/types'
import {
  equalEarthName, mercatorName, orthographicName, equirectangularName, naturalEarthName, azimuthalEqualAreaName,
  azimuthalEquidistantName, stereographicName, gnomonicName, satelliteName, conicConformalName,
  conicEqualAreaName, conicEquidistantName, transverseMercatorName, millerName, gallStereographicName,
  lambertCylindricalEqualAreaName, behrmannName, gallPetersName, mollweideName, robinsonName, winkelTripelName,
  eckert1Name, eckert2Name, eckert3Name, eckert4Name, eckert5Name, eckert6Name, hammerName, aitoffName,
  sinusoidalName, wagner4Name, wagner6Name, wagner7Name, wagner8Name, kavrayskiy7Name, naturalEarth2Name,
  pattersonName, timesName, crasterParabolicName, boggsEumorphicName, foucautName, loximuthalName,
  mtFlatPolarParabolicName, mtFlatPolarQuarticName, mtFlatPolarSinusoidalName, nellHammerName, vanDerGrintenName,
  bonneName, polyconicName, augustName, bakerName, bottomleyName, bromleyName, collignonName, eisenlohrName,
  faheyName, foucautSinusoidalName, ginzburg4Name, ginzburg5Name, ginzburg8Name, guyouName, hillName,
  homolosineName, hufnagelName, hyperellipticalName, lagrangeName, larriveeName, laskowskiName,
  rectangularPolyconicName, vanDerGrinten2Name, vanDerGrinten3Name, interruptedHomolosineName,
  interruptedMollweideName, interruptedBoggsName, interruptedSinusoidalName, berghausName, peirceQuincuncialName,
  gringortenQuincuncialName
} from '../core/projectionNames'

/**
 * Groups of a projection menu, in their order: by what a map keeps (area, shape, distance along some lines, or a
 * compromise), then the azimuthal maps and globes, the interrupted and star maps, and `other` for maps that keep none.
 */
export type ProjectionGroup = 'equal-area' | 'compromise' | 'conformal' | 'equidistant' | 'azimuthal' | 'interrupted' | 'other'
/** The groups in menu order, each with its name in English and Chinese. */
export const projectionGroups: readonly {id: ProjectionGroup; name: ProjectionLabel}[] = [
  {id: 'equal-area', name: {en: 'Equal-area', zh: '等积'}},
  {id: 'compromise', name: {en: 'Compromise', zh: '折中'}},
  {id: 'conformal', name: {en: 'Conformal', zh: '等角'}},
  {id: 'equidistant', name: {en: 'Equidistant', zh: '等距'}},
  {id: 'azimuthal', name: {en: 'Azimuthal and globe', zh: '方位与球面'}},
  {id: 'interrupted', name: {en: 'Interrupted', zh: '断裂'}},
  {id: 'other', name: {en: 'Other', zh: '其他'}},
]

/** A projection a reader may choose: its name, family and properties (`ProjectionName`), its group and its loader. */
export interface ProjectionChoice extends ProjectionName {
  group: ProjectionGroup
  /** True for the core five, which createProjection knows without a load. */
  core: boolean
  /** Fetches and registers the projection (once; again after a failed fetch); resolves at once when it is known. */
  load(): Promise<void>
}

/** The group of a projection by its name: interrupted and star maps, azimuthal maps, then by its first property. */
export function projectionGroupOf(name: ProjectionName): ProjectionGroup {
  if (name.id.startsWith('interrupted-') || name.id === 'berghaus' || name.id.endsWith('-quincuncial')) return 'interrupted'
  if (name.family === 'azimuthal') return 'azimuthal'
  return name.properties[0] ?? 'other'
}

/**
 * A choice of a projection's name and, beyond the core five, the import of its module (`/projections/<id>`, or a
 * site's own module with a `register()`): what the constants below are made of, for a projection of a site's own.
 */
export function projectionChoice(name: ProjectionName, module?: () => Promise<{register(): void}>): ProjectionChoice {
  let loading: Promise<void> | null = null
  return {
    ...name, group: projectionGroupOf(name), core: !module,
    load(): Promise<void> {
      if (!module || registered.has(name.id)) return Promise.resolve()
      return loading ??= module().then(found => {found.register(); forgetRange()}, error => {loading = null; throw error})
    },
  }
}
const choice = projectionChoice

export const equalEarthChoice: ProjectionChoice = /* @__PURE__ */ choice(equalEarthName)
export const mercatorChoice: ProjectionChoice = /* @__PURE__ */ choice(mercatorName)
export const orthographicChoice: ProjectionChoice = /* @__PURE__ */ choice(orthographicName)
export const equirectangularChoice: ProjectionChoice = /* @__PURE__ */ choice(equirectangularName)
export const naturalEarthChoice: ProjectionChoice = /* @__PURE__ */ choice(naturalEarthName)
export const azimuthalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ choice(azimuthalEqualAreaName, () => import('./by-id/azimuthal-equal-area'))
export const azimuthalEquidistantChoice: ProjectionChoice = /* @__PURE__ */ choice(azimuthalEquidistantName, () => import('./by-id/azimuthal-equidistant'))
export const stereographicChoice: ProjectionChoice = /* @__PURE__ */ choice(stereographicName, () => import('./by-id/stereographic'))
export const gnomonicChoice: ProjectionChoice = /* @__PURE__ */ choice(gnomonicName, () => import('./by-id/gnomonic'))
export const satelliteChoice: ProjectionChoice = /* @__PURE__ */ choice(satelliteName, () => import('./by-id/satellite'))
export const conicConformalChoice: ProjectionChoice = /* @__PURE__ */ choice(conicConformalName, () => import('./by-id/conic-conformal'))
export const conicEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ choice(conicEqualAreaName, () => import('./by-id/conic-equal-area'))
export const conicEquidistantChoice: ProjectionChoice = /* @__PURE__ */ choice(conicEquidistantName, () => import('./by-id/conic-equidistant'))
export const transverseMercatorChoice: ProjectionChoice = /* @__PURE__ */ choice(transverseMercatorName, () => import('./by-id/transverse-mercator'))
export const millerChoice: ProjectionChoice = /* @__PURE__ */ choice(millerName, () => import('./by-id/miller'))
export const gallStereographicChoice: ProjectionChoice = /* @__PURE__ */ choice(gallStereographicName, () => import('./by-id/gall-stereographic'))
export const lambertCylindricalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ choice(lambertCylindricalEqualAreaName, () => import('./by-id/lambert-cylindrical-equal-area'))
export const behrmannChoice: ProjectionChoice = /* @__PURE__ */ choice(behrmannName, () => import('./by-id/behrmann'))
export const gallPetersChoice: ProjectionChoice = /* @__PURE__ */ choice(gallPetersName, () => import('./by-id/gall-peters'))
export const mollweideChoice: ProjectionChoice = /* @__PURE__ */ choice(mollweideName, () => import('./by-id/mollweide'))
export const robinsonChoice: ProjectionChoice = /* @__PURE__ */ choice(robinsonName, () => import('./by-id/robinson'))
export const winkelTripelChoice: ProjectionChoice = /* @__PURE__ */ choice(winkelTripelName, () => import('./by-id/winkel-tripel'))
export const eckert1Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert1Name, () => import('./by-id/eckert-1'))
export const eckert2Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert2Name, () => import('./by-id/eckert-2'))
export const eckert3Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert3Name, () => import('./by-id/eckert-3'))
export const eckert4Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert4Name, () => import('./by-id/eckert-4'))
export const eckert5Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert5Name, () => import('./by-id/eckert-5'))
export const eckert6Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert6Name, () => import('./by-id/eckert-6'))
export const hammerChoice: ProjectionChoice = /* @__PURE__ */ choice(hammerName, () => import('./by-id/hammer'))
export const aitoffChoice: ProjectionChoice = /* @__PURE__ */ choice(aitoffName, () => import('./by-id/aitoff'))
export const sinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(sinusoidalName, () => import('./by-id/sinusoidal'))
export const wagner4Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner4Name, () => import('./by-id/wagner-4'))
export const wagner6Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner6Name, () => import('./by-id/wagner-6'))
export const wagner7Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner7Name, () => import('./by-id/wagner-7'))
export const wagner8Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner8Name, () => import('./by-id/wagner-8'))
export const kavrayskiy7Choice: ProjectionChoice = /* @__PURE__ */ choice(kavrayskiy7Name, () => import('./by-id/kavrayskiy-7'))
export const naturalEarth2Choice: ProjectionChoice = /* @__PURE__ */ choice(naturalEarth2Name, () => import('./by-id/natural-earth-2'))
export const pattersonChoice: ProjectionChoice = /* @__PURE__ */ choice(pattersonName, () => import('./by-id/patterson'))
export const timesChoice: ProjectionChoice = /* @__PURE__ */ choice(timesName, () => import('./by-id/times'))
export const crasterParabolicChoice: ProjectionChoice = /* @__PURE__ */ choice(crasterParabolicName, () => import('./by-id/craster-parabolic'))
export const boggsEumorphicChoice: ProjectionChoice = /* @__PURE__ */ choice(boggsEumorphicName, () => import('./by-id/boggs-eumorphic'))
export const foucautChoice: ProjectionChoice = /* @__PURE__ */ choice(foucautName, () => import('./by-id/foucaut'))
export const loximuthalChoice: ProjectionChoice = /* @__PURE__ */ choice(loximuthalName, () => import('./by-id/loximuthal'))
export const mtFlatPolarParabolicChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarParabolicName, () => import('./by-id/mt-flat-polar-parabolic'))
export const mtFlatPolarQuarticChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarQuarticName, () => import('./by-id/mt-flat-polar-quartic'))
export const mtFlatPolarSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarSinusoidalName, () => import('./by-id/mt-flat-polar-sinusoidal'))
export const nellHammerChoice: ProjectionChoice = /* @__PURE__ */ choice(nellHammerName, () => import('./by-id/nell-hammer'))
export const vanDerGrintenChoice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrintenName, () => import('./by-id/van-der-grinten'))
export const bonneChoice: ProjectionChoice = /* @__PURE__ */ choice(bonneName, () => import('./by-id/bonne'))
export const polyconicChoice: ProjectionChoice = /* @__PURE__ */ choice(polyconicName, () => import('./by-id/polyconic'))
export const augustChoice: ProjectionChoice = /* @__PURE__ */ choice(augustName, () => import('./by-id/august'))
export const bakerChoice: ProjectionChoice = /* @__PURE__ */ choice(bakerName, () => import('./by-id/baker'))
export const bottomleyChoice: ProjectionChoice = /* @__PURE__ */ choice(bottomleyName, () => import('./by-id/bottomley'))
export const bromleyChoice: ProjectionChoice = /* @__PURE__ */ choice(bromleyName, () => import('./by-id/bromley'))
export const collignonChoice: ProjectionChoice = /* @__PURE__ */ choice(collignonName, () => import('./by-id/collignon'))
export const eisenlohrChoice: ProjectionChoice = /* @__PURE__ */ choice(eisenlohrName, () => import('./by-id/eisenlohr'))
export const faheyChoice: ProjectionChoice = /* @__PURE__ */ choice(faheyName, () => import('./by-id/fahey'))
export const foucautSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(foucautSinusoidalName, () => import('./by-id/foucaut-sinusoidal'))
export const ginzburg4Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg4Name, () => import('./by-id/ginzburg-4'))
export const ginzburg5Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg5Name, () => import('./by-id/ginzburg-5'))
export const ginzburg8Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg8Name, () => import('./by-id/ginzburg-8'))
export const guyouChoice: ProjectionChoice = /* @__PURE__ */ choice(guyouName, () => import('./by-id/guyou'))
export const hillChoice: ProjectionChoice = /* @__PURE__ */ choice(hillName, () => import('./by-id/hill'))
export const homolosineChoice: ProjectionChoice = /* @__PURE__ */ choice(homolosineName, () => import('./by-id/homolosine'))
export const hufnagelChoice: ProjectionChoice = /* @__PURE__ */ choice(hufnagelName, () => import('./by-id/hufnagel'))
export const hyperellipticalChoice: ProjectionChoice = /* @__PURE__ */ choice(hyperellipticalName, () => import('./by-id/hyperelliptical'))
export const lagrangeChoice: ProjectionChoice = /* @__PURE__ */ choice(lagrangeName, () => import('./by-id/lagrange'))
export const larriveeChoice: ProjectionChoice = /* @__PURE__ */ choice(larriveeName, () => import('./by-id/larrivee'))
export const laskowskiChoice: ProjectionChoice = /* @__PURE__ */ choice(laskowskiName, () => import('./by-id/laskowski'))
export const rectangularPolyconicChoice: ProjectionChoice = /* @__PURE__ */ choice(rectangularPolyconicName, () => import('./by-id/rectangular-polyconic'))
export const vanDerGrinten2Choice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrinten2Name, () => import('./by-id/van-der-grinten-2'))
export const vanDerGrinten3Choice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrinten3Name, () => import('./by-id/van-der-grinten-3'))
export const interruptedHomolosineChoice: ProjectionChoice = /* @__PURE__ */ choice(interruptedHomolosineName, () => import('./by-id/interrupted-homolosine'))
export const interruptedMollweideChoice: ProjectionChoice = /* @__PURE__ */ choice(interruptedMollweideName, () => import('./by-id/interrupted-mollweide'))
export const interruptedBoggsChoice: ProjectionChoice = /* @__PURE__ */ choice(interruptedBoggsName, () => import('./by-id/interrupted-boggs'))
export const interruptedSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(interruptedSinusoidalName, () => import('./by-id/interrupted-sinusoidal'))
export const berghausChoice: ProjectionChoice = /* @__PURE__ */ choice(berghausName, () => import('./by-id/berghaus'))
export const peirceQuincuncialChoice: ProjectionChoice = /* @__PURE__ */ choice(peirceQuincuncialName, () => import('./by-id/peirce-quincuncial'))
export const gringortenQuincuncialChoice: ProjectionChoice = /* @__PURE__ */ choice(gringortenQuincuncialName, () => import('./by-id/gringorten-quincuncial'))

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

/** Whether createProjection knows a projection now: a core one, or one registered. */
export function projectionReady(id: ProjectionId): boolean {
  return projectionChoices.some(entry => entry.core && entry.id === id) || registered.has(id)
}

/** The choices of a list in their groups, in the order of `projectionGroups`, empty groups left out; the list's order kept within each. */
export function groupProjectionChoices<C extends {group: ProjectionGroup}>(choices: readonly C[]): {group: ProjectionGroup; name: ProjectionLabel; choices: C[]}[] {
  return projectionGroups.map(group => ({group: group.id, name: group.name, choices: choices.filter(entry => entry.group === group.id)})).filter(group => group.choices.length > 0)
}
