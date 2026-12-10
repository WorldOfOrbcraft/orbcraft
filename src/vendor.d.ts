declare module '@mapbox/martini' {
  export default class Martini {
    constructor(gridSize: number)
    createTile(values: Float32Array): {getMesh(error: number): {vertices: Uint16Array; triangles: Uint32Array}}
  }
}
declare module 'd3-geo-projection' {
  import type {GeoProjection} from 'd3-geo'
  type Factory = () => GeoProjection
  interface Parallel1Projection extends GeoProjection {parallel(degrees: number): this}
  export const geoAitoff: Factory, geoBoggs: Factory, geoCraster: Factory, geoEckert1: Factory, geoEckert2: Factory, geoEckert3: Factory, geoEckert4: Factory, geoEckert5: Factory, geoEckert6: Factory,
    geoFoucaut: Factory, geoHammer: Factory, geoKavrayskiy7: Factory, geoLoximuthal: Factory, geoMiller: Factory, geoMollweide: Factory, geoMtFlatPolarParabolic: Factory, geoMtFlatPolarQuartic: Factory,
    geoMtFlatPolarSinusoidal: Factory, geoNaturalEarth2: Factory, geoNellHammer: Factory, geoPatterson: Factory, geoPolyconic: Factory, geoRobinson: Factory, geoSatellite: Factory, geoSinusoidal: Factory,
    geoTimes: Factory, geoVanDerGrinten: Factory, geoWagner: Factory, geoWagner4: Factory, geoWagner6: Factory, geoWagner7: Factory, geoWinkel3: Factory
  export const geoBonne: () => Parallel1Projection, geoCylindricalEqualArea: () => Parallel1Projection, geoCylindricalStereographic: () => Parallel1Projection
}
