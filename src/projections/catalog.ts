// The projection picker's catalogue (0.25.0, docs/view-0250.md): every projection's name in English and Chinese, its
// family and properties, a group for a menu, and a loader that fetches and registers a projection of `/projections`
// when it is first chosen. A site lists the projections it offers (`[equalEarthChoice, mollweideChoice, ...]`); each
// choice is a constant of its own, so a bundle carries the names and the loaders of those alone, and each loader's
// projection comes as a chunk of its own when chosen. `projectionChoices` holds them all (and so every loader).
// Eight sites had written this table by hand (azeroth, scp, teyvat, ...).
import {forgetRange, registered} from '../core/projectionRegistry'
import type {ProjectionLabel, ProjectionName} from '../core/projectionNames'
import {coreProjectionIds} from '../core/projectionIds'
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
  /**
   * 0.26.0 (arda): the scale of the map at its middle as `matchZoom` reads it (`centreScale` over the width of its units),
   * for the maps whose scale is one number and that `matchZoom` does not know without a definition. `matchZoom(from,
   * to, camera)` takes a choice for `from` or `to`, so that a site matches the zoom of a map before its module has loaded:
   * `matchZoom(equalEarthChoice, robinsonChoice, camera)`. Absent for the core five and the maps `matchZoom` knows by
   * id, and for the maps whose scale depends on the latitude (the conics, Miller, Gall stereographic, Patterson, the
   * interrupted Boggs, Berghaus and Peirce), which need their definitions.
   */
  zoomScale?: number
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
export function projectionChoice(name: ProjectionName, module?: () => Promise<{register(): void}>, zoomScale?: number): ProjectionChoice {
  let loading: Promise<void> | null = null
  return {
    ...name, group: projectionGroupOf(name), core: !module, ...zoomScale === undefined ? {} : {zoomScale},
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
export const satelliteChoice: ProjectionChoice = /* @__PURE__ */ choice(satelliteName, () => import('./by-id/satellite'), 0.8660254037821453)
export const conicConformalChoice: ProjectionChoice = /* @__PURE__ */ choice(conicConformalName, () => import('./by-id/conic-conformal'))
export const conicEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ choice(conicEqualAreaName, () => import('./by-id/conic-equal-area'), 0.16206927380485514)
export const conicEquidistantChoice: ProjectionChoice = /* @__PURE__ */ choice(conicEquidistantName, () => import('./by-id/conic-equidistant'))
export const transverseMercatorChoice: ProjectionChoice = /* @__PURE__ */ choice(transverseMercatorName, () => import('./by-id/transverse-mercator'), 0.15915494309269113)
export const millerChoice: ProjectionChoice = /* @__PURE__ */ choice(millerName, () => import('./by-id/miller'))
export const gallStereographicChoice: ProjectionChoice = /* @__PURE__ */ choice(gallStereographicName, () => import('./by-id/gall-stereographic'))
export const lambertCylindricalEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ choice(lambertCylindricalEqualAreaName, () => import('./by-id/lambert-cylindrical-equal-area'), 0.15915494309137826)
export const behrmannChoice: ProjectionChoice = /* @__PURE__ */ choice(behrmannName, () => import('./by-id/behrmann'), 0.18377629847064292)
export const gallPetersChoice: ProjectionChoice = /* @__PURE__ */ choice(gallPetersName, () => import('./by-id/gall-peters'), 0.2250790790371673)
export const mollweideChoice: ProjectionChoice = /* @__PURE__ */ choice(mollweideName, () => import('./by-id/mollweide'), 0.17677669529327375)
export const robinsonChoice: ProjectionChoice = /* @__PURE__ */ choice(robinsonName, () => import('./by-id/robinson'), 0.16933894479250192)
export const winkelTripelChoice: ProjectionChoice = /* @__PURE__ */ choice(winkelTripelName, () => import('./by-id/winkel-tripel'), 0.17593864083760524)
export const eckert1Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert1Name, () => import('./by-id/eckert-1'), 0.15915494308822176)
export const eckert2Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert2Name, () => import('./by-id/eckert-2'), 0.172747102998968)
export const eckert3Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert3Name, () => import('./by-id/eckert-3'), 0.15915494308912806)
export const eckert4Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert4Name, () => import('./by-id/eckert-4'), 0.18846582683673802)
export const eckert5Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert5Name, () => import('./by-id/eckert-5'), 0.15915494309062733)
export const eckert6Choice: ProjectionChoice = /* @__PURE__ */ choice(eckert6Name, () => import('./by-id/eckert-6'), 0.18044255551634136)
export const hammerChoice: ProjectionChoice = /* @__PURE__ */ choice(hammerName, () => import('./by-id/hammer'), 0.17677669529327375)
export const aitoffChoice: ProjectionChoice = /* @__PURE__ */ choice(aitoffName, () => import('./by-id/aitoff'), 0.15915494309137826)
export const sinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(sinusoidalName, () => import('./by-id/sinusoidal'), 0.15915494309137826)
export const wagner4Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner4Name, () => import('./by-id/wagner-4'), 0.18440023090377108)
export const wagner6Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner6Name, () => import('./by-id/wagner-6'), 0.15915494309137826)
export const wagner7Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner7Name, () => import('./by-id/wagner-7'), 0.18746015640993471)
export const wagner8Choice: ProjectionChoice = /* @__PURE__ */ choice(wagner8Name, () => import('./by-id/wagner-8'), 0.1778422059968903)
export const kavrayskiy7Choice: ProjectionChoice = /* @__PURE__ */ choice(kavrayskiy7Name, () => import('./by-id/kavrayskiy-7'), 0.17102311634455974)
export const naturalEarth2Choice: ProjectionChoice = /* @__PURE__ */ choice(naturalEarth2Name, () => import('./by-id/natural-earth-2'), 0.17393360449475068)
export const pattersonChoice: ProjectionChoice = /* @__PURE__ */ choice(pattersonName, () => import('./by-id/patterson'))
export const timesChoice: ProjectionChoice = /* @__PURE__ */ choice(timesName, () => import('./by-id/times'), 0.17037670778920255)
export const crasterParabolicChoice: ProjectionChoice = /* @__PURE__ */ choice(crasterParabolicName, () => import('./by-id/craster-parabolic'), 0.1628675039644285)
export const boggsEumorphicChoice: ProjectionChoice = /* @__PURE__ */ choice(boggsEumorphicName, () => import('./by-id/boggs-eumorphic'), 0.1677343166080568)
export const foucautChoice: ProjectionChoice = /* @__PURE__ */ choice(foucautName, () => import('./by-id/foucaut'), 0.14104739588339915)
export const loximuthalChoice: ProjectionChoice = /* @__PURE__ */ choice(loximuthalName, () => import('./by-id/loximuthal'), 0.16272523977625422)
export const mtFlatPolarParabolicChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarParabolicName, () => import('./by-id/mt-flat-polar-parabolic'), 0.17190698617421973)
export const mtFlatPolarQuarticChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarQuarticName, () => import('./by-id/mt-flat-polar-quartic'), 0.19548794788169194)
export const mtFlatPolarSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(mtFlatPolarSinusoidalName, () => import('./by-id/mt-flat-polar-sinusoidal'), 0.17363690812347582)
export const nellHammerChoice: ProjectionChoice = /* @__PURE__ */ choice(nellHammerName, () => import('./by-id/nell-hammer'), 0.15915494309137826)
export const vanDerGrintenChoice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrintenName, () => import('./by-id/van-der-grinten'), 0.15915494309137826)
export const bonneChoice: ProjectionChoice = /* @__PURE__ */ choice(bonneName, () => import('./by-id/bonne'), 0.23414437473590116)
export const polyconicChoice: ProjectionChoice = /* @__PURE__ */ choice(polyconicName, () => import('./by-id/polyconic'), 0.15915494309137826)
export const augustChoice: ProjectionChoice = /* @__PURE__ */ choice(augustName, () => import('./by-id/august'), 0.09374999999885192)
export const bakerChoice: ProjectionChoice = /* @__PURE__ */ choice(bakerName, () => import('./by-id/baker'), 0.15915494309214281)
export const bottomleyChoice: ProjectionChoice = /* @__PURE__ */ choice(bottomleyName, () => import('./by-id/bottomley'), 0.18480776762817944)
export const bromleyChoice: ProjectionChoice = /* @__PURE__ */ choice(bromleyName, () => import('./by-id/bromley'), 0.15915494309137826)
export const collignonChoice: ProjectionChoice = /* @__PURE__ */ choice(collignonName, () => import('./by-id/collignon'), 0.09973557010327878)
export const eisenlohrChoice: ProjectionChoice = /* @__PURE__ */ choice(eisenlohrName, () => import('./by-id/eisenlohr'), 0.08049925078426787)
export const faheyChoice: ProjectionChoice = /* @__PURE__ */ choice(faheyName, () => import('./by-id/fahey'), 0.1677093877518089)
export const foucautSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ choice(foucautSinusoidalName, () => import('./by-id/foucaut-sinusoidal'), 0.17593864083262795)
export const ginzburg4Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg4Name, () => import('./by-id/ginzburg-4'), 0.16773537103231215)
export const ginzburg5Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg5Name, () => import('./by-id/ginzburg-5'), 0.17549470771546713)
export const ginzburg8Choice: ProjectionChoice = /* @__PURE__ */ choice(ginzburg8Name, () => import('./by-id/ginzburg-8'), 0.19099982484268832)
export const guyouChoice: ProjectionChoice = /* @__PURE__ */ choice(guyouName, () => import('./by-id/guyou'), 0.19068994082963867)
export const hillChoice: ProjectionChoice = /* @__PURE__ */ choice(hillName, () => import('./by-id/hill'), 0.19242486478889065)
export const homolosineChoice: ProjectionChoice = /* @__PURE__ */ choice(homolosineName, () => import('./by-id/homolosine'), 0.15915494309137826)
export const hufnagelChoice: ProjectionChoice = /* @__PURE__ */ choice(hufnagelName, () => import('./by-id/hufnagel'), 0.18846582683673802)
export const hyperellipticalChoice: ProjectionChoice = /* @__PURE__ */ choice(hyperellipticalName, () => import('./by-id/hyperelliptical'), 0.1833895856167301)
export const lagrangeChoice: ProjectionChoice = /* @__PURE__ */ choice(lagrangeName, () => import('./by-id/lagrange'), 0.12499999999664858)
export const larriveeChoice: ProjectionChoice = /* @__PURE__ */ choice(larriveeName, () => import('./by-id/larrivee'), 0.15915494309140857)
export const laskowskiChoice: ProjectionChoice = /* @__PURE__ */ choice(laskowskiName, () => import('./by-id/laskowski'), 0.16144744445361917)
export const rectangularPolyconicChoice: ProjectionChoice = /* @__PURE__ */ choice(rectangularPolyconicName, () => import('./by-id/rectangular-polyconic'), 0.15915494309137826)
export const vanDerGrinten2Choice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrinten2Name, () => import('./by-id/van-der-grinten-2'), 0.15915494309140282)
export const vanDerGrinten3Choice: ProjectionChoice = /* @__PURE__ */ choice(vanDerGrinten3Name, () => import('./by-id/van-der-grinten-3'), 0.15915494309140282)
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

