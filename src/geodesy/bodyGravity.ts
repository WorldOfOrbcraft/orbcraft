/**
 * Pinned kernel provenance. Only IDs 1-10, 199, 299, 301 and 399 were restored
 * from DE440 ASTRO-VALUES. Other entries retain the kernel's Horizons provenance.
 */
export const GM_DE440 = /* @__PURE__ */ Object.freeze({
  id: 'gm_de440',
  filename: 'gm_de440.tpc',
  publisher: 'NASA/JPL Navigation and Ancillary Information Facility',
  kernelDate: '2022-12-14',
  url: 'https://naif.jpl.nasa.gov/pub/naif/generic_kernels/pck/gm_de440.tpc',
  sha256: '924ddf4fb9ead9fe8a1aa55780bcabde40b09d00065d58226e24b68d8092f140',
  originalUnit: 'km^3/s^2',
  unit: 'm^3/s^2',
  naifIds: 'https://naif.jpl.nasa.gov/pub/naif/toolkit_docs/C/req/naif_ids.html',
  de440Reference: 'https://doi.org/10.3847/1538-3881/abd414',
} as const)

export type BodyGravityKind = 'system-barycenter' | 'star' | 'planet' | 'dwarf-planet' | 'natural-satellite'
  | 'minor-planet' | 'minor-planet-primary' | 'minor-planet-satellite'

export type BodyGravityStatus = 'kernel-value' | 'kernel-zero' | 'system-assigned'

export interface BodyGravity {
  readonly naif: number
  readonly gmM3S2: number
  readonly source: typeof GM_DE440.id
  readonly solution: 'de440-astro-values' | 'horizons-kernel'
  readonly kind: BodyGravityKind
  /** The system whose barycenter has a different exact NAIF ID. */
  readonly systemNaif?: number
  /** For a minor-planet companion, this is the permanent number of its primary. */
  readonly permanentNumber?: number
  /** A zero or aggregate allocated to a primary is a kernel convention. */
  readonly status: BodyGravityStatus
}

// All active BODY<n>_GM assignments, sorted by exact key. Decimal exponents were
// shifted by nine before conversion to Number, retaining the source digits.
// Validate against the pinned file with tools/audit/body-gravity.ts.
const entries: readonly (readonly [naif: number, gmM3S2: number])[] = [
  [1, 2.2031868551400003e13],
  [2, 3.2485859200000000e14],
  [3, 4.0350323562548019e14],
  [4, 4.2828375815756102e13],
  [5, 1.2671276409999998e17],
  [6, 3.7940584841799997e16],
  [7, 5.7945563999999985e15],
  [8, 6.8365271005803989e15],
  [9, 9.7550000000000000e11],
  [10, 1.3271244004127942e20],
  [199, 2.2031868551400003e13],
  [299, 3.2485859200000000e14],
  [301, 4.9028001184575496e12],
  [399, 3.9860043550702266e14],
  [401, 7.087546066894452e5],
  [402, 9.615569648120313e4],
  [499, 4.282837362069909e13],
  [501, 5.959915466180539e12],
  [502, 3.202712099607295e12],
  [503, 9.887832752719638e12],
  [504, 7.179283402579837e12],
  [505, 1.645634534798259e8],
  [506, 1.515524299611265e8],
  [514, 3.014800000000000e7],
  [515, 1.390000000000000e5],
  [516, 2.501000000000000e6],
  [599, 1.266865319003704e17],
  [601, 2.503488768152587e9],
  [602, 7.210366688598896e9],
  [603, 4.121352885489587e10],
  [604, 7.311607172482067e10],
  [605, 1.539417519146563e11],
  [606, 8.978137095521046e12],
  [607, 3.704913747932265e8],
  [608, 1.205151060137642e11],
  [609, 5.547860052791678e8],
  [610, 1.265765099012197e8],
  [611, 3.512333288208074e7],
  [612, 4.757419551776972e5],
  [615, 3.718871247516475e5],
  [616, 1.075208001007610e7],
  [617, 9.290325122028795e6],
  [699, 3.793120623436167e16],
  [701, 8.346344431770477e10],
  [702, 8.509338094489388e10],
  [703, 2.269437003741248e11],
  [704, 2.053234302535623e11],
  [705, 4.319516899232100e9],
  [799, 5.793951256527211e15],
  [801, 1.428495462910464e12],
  [803, 8.530281246540886e6],
  [804, 2.358873197992170e7],
  [805, 1.167318403814998e8],
  [806, 1.898985039060690e8],
  [807, 2.548437405693583e8],
  [808, 2.583422379120727e9],
  [899, 6.835103145462294e15],
  [901, 1.058799888601881e11],
  [902, 3.048175648169760e6],
  [903, 3.211039206155255e6],
  [904, 1.110040850536676e6],
  [905, 0.000000000000000e9],
  [999, 8.696138177608748e11],
  [2000001, 6.2628888644409933e10],
  [2000002, 1.3665878145967422e10],
  [2000003, 1.9205707002025889e9],
  [2000004, 1.7288232879171513e10],
  [2000007, 1.1398723232184107e9],
  [2000010, 5.6251476453852289e9],
  [2000015, 2.0230209871098284e9],
  [2000016, 1.5896582441709424e9],
  [2000031, 1.0793714577033560e9],
  [2000052, 2.6830359242821795e9],
  [2000065, 9.3810575639151328e8],
  [2000087, 2.1682320736996910e9],
  [2000088, 1.1898077088121908e9],
  [2000107, 1.4437384031866001e9],
  [2000433, 4.463e5],
  [2000511, 3.8944831481705644e9],
  [2000704, 2.8304096393299849e9],
  [20050000, 9.565e10],
  [20065803, 3.70362727488241e1],
  [20090482, 4.203e10],
  [20120347, 3.291e10],
  [20136108, 2.656e11],
  [20136199, 1.0989e12],
  [20469705, 1.47e8],
  [20612095, 2.68e7],
  [20612687, 9.4e7],
  [53031823, 1.77e8],
  [53092511, 1.49e8],
  [120050000, 4.78010994502749e7],
  [120065803, 3.39845587494e-1],
  [120090482, 3.470366973e9],
  [120120347, 0.0e9],
  [120136108, 1.151e9],
  [120136199, 0.e9],
  [120469705, 0.e9],
  [120612095, 0.e9],
  [120612687, 0.e9],
  [153031823, 0.e9],
  [153092511, 0.e9],
  [220136108, 3.6e7],
  [920050000, 9.56021989005497e10],
  [920065803, 3.6696427161329e1],
  [920090482, 3.855963303e10],
  [920120347, 3.291e10],
  [920136108, 2.64413e11],
  [920136199, 1.0989e12],
  [920469705, 1.47e8],
  [920612095, 2.68e7],
  [920612687, 9.4e7],
  [953031823, 1.77e8],
  [953092511, 1.49e8],
]

