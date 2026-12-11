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
// `equalEarthName`): a page that names a few projections imports those and its bundle carries those alone; the table
// below holds the same objects. A `Label` is the name alone ({en, zh}, no id, family or properties), for a page that
// knows its ids and shows only the names; it equals the `name` of the `Name` (a literal of its own, so that neither
// constant brings the other to a bundle).
export const equalEarthLabel: ProjectionLabel = {en: 'Equal Earth', zh: '等积地球'}
export const equalEarthName: ProjectionName = {id: 'equal-earth', name: {en: 'Equal Earth', zh: '等积地球'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mercatorLabel: ProjectionLabel = {en: 'Mercator', zh: '墨卡托'}
export const mercatorName: ProjectionName = {id: 'mercator', name: {en: 'Mercator', zh: '墨卡托'}, family: 'cylindrical', properties: ['conformal']}
export const orthographicLabel: ProjectionLabel = {en: 'Orthographic', zh: '正射'}
export const orthographicName: ProjectionName = {id: 'orthographic', name: {en: 'Orthographic', zh: '正射'}, family: 'azimuthal', properties: []}
export const equirectangularLabel: ProjectionLabel = {en: 'Equirectangular', zh: '等距圆柱'}
export const equirectangularName: ProjectionName = {id: 'equirectangular', name: {en: 'Equirectangular', zh: '等距圆柱'}, family: 'cylindrical', properties: ['equidistant']}
export const naturalEarthLabel: ProjectionLabel = {en: 'Natural Earth', zh: '自然地球'}
export const naturalEarthName: ProjectionName = {id: 'natural-earth', name: {en: 'Natural Earth', zh: '自然地球'}, family: 'pseudocylindrical', properties: ['compromise']}
export const azimuthalEqualAreaLabel: ProjectionLabel = {en: 'Lambert azimuthal equal-area', zh: '兰伯特方位等积'}
export const azimuthalEqualAreaName: ProjectionName = {id: 'azimuthal-equal-area', name: {en: 'Lambert azimuthal equal-area', zh: '兰伯特方位等积'}, family: 'azimuthal', properties: ['equal-area']}
export const azimuthalEquidistantLabel: ProjectionLabel = {en: 'Azimuthal equidistant', zh: '方位等距'}
export const azimuthalEquidistantName: ProjectionName = {id: 'azimuthal-equidistant', name: {en: 'Azimuthal equidistant', zh: '方位等距'}, family: 'azimuthal', properties: ['equidistant']}
export const stereographicLabel: ProjectionLabel = {en: 'Stereographic', zh: '球面投影（立体）'}
export const stereographicName: ProjectionName = {id: 'stereographic', name: {en: 'Stereographic', zh: '球面投影（立体）'}, family: 'azimuthal', properties: ['conformal']}
export const gnomonicLabel: ProjectionLabel = {en: 'Gnomonic', zh: '心射'}
export const gnomonicName: ProjectionName = {id: 'gnomonic', name: {en: 'Gnomonic', zh: '心射'}, family: 'azimuthal', properties: []}
export const satelliteLabel: ProjectionLabel = {en: 'Satellite (vertical perspective, distance 2)', zh: '卫星（透视，距离 2 倍半径）'}
export const satelliteName: ProjectionName = {id: 'satellite', name: {en: 'Satellite (vertical perspective, distance 2)', zh: '卫星（透视，距离 2 倍半径）'}, family: 'azimuthal', properties: []}
export const conicConformalLabel: ProjectionLabel = {en: 'Lambert conformal conic', zh: '兰伯特等角圆锥'}
export const conicConformalName: ProjectionName = {id: 'conic-conformal', name: {en: 'Lambert conformal conic', zh: '兰伯特等角圆锥'}, family: 'conic', properties: ['conformal']}
export const conicEqualAreaLabel: ProjectionLabel = {en: 'Albers equal-area conic', zh: '阿尔伯斯等积圆锥'}
export const conicEqualAreaName: ProjectionName = {id: 'conic-equal-area', name: {en: 'Albers equal-area conic', zh: '阿尔伯斯等积圆锥'}, family: 'conic', properties: ['equal-area']}
export const conicEquidistantLabel: ProjectionLabel = {en: 'Equidistant conic', zh: '等距圆锥'}
export const conicEquidistantName: ProjectionName = {id: 'conic-equidistant', name: {en: 'Equidistant conic', zh: '等距圆锥'}, family: 'conic', properties: ['equidistant']}
export const transverseMercatorLabel: ProjectionLabel = {en: 'Transverse Mercator', zh: '横轴墨卡托'}
export const transverseMercatorName: ProjectionName = {id: 'transverse-mercator', name: {en: 'Transverse Mercator', zh: '横轴墨卡托'}, family: 'cylindrical', properties: ['conformal']}
export const millerLabel: ProjectionLabel = {en: 'Miller cylindrical', zh: '米勒圆柱'}
export const millerName: ProjectionName = {id: 'miller', name: {en: 'Miller cylindrical', zh: '米勒圆柱'}, family: 'cylindrical', properties: ['compromise']}
export const gallStereographicLabel: ProjectionLabel = {en: 'Gall stereographic', zh: '高尔立体圆柱'}
export const gallStereographicName: ProjectionName = {id: 'gall-stereographic', name: {en: 'Gall stereographic', zh: '高尔立体圆柱'}, family: 'cylindrical', properties: ['compromise']}
export const lambertCylindricalEqualAreaLabel: ProjectionLabel = {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}
export const lambertCylindricalEqualAreaName: ProjectionName = {id: 'lambert-cylindrical-equal-area', name: {en: 'Lambert cylindrical equal-area', zh: '兰伯特等积圆柱'}, family: 'cylindrical', properties: ['equal-area']}
export const behrmannLabel: ProjectionLabel = {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}
export const behrmannName: ProjectionName = {id: 'behrmann', name: {en: 'Behrmann (equal-area cylindrical, 30°)', zh: '贝尔曼等积圆柱（30°）'}, family: 'cylindrical', properties: ['equal-area']}
export const gallPetersLabel: ProjectionLabel = {en: 'Gall–Peters (equal-area cylindrical, 45°)', zh: '高尔-彼得斯等积圆柱（45°）'}
export const gallPetersName: ProjectionName = {id: 'gall-peters', name: {en: 'Gall–Peters (equal-area cylindrical, 45°)', zh: '高尔-彼得斯等积圆柱（45°）'}, family: 'cylindrical', properties: ['equal-area']}
export const mollweideLabel: ProjectionLabel = {en: 'Mollweide', zh: '摩尔威德'}
export const mollweideName: ProjectionName = {id: 'mollweide', name: {en: 'Mollweide', zh: '摩尔威德'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const robinsonLabel: ProjectionLabel = {en: 'Robinson', zh: '罗宾森'}
export const robinsonName: ProjectionName = {id: 'robinson', name: {en: 'Robinson', zh: '罗宾森'}, family: 'pseudocylindrical', properties: ['compromise']}
export const winkelTripelLabel: ProjectionLabel = {en: 'Winkel tripel', zh: '温克尔三重'}
export const winkelTripelName: ProjectionName = {id: 'winkel-tripel', name: {en: 'Winkel tripel', zh: '温克尔三重'}, family: 'miscellaneous', properties: ['compromise']}
export const eckert1Label: ProjectionLabel = {en: 'Eckert I', zh: '埃克特 I'}
export const eckert1Name: ProjectionName = {id: 'eckert-1', name: {en: 'Eckert I', zh: '埃克特 I'}, family: 'pseudocylindrical', properties: []}
export const eckert2Label: ProjectionLabel = {en: 'Eckert II', zh: '埃克特 II'}
export const eckert2Name: ProjectionName = {id: 'eckert-2', name: {en: 'Eckert II', zh: '埃克特 II'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const eckert3Label: ProjectionLabel = {en: 'Eckert III', zh: '埃克特 III'}
export const eckert3Name: ProjectionName = {id: 'eckert-3', name: {en: 'Eckert III', zh: '埃克特 III'}, family: 'pseudocylindrical', properties: []}
export const eckert4Label: ProjectionLabel = {en: 'Eckert IV', zh: '埃克特 IV'}
export const eckert4Name: ProjectionName = {id: 'eckert-4', name: {en: 'Eckert IV', zh: '埃克特 IV'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const eckert5Label: ProjectionLabel = {en: 'Eckert V', zh: '埃克特 V'}
export const eckert5Name: ProjectionName = {id: 'eckert-5', name: {en: 'Eckert V', zh: '埃克特 V'}, family: 'pseudocylindrical', properties: []}
export const eckert6Label: ProjectionLabel = {en: 'Eckert VI', zh: '埃克特 VI'}
export const eckert6Name: ProjectionName = {id: 'eckert-6', name: {en: 'Eckert VI', zh: '埃克特 VI'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const hammerLabel: ProjectionLabel = {en: 'Hammer', zh: '哈默'}
export const hammerName: ProjectionName = {id: 'hammer', name: {en: 'Hammer', zh: '哈默'}, family: 'miscellaneous', properties: ['equal-area']}
export const aitoffLabel: ProjectionLabel = {en: 'Aitoff', zh: '艾托夫'}
export const aitoffName: ProjectionName = {id: 'aitoff', name: {en: 'Aitoff', zh: '艾托夫'}, family: 'miscellaneous', properties: []}
export const sinusoidalLabel: ProjectionLabel = {en: 'Sinusoidal', zh: '正弦'}
export const sinusoidalName: ProjectionName = {id: 'sinusoidal', name: {en: 'Sinusoidal', zh: '正弦'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const wagner4Label: ProjectionLabel = {en: 'Wagner IV', zh: '瓦格纳 IV'}
export const wagner4Name: ProjectionName = {id: 'wagner-4', name: {en: 'Wagner IV', zh: '瓦格纳 IV'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const wagner6Label: ProjectionLabel = {en: 'Wagner VI', zh: '瓦格纳 VI'}
export const wagner6Name: ProjectionName = {id: 'wagner-6', name: {en: 'Wagner VI', zh: '瓦格纳 VI'}, family: 'pseudocylindrical', properties: []}
export const wagner7Label: ProjectionLabel = {en: 'Wagner VII', zh: '瓦格纳 VII'}
export const wagner7Name: ProjectionName = {id: 'wagner-7', name: {en: 'Wagner VII', zh: '瓦格纳 VII'}, family: 'miscellaneous', properties: ['equal-area']}
export const wagner8Label: ProjectionLabel = {en: 'Wagner VIII', zh: '瓦格纳 VIII'}
export const wagner8Name: ProjectionName = {id: 'wagner-8', name: {en: 'Wagner VIII', zh: '瓦格纳 VIII'}, family: 'miscellaneous', properties: []}
export const kavrayskiy7Label: ProjectionLabel = {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}
export const kavrayskiy7Name: ProjectionName = {id: 'kavrayskiy-7', name: {en: 'Kavrayskiy VII', zh: '卡夫赖斯基 VII'}, family: 'pseudocylindrical', properties: []}
export const naturalEarth2Label: ProjectionLabel = {en: 'Natural Earth II', zh: '自然地球 II'}
export const naturalEarth2Name: ProjectionName = {id: 'natural-earth-2', name: {en: 'Natural Earth II', zh: '自然地球 II'}, family: 'pseudocylindrical', properties: ['compromise']}
export const pattersonLabel: ProjectionLabel = {en: 'Patterson', zh: '帕特森'}
export const pattersonName: ProjectionName = {id: 'patterson', name: {en: 'Patterson', zh: '帕特森'}, family: 'cylindrical', properties: ['compromise']}
export const timesLabel: ProjectionLabel = {en: 'Times', zh: '泰晤士'}
export const timesName: ProjectionName = {id: 'times', name: {en: 'Times', zh: '泰晤士'}, family: 'pseudocylindrical', properties: []}
export const crasterParabolicLabel: ProjectionLabel = {en: 'Craster parabolic', zh: '克拉斯特抛物线'}
export const crasterParabolicName: ProjectionName = {id: 'craster-parabolic', name: {en: 'Craster parabolic', zh: '克拉斯特抛物线'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const boggsEumorphicLabel: ProjectionLabel = {en: 'Boggs eumorphic', zh: '博格斯等积'}
export const boggsEumorphicName: ProjectionName = {id: 'boggs-eumorphic', name: {en: 'Boggs eumorphic', zh: '博格斯等积'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const foucautLabel: ProjectionLabel = {en: 'Foucaut stereographic equivalent', zh: '富科等积'}
export const foucautName: ProjectionName = {id: 'foucaut', name: {en: 'Foucaut stereographic equivalent', zh: '富科等积'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const loximuthalLabel: ProjectionLabel = {en: 'Loximuthal', zh: '等斜航向'}
export const loximuthalName: ProjectionName = {id: 'loximuthal', name: {en: 'Loximuthal', zh: '等斜航向'}, family: 'pseudocylindrical', properties: []}
export const mtFlatPolarParabolicLabel: ProjectionLabel = {en: 'McBryde–Thomas flat-polar parabolic', zh: '麦克布赖德-托马斯平极抛物线'}
export const mtFlatPolarParabolicName: ProjectionName = {id: 'mt-flat-polar-parabolic', name: {en: 'McBryde–Thomas flat-polar parabolic', zh: '麦克布赖德-托马斯平极抛物线'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mtFlatPolarQuarticLabel: ProjectionLabel = {en: 'McBryde–Thomas flat-polar quartic', zh: '麦克布赖德-托马斯平极四次'}
export const mtFlatPolarQuarticName: ProjectionName = {id: 'mt-flat-polar-quartic', name: {en: 'McBryde–Thomas flat-polar quartic', zh: '麦克布赖德-托马斯平极四次'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const mtFlatPolarSinusoidalLabel: ProjectionLabel = {en: 'McBryde–Thomas flat-polar sinusoidal', zh: '麦克布赖德-托马斯平极正弦'}
export const mtFlatPolarSinusoidalName: ProjectionName = {id: 'mt-flat-polar-sinusoidal', name: {en: 'McBryde–Thomas flat-polar sinusoidal', zh: '麦克布赖德-托马斯平极正弦'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const nellHammerLabel: ProjectionLabel = {en: 'Nell–Hammer', zh: '内尔-哈默'}
export const nellHammerName: ProjectionName = {id: 'nell-hammer', name: {en: 'Nell–Hammer', zh: '内尔-哈默'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const vanDerGrintenLabel: ProjectionLabel = {en: 'Van der Grinten', zh: '范德格林滕'}
export const vanDerGrintenName: ProjectionName = {id: 'van-der-grinten', name: {en: 'Van der Grinten', zh: '范德格林滕'}, family: 'polyconic', properties: []}
export const bonneLabel: ProjectionLabel = {en: 'Bonne (standard parallel 45°)', zh: '彭纳（标准纬线 45°）'}
export const bonneName: ProjectionName = {id: 'bonne', name: {en: 'Bonne (standard parallel 45°)', zh: '彭纳（标准纬线 45°）'}, family: 'pseudoconic', properties: ['equal-area']}
export const polyconicLabel: ProjectionLabel = {en: 'American polyconic', zh: '美国多圆锥'}
export const polyconicName: ProjectionName = {id: 'polyconic', name: {en: 'American polyconic', zh: '美国多圆锥'}, family: 'polyconic', properties: []}
export const augustLabel: ProjectionLabel = {en: 'August epicycloidal', zh: '奥古斯特外摆线'}
export const augustName: ProjectionName = {id: 'august', name: {en: 'August epicycloidal', zh: '奥古斯特外摆线'}, family: 'miscellaneous', properties: ['conformal']}
export const bakerLabel: ProjectionLabel = {en: 'Baker dinomic', zh: '贝克双模'}
export const bakerName: ProjectionName = {id: 'baker', name: {en: 'Baker dinomic', zh: '贝克双模'}, family: 'pseudocylindrical', properties: []}
export const bottomleyLabel: ProjectionLabel = {en: 'Bottomley', zh: '博顿利'}
export const bottomleyName: ProjectionName = {id: 'bottomley', name: {en: 'Bottomley', zh: '博顿利'}, family: 'pseudoconic', properties: ['equal-area']}
export const bromleyLabel: ProjectionLabel = {en: 'Bromley', zh: '布罗姆利'}
export const bromleyName: ProjectionName = {id: 'bromley', name: {en: 'Bromley', zh: '布罗姆利'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const collignonLabel: ProjectionLabel = {en: 'Collignon', zh: '科利尼翁'}
export const collignonName: ProjectionName = {id: 'collignon', name: {en: 'Collignon', zh: '科利尼翁'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const eisenlohrLabel: ProjectionLabel = {en: 'Eisenlohr', zh: '艾森洛尔'}
export const eisenlohrName: ProjectionName = {id: 'eisenlohr', name: {en: 'Eisenlohr', zh: '艾森洛尔'}, family: 'miscellaneous', properties: ['conformal']}
export const faheyLabel: ProjectionLabel = {en: 'Fahey', zh: '费伊'}
export const faheyName: ProjectionName = {id: 'fahey', name: {en: 'Fahey', zh: '费伊'}, family: 'pseudocylindrical', properties: []}
export const foucautSinusoidalLabel: ProjectionLabel = {en: 'Foucaut sinusoidal', zh: '富科正弦'}
export const foucautSinusoidalName: ProjectionName = {id: 'foucaut-sinusoidal', name: {en: 'Foucaut sinusoidal', zh: '富科正弦'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const ginzburg4Label: ProjectionLabel = {en: 'Ginzburg IV', zh: '金兹堡 IV'}
export const ginzburg4Name: ProjectionName = {id: 'ginzburg-4', name: {en: 'Ginzburg IV', zh: '金兹堡 IV'}, family: 'polyconic', properties: []}
export const ginzburg5Label: ProjectionLabel = {en: 'Ginzburg V', zh: '金兹堡 V'}
export const ginzburg5Name: ProjectionName = {id: 'ginzburg-5', name: {en: 'Ginzburg V', zh: '金兹堡 V'}, family: 'polyconic', properties: []}
export const ginzburg8Label: ProjectionLabel = {en: 'Ginzburg VIII', zh: '金兹堡 VIII'}
export const ginzburg8Name: ProjectionName = {id: 'ginzburg-8', name: {en: 'Ginzburg VIII', zh: '金兹堡 VIII'}, family: 'polyconic', properties: []}
export const guyouLabel: ProjectionLabel = {en: 'Guyou', zh: '居尤'}
export const guyouName: ProjectionName = {id: 'guyou', name: {en: 'Guyou', zh: '居尤'}, family: 'miscellaneous', properties: ['conformal']}
export const hillLabel: ProjectionLabel = {en: 'Hill eucyclic', zh: '希尔'}
export const hillName: ProjectionName = {id: 'hill', name: {en: 'Hill eucyclic', zh: '希尔'}, family: 'pseudoconic', properties: ['equal-area']}
export const homolosineLabel: ProjectionLabel = {en: 'Goode homolosine', zh: '古德等积'}
export const homolosineName: ProjectionName = {id: 'homolosine', name: {en: 'Goode homolosine', zh: '古德等积'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const hufnagelLabel: ProjectionLabel = {en: 'Hufnagel', zh: '胡夫纳格尔'}
export const hufnagelName: ProjectionName = {id: 'hufnagel', name: {en: 'Hufnagel', zh: '胡夫纳格尔'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const hyperellipticalLabel: ProjectionLabel = {en: 'Tobler hyperelliptical', zh: '托布勒超椭圆'}
export const hyperellipticalName: ProjectionName = {id: 'hyperelliptical', name: {en: 'Tobler hyperelliptical', zh: '托布勒超椭圆'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const lagrangeLabel: ProjectionLabel = {en: 'Lagrange', zh: '拉格朗日'}
export const lagrangeName: ProjectionName = {id: 'lagrange', name: {en: 'Lagrange', zh: '拉格朗日'}, family: 'polyconic', properties: ['conformal']}
export const larriveeLabel: ProjectionLabel = {en: 'Larrivée', zh: '拉里韦'}
export const larriveeName: ProjectionName = {id: 'larrivee', name: {en: 'Larrivée', zh: '拉里韦'}, family: 'miscellaneous', properties: []}
export const laskowskiLabel: ProjectionLabel = {en: 'Laskowski tri-optimal', zh: '拉斯科夫斯基三优'}
export const laskowskiName: ProjectionName = {id: 'laskowski', name: {en: 'Laskowski tri-optimal', zh: '拉斯科夫斯基三优'}, family: 'miscellaneous', properties: ['compromise']}
export const rectangularPolyconicLabel: ProjectionLabel = {en: 'Rectangular polyconic', zh: '矩形多圆锥'}
export const rectangularPolyconicName: ProjectionName = {id: 'rectangular-polyconic', name: {en: 'Rectangular polyconic', zh: '矩形多圆锥'}, family: 'polyconic', properties: []}
export const vanDerGrinten2Label: ProjectionLabel = {en: 'Van der Grinten II', zh: '范德格林滕 II'}
export const vanDerGrinten2Name: ProjectionName = {id: 'van-der-grinten-2', name: {en: 'Van der Grinten II', zh: '范德格林滕 II'}, family: 'polyconic', properties: []}
export const vanDerGrinten3Label: ProjectionLabel = {en: 'Van der Grinten III', zh: '范德格林滕 III'}
export const vanDerGrinten3Name: ProjectionName = {id: 'van-der-grinten-3', name: {en: 'Van der Grinten III', zh: '范德格林滕 III'}, family: 'polyconic', properties: []}
export const interruptedHomolosineLabel: ProjectionLabel = {en: 'Goode homolosine (interrupted)', zh: '古德等积（分瓣）'}
export const interruptedHomolosineName: ProjectionName = {id: 'interrupted-homolosine', name: {en: 'Goode homolosine (interrupted)', zh: '古德等积（分瓣）'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const interruptedMollweideLabel: ProjectionLabel = {en: 'Mollweide (interrupted)', zh: '摩尔威德（分瓣）'}
export const interruptedMollweideName: ProjectionName = {id: 'interrupted-mollweide', name: {en: 'Mollweide (interrupted)', zh: '摩尔威德（分瓣）'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const interruptedBoggsLabel: ProjectionLabel = {en: 'Boggs eumorphic (interrupted)', zh: '博格斯等积（分瓣）'}
export const interruptedBoggsName: ProjectionName = {id: 'interrupted-boggs', name: {en: 'Boggs eumorphic (interrupted)', zh: '博格斯等积（分瓣）'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const interruptedSinusoidalLabel: ProjectionLabel = {en: 'Sinusoidal (interrupted)', zh: '正弦（分瓣）'}
export const interruptedSinusoidalName: ProjectionName = {id: 'interrupted-sinusoidal', name: {en: 'Sinusoidal (interrupted)', zh: '正弦（分瓣）'}, family: 'pseudocylindrical', properties: ['equal-area']}
export const berghausLabel: ProjectionLabel = {en: 'Berghaus star', zh: '贝格豪斯星形'}
export const berghausName: ProjectionName = {id: 'berghaus', name: {en: 'Berghaus star', zh: '贝格豪斯星形'}, family: 'azimuthal', properties: []}
export const peirceQuincuncialLabel: ProjectionLabel = {en: 'Peirce quincuncial', zh: '皮尔斯五点形'}
export const peirceQuincuncialName: ProjectionName = {id: 'peirce-quincuncial', name: {en: 'Peirce quincuncial', zh: '皮尔斯五点形'}, family: 'miscellaneous', properties: ['conformal']}
export const gringortenQuincuncialLabel: ProjectionLabel = {en: 'Gringorten quincuncial', zh: '格林戈滕五点形'}
export const gringortenQuincuncialName: ProjectionName = {id: 'gringorten-quincuncial', name: {en: 'Gringorten quincuncial', zh: '格林戈滕五点形'}, family: 'miscellaneous', properties: ['equal-area']}

/** The core five, then the 74 of `/projections`, in the order of `projectionCatalog`: the objects above. */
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
}
