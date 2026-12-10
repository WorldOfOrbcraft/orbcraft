// The projection catalogue beyond the core five: d3-geo's own and the stable, invertible ones of d3-geo-projection.
import {geoAzimuthalEqualArea, geoAzimuthalEquidistant, geoConicConformal, geoConicEqualArea, geoConicEquidistant, geoGnomonic, geoStereographic, geoTransverseMercator, type GeoProjection} from 'd3-geo'
import {
  geoAitoff, geoBoggs, geoBonne, geoCraster, geoCylindricalEqualArea, geoCylindricalStereographic, geoEckert1, geoEckert2, geoEckert3, geoEckert4, geoEckert5, geoEckert6,
  geoFoucaut, geoHammer, geoKavrayskiy7, geoLoximuthal, geoMiller, geoMollweide, geoMtFlatPolarParabolic, geoMtFlatPolarQuartic, geoMtFlatPolarSinusoidal, geoNaturalEarth2,
  geoNellHammer, geoPatterson, geoPolyconic, geoRobinson, geoSatellite, geoSinusoidal, geoTimes, geoVanDerGrinten, geoWagner, geoWagner4, geoWagner6, geoWagner7, geoWinkel3,
} from 'd3-geo-projection'
import {coreProjectionDefinitions, registerProjection, visiblePointProjector, type ProjectionDefinition, type ProjectionFamily, type ProjectionProperty, type UnitBounds} from '../core/projection'
import type {LonLat} from '../core/types'
import type {ExtendedProjectionId} from '../core/types'

export type {ProjectionDefinition, ProjectionFamily, ProjectionProperty, UnitBounds} from '../core/projection'
export {registerProjection, registeredProjections, projectionDefinition, coreProjectionDefinitions} from '../core/projection'

function destination(distance: number, azimuth: number): LonLat {
  const r = distance * Math.PI / 180, a = azimuth * Math.PI / 180
  return [Math.atan2(Math.sin(a) * Math.sin(r), Math.cos(r)) * 180 / Math.PI, Math.asin(Math.sin(r) * Math.cos(a)) * 180 / Math.PI]
}
/**
 * The bounds of the world a projection draws at scale 1, translate [0, 0], no rotation and centre [0, 0], measured
 * by projecting every whole degree of the latitude range (and the edge of its clip circle) through d3's clipping.
 */
export function measureUnitBounds(create: () => GeoProjection, latitudeRange: readonly [number, number] = [-90, 90]): UnitBounds {
  const projection = create().rotate([0, 0, 0]).center([0, 0]).scale(1).translate([0, 0]).clipExtent(null)
  const visible = visiblePointProjector(projection)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const add = (point: LonLat) => {
    const pixel = visible(point)
    if (!pixel || !Number.isFinite(pixel[0]) || !Number.isFinite(pixel[1])) return
    if (pixel[0] < x0) x0 = pixel[0]
    if (pixel[0] > x1) x1 = pixel[0]
    if (pixel[1] < y0) y0 = pixel[1]
    if (pixel[1] > y1) y1 = pixel[1]
  }
  const [south, north] = latitudeRange
  for (let lon = -180; lon <= 180; lon++) {
    for (let lat = Math.ceil(south); lat <= north; lat++) add([lon, lat])
    add([lon, south]); add([lon, north])
  }
  const angle = projection.clipAngle()
  if (angle) for (let azimuth = 0; azimuth < 360; azimuth += .25) add(destination(angle - 1e-6, azimuth))
  if (!(x1 > x0 && y1 > y0)) throw Error('The projection draws no measurable world')
  return [[x0, y0], [x1, y1]]
}
/** Bounds measured once, when first asked for. */
export function measuredBounds(create: () => GeoProjection, latitudeRange?: readonly [number, number]): () => UnitBounds {
  let bounds: UnitBounds | undefined
  return () => bounds ??= measureUnitBounds(create, latitudeRange)
}

