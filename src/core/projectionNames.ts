// Names, families and properties of every projection of the core and of `/projections`, as plain data: a page that
// lists the projections a reader may choose (a menu, a legend) takes these without any d3 projection. Kept equal to
// the definitions by a unit test.
import type {ProjectionDefinition} from './projection'

/** What a menu needs to name a projection: no `create`, no bounds. */
export type ProjectionName = Pick<ProjectionDefinition, 'id' | 'name' | 'family' | 'properties'>

// One constant for each projection, its id in camel case and `Name` (`equal-earth` → `equalEarthName`): a page that
// names a few projections imports those and its bundle carries those alone; the table below holds the same objects.
export const equalEarthName: ProjectionName = {id: 'equal-earth', name: {en: 'Equal Earth', zh: '等积地球'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mercatorName: ProjectionName = {id: 'mercator', name: {en: 'Mercator', zh: '墨卡托'}, family: 'cylindrical', properties: ['conformal']}
export const orthographicName: ProjectionName = {id: 'orthographic', name: {en: 'Orthographic', zh: '正射'}, family: 'azimuthal', properties: []}
export const equirectangularName: ProjectionName = {id: 'equirectangular', name: {en: 'Equirectangular', zh: '等距圆柱'}, family: 'cylindrical', properties: ['equidistant']}
export const naturalEarthName: ProjectionName = {id: 'natural-earth', name: {en: 'Natural Earth', zh: '自然地球'}, family: 'pseudocylindrical', properties: ['compromise']}
export const azimuthalEqualAreaName: ProjectionName = {id: 'azimuthal-equal-area', name: {en: 'Lambert azimuthal equal-area', zh: '兰伯特方位等积'}, family: 'azimuthal', properties: ['equal-area']}
export const azimuthalEquidistantName: ProjectionName = {id: 'azimuthal-equidistant', name: {en: 'Azimuthal equidistant', zh: '方位等距'}, family: 'azimuthal', properties: ['equidistant']}
export const stereographicName: ProjectionName = {id: 'stereographic', name: {en: 'Stereographic', zh: '球面投影（立体）'}, family: 'azimuthal', properties: ['conformal']}
export const gnomonicName: ProjectionName = {id: 'gnomonic', name: {en: 'Gnomonic', zh: '心射'}, family: 'azimuthal', properties: []}
export const satelliteName: ProjectionName = {id: 'satellite', name: {en: 'Satellite (vertical perspective, distance 2)', zh: '卫星（透视，距离 2 倍半径）'}, family: 'azimuthal', properties: []}
export const conicConformalName: ProjectionName = {id: 'conic-conformal', name: {en: 'Lambert conformal conic', zh: '兰伯特等角圆锥'}, family: 'conic', properties: ['conformal']}
export const conicEqualAreaName: ProjectionName = {id: 'conic-equal-area', name: {en: 'Albers equal-area conic', zh: '阿尔伯斯等积圆锥'}, family: 'conic', properties: ['equal-area']}
export const conicEquidistantName: ProjectionName = {id: 'conic-equidistant', name: {en: 'Equidistant conic', zh: '等距圆锥'}, family: 'conic', properties: ['equidistant']}
export const transverseMercatorName: ProjectionName = {id: 'transverse-mercator', name: {en: 'Transverse Mercator', zh: '横轴墨卡托'}, family: 'cylindrical', properties: ['conformal']}
export const millerName: ProjectionName = {id: 'miller', name: {en: 'Miller cylindrical', zh: '米勒圆柱'}, family: 'cylindrical', properties: ['compromise']}
export const gallStereographicName: ProjectionName = {id: 'gall-stereographic', name: {en: 'Gall stereographic', zh: '高尔立体圆柱'}, family: 'cylindrical', properties: ['compromise']}
export const lambertCylindricalEqualAreaName: ProjectionName = {id: 'lambert-cylindrical-equal-area', name: {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}, family: 'cylindrical', properties: ['equal-area']}
export const behrmannName: ProjectionName = {id: 'behrmann', name: {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}, family: 'cylindrical', properties: ['equal-area']}
export const gallPetersName: ProjectionName = {id: 'gall-peters', name: {en: 'Gall–Peters (equal-area cylindrical, 45°)', zh: '高尔-彼得斯等积圆柱（45°）'}, family: 'cylindrical', properties: ['equal-area']}
export const mollweideName: ProjectionName = {id: 'mollweide', name: {en: 'Mollweide', zh: '摩尔威德'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const robinsonName: ProjectionName = {id: 'robinson', name: {en: 'Robinson', zh: '罗宾森'}, family: 'pseudocylindrical', properties: ['compromise']}
export const winkelTripelName: ProjectionName = {id: 'winkel-tripel', name: {en: 'Winkel tripel', zh: '温克尔三重'}, family: 'miscellaneous', properties: ['compromise']}
export const eckert1Name: ProjectionName = {id: 'eckert-1', name: {en: 'Eckert I', zh: '埃克特 I'}, family: 'pseudocylindrical', properties: []}
export const eckert2Name: ProjectionName = {id: 'eckert-2', name: {en: 'Eckert II', zh: '埃克特 II'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const eckert3Name: ProjectionName = {id: 'eckert-3', name: {en: 'Eckert III', zh: '埃克特 III'}, family: 'pseudocylindrical', properties: []}
export const eckert4Name: ProjectionName = {id: 'eckert-4', name: {en: 'Eckert IV', zh: '埃克特 IV'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const eckert5Name: ProjectionName = {id: 'eckert-5', name: {en: 'Eckert V', zh: '埃克特 V'}, family: 'pseudocylindrical', properties: []}
export const eckert6Name: ProjectionName = {id: 'eckert-6', name: {en: 'Eckert VI', zh: '埃克特 VI'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const hammerName: ProjectionName = {id: 'hammer', name: {en: 'Hammer', zh: '哈默'}, family: 'miscellaneous', properties: ['equal-area']}
export const aitoffName: ProjectionName = {id: 'aitoff', name: {en: 'Aitoff', zh: '艾托夫'}, family: 'miscellaneous', properties: []}
export const sinusoidalName: ProjectionName = {id: 'sinusoidal', name: {en: 'Sinusoidal', zh: '正弦'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const wagner4Name: ProjectionName = {id: 'wagner-4', name: {en: 'Wagner IV', zh: '瓦格纳 IV'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const wagner6Name: ProjectionName = {id: 'wagner-6', name: {en: 'Wagner VI', zh: '瓦格纳 VI'}, family: 'pseudocylindrical', properties: []}
export const wagner7Name: ProjectionName = {id: 'wagner-7', name: {en: 'Wagner VII', zh: '瓦格纳 VII'}, family: 'miscellaneous', properties: ['equal-area']}
export const wagner8Name: ProjectionName = {id: 'wagner-8', name: {en: 'Wagner VIII', zh: '瓦格纳 VIII'}, family: 'miscellaneous', properties: []}
export const kavrayskiy7Name: ProjectionName = {id: 'kavrayskiy-7', name: {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}, family: 'pseudocylindrical', properties: []}
export const naturalEarth2Name: ProjectionName = {id: 'natural-earth-2', name: {en: 'Natural Earth II', zh: '自然地球 II'}, family: 'pseudocylindrical', properties: ['compromise']}
export const pattersonName: ProjectionName = {id: 'patterson', name: {en: 'Patterson', zh: '帕特森'}, family: 'cylindrical', properties: ['compromise']}
export const timesName: ProjectionName = {id: 'times', name: {en: 'Times', zh: '泰晤士'}, family: 'pseudocylindrical', properties: []}
export const crasterParabolicName: ProjectionName = {id: 'craster-parabolic', name: {en: 'Craster parabolic', zh: '克拉斯特抛物线'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const boggsEumorphicName: ProjectionName = {id: 'boggs-eumorphic', name: {en: 'Boggs eumorphic', zh: '博格斯等积'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const foucautName: ProjectionName = {id: 'foucaut', name: {en: 'Foucaut stereographic equivalent', zh: '富科等积'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const loximuthalName: ProjectionName = {id: 'loximuthal', name: {en: 'Loximuthal', zh: '等斜航向'}, family: 'pseudocylindrical', properties: []}
export const mtFlatPolarParabolicName: ProjectionName = {id: 'mt-flat-polar-parabolic', name: {en: 'McBryde–Thomas flat-polar parabolic', zh: '麦克布赖德-托马斯平极抛物线'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mtFlatPolarQuarticName: ProjectionName = {id: 'mt-flat-polar-quartic', name: {en: 'McBryde–Thomas flat-polar quartic', zh: '麦克布赖德-托马斯平极四次'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mtFlatPolarSinusoidalName: ProjectionName = {id: 'mt-flat-polar-sinusoidal', name: {en: 'McBryde–Thomas flat-polar sinusoidal', zh: '麦克布赖德-托马斯平极正弦'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const nellHammerName: ProjectionName = {id: 'nell-hammer', name: {en: 'Nell–Hammer', zh: '内尔-哈默'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const vanDerGrintenName: ProjectionName = {id: 'van-der-grinten', name: {en: 'Van der Grinten', zh: '范德格林滕'}, family: 'polyconic', properties: []}
export const bonneName: ProjectionName = {id: 'bonne', name: {en: 'Bonne (standard parallel 45°)', zh: '彭纳（标准纬线 45°）'}, family: 'pseudoconic', properties: ['equal-area']}
export const polyconicName: ProjectionName = {id: 'polyconic', name: {en: 'American polyconic', zh: '美国多圆锥'}, family: 'polyconic', properties: []}

/** The core five, then the 45 of `/projections`, in the order of `projectionCatalog`: the objects above. */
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
]