// 0.46: the table is built on first use, so that a page importing only `GM_DE440` (or `solarCatalogSources` of
// /solar/catalog) does not carry it.
let table: {gravities: readonly BodyGravity[]; byId: Map<number, BodyGravity>} | undefined
function gravityTable() {
  if (table) return table
  const de440Ids = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 199, 299, 301, 399])
  const gmById = new Map(entries)
  const nonzeroCompanions = new Set<number>()
  const kernelCompanions = new Set<number>()
  for (const [naif, gm] of entries) {
    if (naif < 100000000 || naif >= 900000000) continue
    const systemNaif = naif % 100000000
    kernelCompanions.add(systemNaif)
    if (gm > 0) nonzeroCompanions.add(systemNaif)
  }
  const gravities = Object.freeze(entries.map(([naif, gmM3S2]): BodyGravity => {
    const identity = classify(naif, gmById)
    const system = identity.systemNaif
    const aggregateAssigned = identity.kind === 'minor-planet-primary' && system !== undefined
      && gmById.get(system) === gmM3S2 && kernelCompanions.has(system) && !nonzeroCompanions.has(system)
    return Object.freeze({
      naif, gmM3S2, source: GM_DE440.id,
      solution: de440Ids.has(naif) ? 'de440-astro-values' : 'horizons-kernel',
      status: gmM3S2 === 0 ? 'kernel-zero' : aggregateAssigned ? 'system-assigned' : 'kernel-value',
      ...identity,
    })
  }))
  return table = {gravities, byId: new Map(gravities.map(row => [row.naif, row]))}
}

function classify(naif: number, gmById: ReadonlyMap<number, number>): Pick<BodyGravity, 'kind' | 'systemNaif' | 'permanentNumber'> {
  if (naif >= 1 && naif <= 9) return {kind: 'system-barycenter'}
  if (naif === 10) return {kind: 'star'}
  if (naif >= 100 && naif <= 999) {
    const systemNaif = Math.floor(naif / 100)
    if (naif === 999) return {kind: 'dwarf-planet', systemNaif}
    return {kind: naif % 100 === 99 ? 'planet' : 'natural-satellite', systemNaif}
  }
  if (naif >= 2000001 && naif <= 2999999) return {kind: 'minor-planet', permanentNumber: naif - 2000000}
  const base = naif % 100000000
  const numbered = base >= 20000001 && base <= 49999999 ? {permanentNumber: base - 20000000} : {}
  if (naif >= 100000000) {
    return {
      kind: naif >= 900000000 ? 'minor-planet-primary' : 'minor-planet-satellite',
      systemNaif: base,
      ...numbered,
    }
  }
  return {kind: gmById.has(900000000 + base) ? 'system-barycenter' : 'minor-planet', ...numbered}
}


/** Reads an exact kernel assignment. Missing IDs are not aliased or inferred. */
export function bodyGravity(naif: number): BodyGravity | undefined {
  return gravityTable().byId.get(naif)
}

/** All kernel assignments in increasing numeric NAIF ID order. */
export function bodyGravities(): readonly BodyGravity[] {
  return gravityTable().gravities
}
