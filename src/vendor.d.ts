declare module 'd3-geo-projection' {
  import type {GeoProjection} from 'd3-geo'
  type Factory = () => GeoProjection
  interface Parallel1Projection extends GeoProjection {parallel(degrees: number): this}
  export const geoAitoff: Factory, geoBoggs: Factory, geoCraster: Factory, geoEckert1: Factory, geoEckert2: Factory, geoEckert3: Factory, geoEckert4: Factory, geoEckert5: Factory, geoEckert6: Factory,
    geoFoucaut: Factory, geoHammer: Factory, geoKavrayskiy7: Factory, geoLoximuthal: Factory, geoMiller: Factory, geoMollweide: Factory, geoMtFlatPolarParabolic: Factory, geoMtFlatPolarQuartic: Factory,
    geoMtFlatPolarSinusoidal: Factory, geoNaturalEarth2: Factory, geoNellHammer: Factory, geoPatterson: Factory, geoPolyconic: Factory, geoRobinson: Factory, geoSatellite: Factory, geoSinusoidal: Factory,
    geoTimes: Factory, geoVanDerGrinten: Factory, geoWagner: Factory, geoWagner4: Factory, geoWagner6: Factory, geoWagner7: Factory, geoWinkel3: Factory,
    geoAugust: Factory, geoBaker: Factory, geoBottomley: Factory, geoBromley: Factory, geoCollignon: Factory, geoEisenlohr: Factory, geoFahey: Factory, geoFoucautSinusoidal: Factory, geoGinzburg4: Factory, geoGinzburg5: Factory, geoGinzburg8: Factory, geoGuyou: Factory, geoHill: Factory, geoHomolosine: Factory, geoHufnagel: Factory, geoHyperelliptical: Factory, geoLagrange: Factory, geoLarrivee: Factory, geoLaskowski: Factory, geoRectangularPolyconic: Factory, geoVanDerGrinten2: Factory, geoVanDerGrinten3: Factory
  export const geoGinzburg6: Factory, geoGinzburg9: Factory, geoVanDerGrinten4: Factory, geoBerghaus: Factory,
    geoGilbert: Factory, geoHammerRetroazimuthal: () => Parallel1Projection, geoPolyhedralWaterman: Factory,
    geoInterruptedBoggs: Factory, geoInterruptedSinusoidal: Factory, geoGringortenQuincuncial: Factory,
    geoInterruptedHomolosine: Factory, geoInterruptedMollweide: Factory, geoPeirceQuincuncial: Factory
  // 0.49 (projections/by-id): more of d3-geo-projection 4.0's factories.
  export const geoAiry: Factory, geoNicolosi: Factory
  export const geoEckert4Raw: Raw, geoRobinsonRaw: Raw, geoWinkel3Raw: Raw, geoGinzburg6Raw: Raw
  type Raw = import('d3-geo').GeoRawProjection
  export const geoHomolosineRaw: Raw, geoMollweideRaw: Raw, geoSinusoidalRaw: Raw, geoBoggsRaw: Raw, geoGuyouRaw: Raw, geoGringortenRaw: Raw,
    geoBakerRaw: Raw, geoBromleyRaw: Raw, geoCrasterRaw: Raw, geoEckert1Raw: Raw, geoEckert2Raw: Raw, geoEckert3Raw: Raw, geoEckert5Raw: Raw, geoEckert6Raw: Raw, geoFaheyRaw: Raw, geoFoucautRaw: Raw, geoKavrayskiy7Raw: Raw, geoMillerRaw: Raw, geoMtFlatPolarParabolicRaw: Raw, geoMtFlatPolarQuarticRaw: Raw, geoMtFlatPolarSinusoidalRaw: Raw, geoNaturalEarth2Raw: Raw, geoNellHammerRaw: Raw, geoPattersonRaw: Raw, geoTimesRaw: Raw, geoWagner4Raw: Raw, geoWagner6Raw: Raw
  export const geoHammerRaw: (A: number, B?: number) => Raw, geoBerghausRaw: (lobes: number) => Raw
  export const geoBonne: () => Parallel1Projection, geoCylindricalEqualArea: () => Parallel1Projection, geoCylindricalStereographic: () => Parallel1Projection
}