/**
 * Whether createProjection knows a projection now: a core one, or one registered. It reads no choice, so a page that
 * asks it still bundles the loaders of the choices it names and no others (0.25.0 read `projectionChoices`, and with
 * it all 79 loaders, so each of them came out as a chunk).
 */
export function projectionReady(id: ProjectionId): boolean {
  return (coreProjectionIds as readonly string[]).includes(id) || registered.has(id)
}

/**
 * 0.35.0: the choice of a list with this id, or undefined (an id from a URL or a store may be anything). The list is the
 * page's own (`[equalEarthChoice, mollweideChoice, ...]`), so that a page bundles the loaders of the choices it names
 * and no others (paradox, scp, warhammer, orions-arm and evo-neon each wrote this `find`).
 */
export function findProjectionChoice<C extends {id: ProjectionId}>(choices: readonly C[], id: string | null | undefined): C | undefined {
  return id == null ? undefined : choices.find(choice => choice.id === id)
}

/**
 * 0.35.0: the choice a stored or shared value names, within a list, else the fallback's choice: `readProjectionChoice(list,
 * params.get('map'), 'equal-earth').id`. The fallback is an id of the list; default the list's first choice.
 * @throws RangeError when the list is empty or the fallback is not in it
 */
export function readProjectionChoice<C extends {id: ProjectionId}>(choices: readonly C[], value: string | null | undefined, fallback?: ProjectionId): C {
  const found = findProjectionChoice(choices, value) ?? (fallback === undefined ? choices[0] : findProjectionChoice(choices, fallback))
  if (!found) throw new RangeError(choices.length ? `The fallback projection ${fallback} is not among the choices` : 'No projection choices to read from')
  return found
}

/**
 * 0.35.0: loads the module of a projection of a list by its id (a choice's `load()`), and resolves at once for one that
 * `createProjection` knows now (a core map, or one registered). Rejects for an id that is neither in the list nor known,
 * which `createProjection` would otherwise refuse later with no hint of where the id came from.
 */
export function loadProjectionChoice(choices: readonly {id: ProjectionId; load(): Promise<void>}[], id: ProjectionId): Promise<void> {
  if (projectionReady(id)) return Promise.resolve()
  const choice = findProjectionChoice(choices, id)
  return choice ? choice.load() : Promise.reject(new Error(`No projection choice for ${id}`))
}

/** The choices of a list in their groups, in the order of `projectionGroups`, empty groups left out; the list's order kept within each. */
export function groupProjectionChoices<C extends {group: ProjectionGroup}>(choices: readonly C[]): {group: ProjectionGroup; name: ProjectionLabel; choices: C[]}[] {
  return projectionGroups.map(group => ({group: group.id, name: group.name, choices: choices.filter(entry => entry.group === group.id)})).filter(group => group.choices.length > 0)
}