type Options = Partial<Pick<ProjectionDefinition, 'camera' | 'latitudeRange'>> & {window?: UnitBounds}
const define = (id: ExtendedProjectionId, en: string, zh: string, family: ProjectionFamily, properties: ProjectionProperty[], create: () => GeoProjection, {window, ...options}: Options = {}): ProjectionDefinition =>
  ({id, name: {en, zh}, family, properties, create, camera: 'rotate', ...options, bounds: window ? () => window : measuredBounds(create, options.latitudeRange)})
const normal = {camera: 'longitude'} as const

/**
 * Every projection here has an inverse, so it can be panned, zoomed about a point, picked and drawn as a terrain
 * raster. Parameters are d3's defaults unless the name says otherwise (the standard parallel of Behrmann and
 * Gall–Peters, Gall's stereographic); the conic ones keep d3's default standard parallels.
 */
export const extendedProjections: readonly ProjectionDefinition[] = [
  define('azimuthal-equal-area', 'Lambert azimuthal equal-area', '兰伯特方位等积', 'azimuthal', ['equal-area'], geoAzimuthalEqualArea),
  define('azimuthal-equidistant', 'Azimuthal equidistant', '方位等距', 'azimuthal', ['equidistant'], geoAzimuthalEquidistant),
  define('stereographic', 'Stereographic', '球面投影（立体）', 'azimuthal', ['conformal'], geoStereographic),
  define('gnomonic', 'Gnomonic', '心射', 'azimuthal', [], geoGnomonic),
  define('satellite', 'Satellite (vertical perspective, distance 2)', '卫星（透视，距离 2 倍半径）', 'azimuthal', [], geoSatellite),
  define('conic-conformal', 'Lambert conformal conic', '兰伯特等角圆锥', 'conic', ['conformal'], geoConicConformal, {...normal, latitudeRange: [-60, 85]}),
  define('conic-equal-area', 'Albers equal-area conic', '阿尔伯斯等积圆锥', 'conic', ['equal-area'], geoConicEqualArea, normal),
  define('conic-equidistant', 'Equidistant conic', '等距圆锥', 'conic', ['equidistant'], geoConicEquidistant, normal),
  // Unbounded across the central meridian's quarter circle: kept to a square of a whole turn, as Mercator is.
  define('transverse-mercator', 'Transverse Mercator', '横轴墨卡托', 'cylindrical', ['conformal'], geoTransverseMercator, {window: [[-Math.PI, -Math.PI], [Math.PI, Math.PI]]}),
  define('miller', 'Miller cylindrical', '米勒圆柱', 'cylindrical', ['compromise'], geoMiller, normal),
  define('gall-stereographic', 'Gall stereographic', '高尔立体圆柱', 'cylindrical', ['compromise'], () => geoCylindricalStereographic().parallel(45), normal),
  define('lambert-cylindrical-equal-area', 'Lambert cylindrical equal-area', '兰伯特等积圆柱', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(0), normal),
  define('behrmann', 'Behrmann (equal-area cylindrical, 30°)', '贝尔曼等积圆柱（30°）', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(30), normal),
  define('gall-peters', 'Gall–Peters (equal-area cylindrical, 45°)', '高尔-彼得斯等积圆柱（45°）', 'cylindrical', ['equal-area'], () => geoCylindricalEqualArea().parallel(45), normal),
  define('mollweide', 'Mollweide', '摩尔威德', 'pseudocylindrical', ['equal-area'], geoMollweide),
  define('robinson', 'Robinson', '罗宾森', 'pseudocylindrical', ['compromise'], geoRobinson),
  define('winkel-tripel', 'Winkel tripel', '温克尔三重', 'miscellaneous', ['compromise'], geoWinkel3),
  define('eckert-1', 'Eckert I', '埃克特 I', 'pseudocylindrical', [], geoEckert1),
  define('eckert-2', 'Eckert II', '埃克特 II', 'pseudocylindrical', ['equal-area'], geoEckert2),
  define('eckert-3', 'Eckert III', '埃克特 III', 'pseudocylindrical', [], geoEckert3),
  define('eckert-4', 'Eckert IV', '埃克特 IV', 'pseudocylindrical', ['equal-area'], geoEckert4),
  define('eckert-5', 'Eckert V', '埃克特 V', 'pseudocylindrical', [], geoEckert5),
  define('eckert-6', 'Eckert VI', '埃克特 VI', 'pseudocylindrical', ['equal-area'], geoEckert6),
  define('hammer', 'Hammer', '哈默', 'miscellaneous', ['equal-area'], geoHammer),
  define('aitoff', 'Aitoff', '艾托夫', 'miscellaneous', [], geoAitoff),
  define('sinusoidal', 'Sinusoidal', '正弦', 'pseudocylindrical', ['equal-area'], geoSinusoidal),
  define('wagner-4', 'Wagner IV', '瓦格纳 IV', 'pseudocylindrical', ['equal-area'], geoWagner4),
  define('wagner-6', 'Wagner VI', '瓦格纳 VI', 'pseudocylindrical', [], geoWagner6),
  define('wagner-7', 'Wagner VII', '瓦格纳 VII', 'miscellaneous', ['equal-area'], geoWagner7),
  define('wagner-8', 'Wagner VIII', '瓦格纳 VIII', 'miscellaneous', [], geoWagner),
  define('kavrayskiy-7', 'Kavrayskiy VII', '卡夫赖斯基 VII', 'pseudocylindrical', [], geoKavrayskiy7),
  define('natural-earth-2', 'Natural Earth II', '自然地球 II', 'pseudocylindrical', ['compromise'], geoNaturalEarth2),
  define('patterson', 'Patterson', '帕特森', 'cylindrical', ['compromise'], geoPatterson, normal),
  define('times', 'Times', '泰晤士', 'pseudocylindrical', [], geoTimes),
  define('craster-parabolic', 'Craster parabolic', '克拉斯特抛物线', 'pseudocylindrical', ['equal-area'], geoCraster),
  define('boggs-eumorphic', 'Boggs eumorphic', '博格斯等积', 'pseudocylindrical', ['equal-area'], geoBoggs),
  define('foucaut', 'Foucaut stereographic equivalent', '富科等积', 'pseudocylindrical', ['equal-area'], geoFoucaut),
  define('loximuthal', 'Loximuthal', '等斜航向', 'pseudocylindrical', [], geoLoximuthal),
  define('mt-flat-polar-parabolic', 'McBryde–Thomas flat-polar parabolic', '麦克布赖德-托马斯平极抛物线', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarParabolic),
  define('mt-flat-polar-quartic', 'McBryde–Thomas flat-polar quartic', '麦克布赖德-托马斯平极四次', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarQuartic),
  define('mt-flat-polar-sinusoidal', 'McBryde–Thomas flat-polar sinusoidal', '麦克布赖德-托马斯平极正弦', 'pseudocylindrical', ['equal-area'], geoMtFlatPolarSinusoidal),
  define('nell-hammer', 'Nell–Hammer', '内尔-哈默', 'pseudocylindrical', ['equal-area'], geoNellHammer),
  define('van-der-grinten', 'Van der Grinten', '范德格林滕', 'polyconic', [], geoVanDerGrinten),
  define('bonne', 'Bonne (standard parallel 45°)', '彭纳（标准纬线 45°）', 'pseudoconic', ['equal-area'], geoBonne),
  define('polyconic', 'American polyconic', '美国多圆锥', 'polyconic', [], geoPolyconic),
]

/** Register the catalogue (or the given ids of it) with createProjection; registering twice is harmless. */
export function registerExtendedProjections(ids?: readonly ExtendedProjectionId[]): void {
  for (const definition of extendedProjections) if (!ids || ids.includes(definition.id as ExtendedProjectionId)) registerProjection(definition)
}
/** The core five and the catalogue, in that order. */
export const projectionCatalog: readonly ProjectionDefinition[] = [...coreProjectionDefinitions, ...extendedProjections]
