// Single-scattering atmosphere for globe materials (docs/render-realism-0280.md).
//
// Model: an exponential Rayleigh and Mie atmosphere over a sphere, lit by a distant sun, single scattering only
// (Nishita et al. 1993, "Display of the Earth taking into account atmospheric scattering"; O'Neil 2005, GPU Gems 2
// ch. 16). Optical depth toward the sun uses a closed-form Chapman grazing-incidence function (see `chapman`; the
// same idea as Schüler 2012, GPU Pro 3), so one view ray needs one loop and no inner march. The Earth coefficients are Bruneton & Neyret 2008 ("Precomputed Atmospheric
// Scattering", EGSR) at 680, 550 and 440 nm. Aerosols other than one Mie layer are left out. Two optional terms (0.29,
// docs/render-0290.md) are off unless the parameters ask for them: ozone absorption in a tent layer (Bruneton 2017) and
// multiple scattering from a small table in the manner of Hillaire 2020; without them the sky after sunset is darker and
// less blue than the real one. A caster's shadow (`eclipseGLSL`) removes sunlight from the air column when the host
// defines `OC_AIR_SUN_VISIBLE(p)`.
//
// Units: the GLSL works in planet radii in the body-fixed frame. `atmosphereUniforms` converts SI parameters with
// the planet radius. Radiance is in the materials' display convention, where a white Lambert surface under the sun
// at normal incidence has radiance 1, so the solar irradiance is π.

/** SI parameters of an exponential Rayleigh plus Mie atmosphere. */
export interface AtmosphereScattering {
  /** Rayleigh scattering coefficients at sea level for red, green and blue, in m⁻¹. */
  readonly rayleigh: readonly [number, number, number]
  /** Rayleigh density scale height, m. */
  readonly rayleighHeightM: number
  /** Mie scattering coefficient at sea level, m⁻¹ (grey). */
  readonly mie: number
  /** Mie extinction over scattering (≥ 1; absorption by the aerosol). */
  readonly mieExtinction: number
  /** Mie density scale height, m. */
  readonly mieHeightM: number
  /** Henyey–Greenstein (Cornette–Shanks form) asymmetry, -1 to 1. */
  readonly mieG: number
  /** Height of the top of the drawn shell above the reference surface, m. */
  readonly topM: number
  /**
   * Ozone absorption at the peak of its layer, m⁻¹, red, green and blue (0.29). Omitted or zero: no ozone, the 0.28
   * output. Bruneton 2017 and Hillaire 2020 use 0.650, 1.881 and 0.085 × 10⁻⁶ for Earth (about 300 Dobson units).
   */
  readonly ozone?: readonly [number, number, number]
  /** Tent profile of the ozone layer: density 1 at `peakM`, 0 at `peakM ± halfWidthM`. Default 25 km ± 15 km. */
  readonly ozoneLayer?: {readonly peakM: number; readonly halfWidthM: number}
  /**
   * Multiple scattering (0.29): adds the isotropic light of all higher orders from a precomputed table of the
   * Hillaire 2020 transfer (`atmosphereTable`). Default false, the 0.28 single-scattering output.
   */
  readonly multipleScattering?: boolean
  /** Lambert albedo of the ground under the air, for the multiple-scattering bounce. Default 0.1 (Bruneton 2017). */
  readonly groundAlbedo?: number
  /**
   * In a caster's shadow, weight the multiple-scattering term by the sunlit share of the air around each point within
   * a few photon mean free paths, instead of by the point's own view of the sun (0.30, docs/render-0300.md §3). The
   * umbra then keeps the higher orders scattered in from the lit air outside it. Needs `multipleScattering` and an
   * eclipse. Default false, the 0.29 output.
   */
  readonly eclipseTransport?: boolean
}

/** Earth, clear sky: Bruneton & Neyret 2008. The top is at 7.5 Rayleigh scale heights (density 5.5 × 10⁻⁴). */
export const EARTH_ATMOSPHERE: AtmosphereScattering = /* @__PURE__ */ Object.freeze({
  rayleigh: /* @__PURE__ */ Object.freeze([5.8e-6, 13.5e-6, 33.1e-6]) as unknown as readonly [number, number, number],
  rayleighHeightM: 8000,
  mie: 20e-6,
  mieExtinction: 1 / .9,
  mieHeightM: 1200,
  mieG: .76,
  topM: 60000,
})

/**
 * Earth with the two 0.29 terms switched on: ozone in a 10–40 km tent layer peaking at 25 km and multiple scattering
 * with ground albedo 0.1 (Bruneton 2017, "A qualitative and quantitative evaluation of 8 clear sky models", and his
 * reference implementation; Hillaire 2020, "A scalable and production ready sky and atmosphere rendering technique",
 * EGSR). Same Rayleigh and Mie layers as `EARTH_ATMOSPHERE`.
 */
export const EARTH_ATMOSPHERE_FULL: AtmosphereScattering = /* @__PURE__ */ fullAtmosphere()
// 0.46: a function called once, so that a bundler can drop the object (and its spread) when nothing uses it.
function fullAtmosphere(): AtmosphereScattering {
  return Object.freeze({
    ...EARTH_ATMOSPHERE,
    ozone: /* @__PURE__ */ Object.freeze([.650e-6, 1.881e-6, .085e-6]) as unknown as readonly [number, number, number],
    ozoneLayer: /* @__PURE__ */ Object.freeze({peakM: 25000, halfWidthM: 15000}),
    multipleScattering: true,
    groundAlbedo: .1,
  })
}

/** Throws a RangeError unless every parameter is finite and in range. */
export function checkAtmosphere(air: AtmosphereScattering, radiusM: number) {
  const values = [...air.rayleigh, air.rayleighHeightM, air.mie, air.mieExtinction, air.mieHeightM, air.mieG, air.topM, radiusM]
  if (!values.every(Number.isFinite) || air.rayleigh.length !== 3 || air.rayleigh.some(b => b < 0) || air.mie < 0 ||
      !(air.rayleighHeightM > 0) || !(air.mieHeightM > 0) || !(air.mieExtinction >= 1) || Math.abs(air.mieG) >= 1 ||
      !(air.topM > 0) || !(radiusM > 0) || air.topM > radiusM)
    throw new RangeError('Atmosphere parameters must be finite, non-negative scattering, positive heights below the radius and |g| < 1')
  const layer = air.ozoneLayer
  if (air.ozone && (air.ozone.length !== 3 || !air.ozone.every(b => Number.isFinite(b) && b >= 0)) ||
      layer && !(layer.halfWidthM > 0 && Number.isFinite(layer.peakM) && Number.isFinite(layer.halfWidthM)) ||
      air.groundAlbedo !== undefined && !(air.groundAlbedo >= 0 && air.groundAlbedo <= 1) ||
      air.eclipseTransport !== undefined && typeof air.eclipseTransport !== 'boolean')
    throw new RangeError('Ozone must be three finite non-negative coefficients with a positive layer width, and ground albedo in [0, 1]')
}

const hasOzone = (air: AtmosphereScattering) => !!air.ozone && air.ozone.some(b => b > 0)
/** Whether the parameters need the precomputed table (`atmosphereTable`): ozone or multiple scattering. */
export function atmosphereNeedsTable(air: AtmosphereScattering) {return hasOzone(air) || !!air.multipleScattering}

/** Uniform values in planet radii: shape [top radius, R/H_R, R/H_M], rayleigh β·R, mie [β·R, extinction β·R, g]. */
export function atmosphereUniforms(air: AtmosphereScattering, radiusM: number) {
  checkAtmosphere(air, radiusM)
  return {
    shape: [1 + air.topM / radiusM, radiusM / air.rayleighHeightM, radiusM / air.mieHeightM] as [number, number, number],
    rayleigh: air.rayleigh.map(b => b * radiusM) as [number, number, number],
    mie: [air.mie * radiusM, air.mie * air.mieExtinction * radiusM, air.mieG] as [number, number, number],
    /** Ozone β·R at the peak, red, green, blue (zeros without ozone). */
    ozone: (hasOzone(air) ? air.ozone!.map(b => b * radiusM) : [0, 0, 0]) as [number, number, number],
    /** 1 when multiple scattering takes the shadowed air's surroundings (`eclipseTransport`), else 0. */
    transport: +!!(air.eclipseTransport && air.multipleScattering),
    /** [table bound (0/1), multiple scattering (0/1), ozone peak height, ozone half width], heights in radii. */
    layer: [+atmosphereNeedsTable(air), +!!air.multipleScattering, (air.ozoneLayer?.peakM ?? 25000) / radiusM,
      (air.ozoneLayer?.halfWidthM ?? 15000) / radiusM] as [number, number, number, number],
  }
}

// 0.46: made on first use, so that importing a constant of this module does not run (and bundle) the kernel.
let made: ReturnType<typeof atmosphereKernel> | undefined
const kernel = () => made ??= atmosphereKernel()

/**
 * Column density along a ray, in units of (sea-level density × scale height): Ch(x, χ)·exp(−h) for a ray from height
 * h (scale heights) above a sphere of radius X (scale heights) at zenith cosine `cosZ`. Above the horizon it uses
 * Chapman's large-x form Ch = √(πx/2)·erfcx(y), y = √(x/2)·cos χ (Chapman 1931; Rees 1989, "Physics and chemistry of
 * the upper atmosphere", §2.2). erfcx(y) ≈ 1/((1 − a)√π·y + a√(πy² + 1/a²)), the form of Ren & MacKenzie 2007
 * ("Closed-form approximations to the error and complementary error functions") with a = 0.344 fitted here: exact
 * at y = 0 and as y → ∞, within 0.35 % between. Below the
 * horizon the ray passes its tangent point at radius x_t = x·sin χ, and the column is twice the horizontal column
 * there less the column of the reversed ray (the planet's soft shadow). Same expression as the GLSL `ocChapman`;
 * the unit test bounds its error against numerical integration.
 */
export const chapman: ReturnType<typeof atmosphereKernel>['chapman'] = (...args) => kernel().chapman(...args)

/** Columns (sun zenith cosine) and rows (height) of `atmosphereTable`. */
export const ATMOSPHERE_TABLE_SIZE = [64, 32] as const

/** Everything the table build reads, in planet radii (`atmosphereUniforms`), so a worker needs nothing else. */
interface TableInput {
  width: number; height: number
  top: number; kR: number; kM: number
  rayleigh: readonly number[]; mieS: number; mieE: number; ozone: readonly number[]
  multiple: number; peak: number; half: number; albedo: number
}

/**
 * The table's numerics as one self-contained factory: no imports and no module state, so `atmosphereTableAsync` can
 * run its source in a worker and get the same numbers (0.30, docs/render-0300.md §5).
 *
 * `chapman(X, h, cosZ)`: column density along a ray, in units of (sea-level density × scale height): Ch(x, χ)·exp(−h)
 * for a ray from height h (scale heights) above a sphere of radius X (scale heights) at zenith cosine `cosZ`. Above the
 * horizon it uses Chapman's large-x form Ch = √(πx/2)·erfcx(y), y = √(x/2)·cos χ (Chapman 1931; Rees 1989, "Physics
 * and chemistry of the upper atmosphere", §2.2). erfcx(y) ≈ 1/((1 − a)√π·y + a√(πy² + 1/a²)), the form of Ren &
 * MacKenzie 2007 ("Closed-form approximations to the error and complementary error functions") with a = 0.344 fitted
 * here: exact at y = 0 and as y → ∞, within 0.35 % between. Below the horizon the ray passes its tangent point at radius
 * x_t = x·sin χ, and the column is twice the horizontal column there less the column of the reversed ray (the planet's
 * soft shadow). Same expression as the GLSL `ocChapman`; the unit test bounds its error against numerical integration.
 *
 * `build(input)`: the RGBA table described at `atmosphereTable`.
 */
function atmosphereKernel() {
  const ERFCX_A = .344
  const chapman = (X: number, h: number, cosZ: number) => {
    const x = X + h
    const up = (c: number) => {
      const y = Math.sqrt(x / 2) * c
      return Math.sqrt(Math.PI * x / 2) / ((1 - ERFCX_A) * Math.sqrt(Math.PI) * y + ERFCX_A * Math.sqrt(Math.PI * y * y + 1 / ERFCX_A ** 2))
    }
    if (cosZ >= 0) return up(cosZ) * Math.exp(-h)
    const xt = Math.sqrt(1 - cosZ * cosZ) * x
    return 2 * Math.sqrt(Math.PI * xt / 2) * Math.exp(Math.min(X - xt, 80)) - up(-cosZ) * Math.exp(-h)
  }
  // Shared with the GLSL `ocAirTableAt`: u = ½ + ½·sign(μ)·√|μ| resolves the horizon, v = √(h / thickness) the low air.
  const tableMu = (u: number) => {const x = 2 * u - 1; return Math.sign(x) * x * x}
  const tableU = (mu: number) => .5 + .5 * Math.sign(mu) * Math.sqrt(Math.abs(mu))
  // Ozone tent density at height h, in the units of `atmosphereUniforms(...).layer`.
  const tent = (h: number, peak: number, half: number) => Math.max(0, 1 - Math.abs(h - peak) / half)
  // Ozone column (peak density × planet radius) along the whole line from radius r toward zenith cosine μ, through
  // the planet where it passes below the horizon (the tent is empty under 10 km), so it stays continuous. Integrates
  // only the parts of the line inside the tent's shell, each with 96 midpoints.
  const ozoneColumn = (r: number, mu: number, peak: number, half: number) => {
    const lo = 1 + Math.max(0, peak - half), hi = 1 + peak + half
    // r(t)² = r² + 2rμt + t²: the line is inside radius R for t in [−rμ − √D, −rμ + √D], D = r²μ² − r² + R².
    const span = (R: number) => {const D = r * r * mu * mu - r * r + R * R; return D > 0 ? [-r * mu - Math.sqrt(D), -r * mu + Math.sqrt(D)] : undefined}
    const outer = span(hi)
    if (!outer) return 0
    const inner = span(lo)
    const parts = inner ? [[outer[0], inner[0]], [inner[1], outer[1]]] : [outer]
    let sum = 0
    for (const [from, to] of parts) {
      const a = Math.max(0, from), b = Math.max(0, to)
      if (!(b > a)) continue
      const n = 96, ds = (b - a) / n
      for (let k = 0; k < n; k++) {
        const t = a + (k + .5) * ds
        sum += tent(Math.sqrt(Math.max(0, r * r + 2 * r * mu * t + t * t)) - 1, peak, half) * ds
      }
    }
    return sum
  }
  const build = (input: TableInput) => {
    const {width, height, top, kR, kM, rayleigh, mieS, mieE, ozone, multiple, peak, half, albedo} = input
    const thickness = top - 1, ozoneOn = ozone.some(b => b > 0)
    const data = new Float32Array(width * height * 4)
    const columns = new Float64Array(width * height)
    for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
      const v = j / (height - 1), h = v * v * thickness
      columns[j * width + i] = ozoneOn ? ozoneColumn(1 + h, tableMu(i / (width - 1)), peak, half) : 0
    }
    const column = (h: number, mu: number) => {
      const x = Math.min(width - 1, Math.max(0, tableU(mu) * (width - 1)))
      const y = Math.min(height - 1, Math.max(0, Math.sqrt(Math.max(0, h) / thickness) * (height - 1)))
      const i = Math.min(width - 2, Math.floor(x)), k = Math.min(height - 2, Math.floor(y)), fx = x - i, fy = y - k
      const at = (a: number, b: number) => columns[b * width + a]
      return (at(i, k) * (1 - fx) + at(i + 1, k) * fx) * (1 - fy) + (at(i, k + 1) * (1 - fx) + at(i + 1, k + 1) * fx) * fy
    }
    const sunDepth = (r: number, mu: number, out: Float64Array) => {
      const h = r - 1, rd = chapman(kR, h * kR, mu) / kR, md = chapman(kM, h * kM, mu) / kM, oz = column(h, mu)
      for (let c = 0; c < 3; c++) out[c] = Math.exp(-(rayleigh[c] * rd + mieE * md + ozone[c] * oz))
      return out
    }
    if (multiple) {
      // Hillaire 2020 integrates 64 directions per cell; the transfer is smooth, so a 32 × 16 grid is interpolated.
      const MW = 32, MH = 16, N = 64, steps = 20
      const psi = new Float64Array(MW * MH * 3)
      const dirs: [number, number, number][] = []
      for (let k = 0; k < N; k++) {
        const y = 1 - (k + .5) / N * 2, rr = Math.sqrt(1 - y * y), a = k * Math.PI * (3 - Math.sqrt(5))
        dirs.push([rr * Math.cos(a), y, rr * Math.sin(a)])
      }
      const sun = new Float64Array(3), T = new Float64Array(3), L = new Float64Array(3), F = new Float64Array(3)
      for (let j = 0; j < MH; j++) for (let i = 0; i < MW; i++) {
        const v = j / (MH - 1), r = 1 + v * v * thickness, mus = tableMu(i / (MW - 1)), sx = Math.sqrt(1 - mus * mus)
        L.fill(0); F.fill(0)
        for (const [dx, dy, dz] of dirs) {
          const ground = r * r * dy * dy - r * r + 1
          const hits = dy < 0 && ground >= 0
          const end = hits ? -r * dy - Math.sqrt(ground) : -r * dy + Math.sqrt(r * r * dy * dy - r * r + top * top)
          const ds = end / steps
          // Ozone between x and y from the column table: C(y, toward x) − C(x, same direction), as the shader does.
          const fromX = column(r - 1, -dy)
          T.fill(1)
          for (let k = 0; k < steps; k++) {
            const t = (k + .5) * ds, px = dx * t, py = r + dy * t, pz = dz * t
            const ry = Math.sqrt(px * px + py * py + pz * pz), hy = ry - 1
            const dR = Math.exp(-hy * kR), dM = Math.exp(-hy * kM)
            const oz = ozoneOn ? Math.max(0, column(hy, -(px * dx + py * dy + pz * dz) / ry) - fromX) : 0
            sunDepth(ry, (px * sx + py * mus) / ry, sun)
            for (let c = 0; c < 3; c++) {
              const scatter = rayleigh[c] * dR + mieS * dM, extinction = rayleigh[c] * dR + mieE * dM
              const through = Math.exp(-extinction * ds), part = extinction > 0 ? (1 - through) / extinction : ds
              const view = T[c] * Math.exp(-ozone[c] * oz)
              // Analytic integration over the step (Hillaire 2015, energy-conserving).
              L[c] += view * scatter * sun[c] / (4 * Math.PI) * part
              F[c] += view * scatter * part
              T[c] *= through
            }
          }
          if (hits) {
            const gx = dx * end, gy = r + dy * end, gz = dz * end, gl = Math.sqrt(gx * gx + gy * gy + gz * gz)
            const mug = (gx * sx + gy * mus) / gl
            const oz = ozoneOn ? Math.max(0, column(0, -(gx * dx + gy * dy + gz * dz) / gl) - fromX) : 0
            if (mug > 0) {
              sunDepth(1, mug, sun)
              for (let c = 0; c < 3; c++) L[c] += T[c] * Math.exp(-ozone[c] * oz) * sun[c] * mug * albedo / Math.PI
            }
          }
        }
        for (let c = 0; c < 3; c++) psi[(j * MW + i) * 3 + c] = L[c] / N / (1 - Math.min(.999, F[c] / N))
      }
      for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
        // Same parameterisation on both grids, so bilinear interpolation in (u, v).
        const x = i / (width - 1) * (MW - 1), y = j / (height - 1) * (MH - 1)
        const a = Math.min(MW - 2, Math.floor(x)), b = Math.min(MH - 2, Math.floor(y)), fx = x - a, fy = y - b
        for (let c = 0; c < 3; c++) {
          const at = (p: number, q: number) => psi[(q * MW + p) * 3 + c]
          data[(j * width + i) * 4 + c] = (at(a, b) * (1 - fx) + at(a + 1, b) * fx) * (1 - fy) + (at(a, b + 1) * (1 - fx) + at(a + 1, b + 1) * fx) * fy
        }
      }
    }
    for (let k = 0; k < width * height; k++) data[k * 4 + 3] = columns[k]
    return data
  }
  return {chapman, build}
}

function tableInput(air: AtmosphereScattering, radiusM: number): TableInput {
  const {shape: [top, kR, kM], rayleigh, mie: [mieS, mieE], ozone, layer: [, multiple, peak, half]} = atmosphereUniforms(air, radiusM)
  const [width, height] = ATMOSPHERE_TABLE_SIZE
  return {width, height, top, kR, kM, rayleigh, mieS, mieE, ozone, multiple, peak, half, albedo: air.groundAlbedo ?? .1}
}

const tables = new Map<string, Float32Array>()
/** Seconds spent building the last table that was not cached (the docs report it). */
export let atmosphereTableSeconds = 0
// eclipseTransport only changes how the shader reads the table.
function tableKey(air: AtmosphereScattering, radiusM: number) {
  const {eclipseTransport: _, ...table} = air
  return JSON.stringify([table, radiusM])
}
function remember(key: string, data: Float32Array) {
  if (tables.size >= 8) tables.delete(tables.keys().next().value!)
  tables.set(key, data)
}

/**
 * Precomputed table for the 0.29 terms, RGBA float, `ATMOSPHERE_TABLE_SIZE`, rows from the ground up. RGB: the
 * multiple-scattering transfer Ψ_ms of Hillaire 2020 (§5.5): second-order isotropic radiance L₂ over 64 directions
 * and the geometric series 1 / (1 − f_ms) of all higher orders, for unit solar irradiance, per unit scattering
 * coefficient, with a Lambert ground bounce; zero when `multipleScattering` is off. A: the ozone column toward the
 * sun in peak density × planet radius. Sphere of radius 1 (the reference ellipsoid enters only through height).
 * Cached by parameters and radius; the first build of a parameter set takes about a hundred milliseconds on the main
 * thread. `atmosphereTableAsync` builds it in a worker instead.
 */
export function atmosphereTable(air: AtmosphereScattering, radiusM: number): {width: number; height: number; data: Float32Array} {
  const [width, height] = ATMOSPHERE_TABLE_SIZE
  const key = tableKey(air, radiusM)
  let data = tables.get(key)
  if (data) return {width, height, data}
  const start = performance.now()
  data = kernel().build(tableInput(air, radiusM))
  atmosphereTableSeconds = (performance.now() - start) / 1000
  remember(key, data)
  return {width, height, data}
}

/** Whether `atmosphereTable` would return at once (the table for these parameters and radius is cached). */
export function atmosphereTableReady(air: AtmosphereScattering, radiusM: number) {return tables.has(tableKey(air, radiusM))}

const building = new Map<string, Promise<{width: number; height: number; data: Float32Array}>>()
let workerUrl: string | undefined
/** Milliseconds the last `atmosphereTableAsync` build took in its worker, and on the calling thread around it. */
export const atmosphereTableTiming = {workerMs: 0, mainMs: 0}

/**
 * `atmosphereTable` built in a dedicated worker (0.30, docs/render-0300.md §5): the same kernel's source, so the same
 * numbers, and the calling thread only posts the parameters and caches the result. Resolves at once for a cached
 * table and shares a build already in flight. Where workers or blob URLs are unavailable (no `Worker`, a content
 * security policy, a worker error) it falls back to the synchronous build.
 */
export function atmosphereTableAsync(air: AtmosphereScattering, radiusM: number): Promise<{width: number; height: number; data: Float32Array}> {
  const key = tableKey(air, radiusM)
  if (tables.has(key)) return Promise.resolve(atmosphereTable(air, radiusM))
  const running = building.get(key)
  if (running) return running
  const input = tableInput(air, radiusM)
  const [width, height] = ATMOSPHERE_TABLE_SIZE
  const fallback = () => atmosphereTable(air, radiusM)
  const promise = new Promise<{width: number; height: number; data: Float32Array}>(resolve => {
    let worker: Worker | undefined
    try {
      if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL?.createObjectURL !== 'function') throw Error('no workers')
      workerUrl ??= URL.createObjectURL(new Blob([`const kernel = (${atmosphereKernel.toString()})();
onmessage = event => {const start = performance.now(), data = kernel.build(event.data); postMessage({data, ms: performance.now() - start}, [data.buffer])}`], {type: 'text/javascript'}))
      worker = new Worker(workerUrl)
    } catch {
      resolve(fallback())
      return
    }
    const done = (result: {width: number; height: number; data: Float32Array}) => {worker!.terminate(); resolve(result)}
    worker.onmessage = (event: MessageEvent<{data: Float32Array; ms: number}>) => {
      const {data, ms} = event.data ?? {}
      if (!(data instanceof Float32Array) || data.length !== width * height * 4) {done(fallback()); return}
      const start = performance.now()
      if (!tables.has(key)) remember(key, data)
      atmosphereTableTiming.workerMs = ms
      atmosphereTableTiming.mainMs = performance.now() - start
      done({width, height, data: tables.get(key)!})
    }
    worker.onerror = event => {event.preventDefault?.(); done(fallback())}
    worker.postMessage(input)
  }).finally(() => building.delete(key))
  building.set(key, promise)
  return promise
}

/**
 * GLSL (WebGL 2). Declares the uniforms `ocAir` (x: on, yzw as `shape`), `ocAirRayleigh`, `ocAirMie`, `ocAirSun`
 * (unit direction to the sun, body-fixed), `ocAirOzone` (xyz: ozone β·R), `ocAirLayer` (as `layer`) and the sampler
 * `ocAirTable` (`atmosphereTable`, read only while `ocAirLayer.x` is set), and these functions, all in planet radii and
 * body-fixed axes:
 *
 * - `ocAirSegment(o, d, tFar)`: the part of the ray o + t·d, t in [0, tFar], inside the shell (x > y when it misses).
 * - `ocAirScatter(o, d, t0, t1, steps, out transmittance)`: radiance scattered toward o along the segment.
 * - `ocAirSunTransmittance(p)`: transmittance from p toward the sun, red, green and blue.
 *
 * Define before inserting: `OC_AIR_GROUND(n)`, the reference radius under the unit direction n (default 1), and
 * `OC_AIR_SUN_VISIBLE(p)`, the unobscured fraction of the solar disc seen from p (default 1; a host with
 * `eclipseGLSL` passes `ocVisibility`, so the air inside a caster's umbra and penumbra loses its sunlight).
 */
export const atmosphereScatteringGLSL = /* @__PURE__ */ atmosphereScatteringSource()
// 0.46: a function called once, so that a bundler can drop the text when nothing uses it.
function atmosphereScatteringSource() {
  return `
uniform vec4 ocAir, ocAirOzone, ocAirLayer;
uniform vec3 ocAirRayleigh, ocAirMie, ocAirSun;
uniform sampler2D ocAirTable;
#ifndef OC_AIR_GROUND
#define OC_AIR_GROUND(n) 1.
#endif
#ifndef OC_AIR_SUN_VISIBLE
#define OC_AIR_SUN_VISIBLE(p) 1.
#endif
float ocChapmanUp(float x, float c) {
  float y = sqrt(.5 * x) * c;
  return 1.2533141 * sqrt(x) / (1.1627298 * y + .344 * sqrt(3.1415927 * y * y + 8.4505137));
}
float ocChapman(float X, float h, float c) {
  float x = X + h;
  if (c >= 0.) return ocChapmanUp(x, c) * exp(-h);
  float xt = sqrt(max(0., 1. - c * c)) * x;
  return 2.5066283 * sqrt(.5 * xt) * exp(min(X - xt, 80.)) - ocChapmanUp(x, -c) * exp(-h);
}
vec2 ocAirSegment(vec3 o, vec3 d, float tFar) {
  float b = dot(o, d), c = dot(o, o) - ocAir.y * ocAir.y;
  float disc = b * b - c;
  if (disc <= 0.) return vec2(1., 0.);
  float root = sqrt(disc);
  return vec2(max(0., -b - root), min(tFar, -b + root));
}
// atmosphereTable at a height above the reference and a sun zenith cosine.
vec4 ocAirTableAt(float height, float mu) {
  vec2 size = vec2(${ATMOSPHERE_TABLE_SIZE[0]}., ${ATMOSPHERE_TABLE_SIZE[1]}.);
  vec2 uv = vec2(.5 + .5 * sign(mu) * sqrt(abs(mu)), sqrt(clamp(height / (ocAir.y - 1.), 0., 1.)));
  return textureLod(ocAirTable, (uv * (size - 1.) + .5) / size, 0.);
}
// Ozone column from p along d (through the planet below the horizon), from the table's alpha.
float ocAirOzoneColumn(vec3 p, vec3 d) {
  float r = length(p);
  vec3 up = p / r;
  return ocAirTableAt(r - OC_AIR_GROUND(up), dot(up, d)).a;
}
// Optical depth toward the sun, (Rayleigh, Mie), in units of β·R; height and sun zenith cosine at p.
vec2 ocAirSunDepth(vec3 p, out float height, out float mu) {
  float r = length(p);
  vec3 up = p / r;
  float ground = OC_AIR_GROUND(up);
  height = r - ground;
  float c = dot(up, ocAirSun);
  mu = c;
  return vec2(ocChapman(ground * ocAir.z, height * ocAir.z, c) / ocAir.z,
              ocChapman(ground * ocAir.w, height * ocAir.w, c) / ocAir.w);
}
#ifdef OC_AIR_ECLIPSE_TRANSPORT
// Sunlit share of the air around p for the multiple-scattering term (0.30, eclipseTransport). The radiance of the higher
// orders at p was last scattered somewhere along each incoming ray, at a path length s with probability density
// exp(−s/ℓ)/ℓ, ℓ the local extinction mean free path (green). The shell is thin beside ℓ: only rays within about H/R of
// the horizontal (H the Rayleigh scale height) still run through air at a horizontal distance R, the steeper ones leave
// the air or meet the ground first. The share of that radiance last scattered beyond a horizontal distance R is then
// S(R) = min(1, H/R)·exp(−R/ℓ). Sampling OC_AIR_SUN_VISIBLE on the local horizontal plane at 0.42ℓ, 1.69ℓ and 4ℓ, four
// azimuths each, with the weights of the bins [0, ℓ], [ℓ, 3ℓ] and [3ℓ, ∞) under S gives the sunlit share of those
// last-scattering points; under the open sun it is 1. ℓ is capped at 0.1 radii, beyond which the plane no longer
// stands for the shell.
float ocAirSpreadVisible(vec3 p, vec2 density) {
  float ell = min(.1, 1. / max(1e-6, ocAirRayleigh.y * density.x + ocAirMie.y * density.y));
  float h = 1. / ocAir.z, s1 = min(1., h / ell) * .36787944, s3 = min(1., h / (3. * ell)) * .04978707;
  vec3 up = normalize(p);
  vec3 side = cross(up, abs(up.y) < .9 ? vec3(0., 1., 0.) : vec3(1., 0., 0.));
  vec3 a = normalize(side), b = cross(up, a);
  vec3 c = (a + b) * .70710678, e = (b - a) * .70710678;
  float near = OC_AIR_SUN_VISIBLE(p + a * (.42 * ell)) + OC_AIR_SUN_VISIBLE(p - a * (.42 * ell))
    + OC_AIR_SUN_VISIBLE(p + b * (.42 * ell)) + OC_AIR_SUN_VISIBLE(p - b * (.42 * ell));
  float mid = OC_AIR_SUN_VISIBLE(p + c * (1.69 * ell)) + OC_AIR_SUN_VISIBLE(p - c * (1.69 * ell))
    + OC_AIR_SUN_VISIBLE(p + e * (1.69 * ell)) + OC_AIR_SUN_VISIBLE(p - e * (1.69 * ell));
  float far = OC_AIR_SUN_VISIBLE(p + a * (4. * ell)) + OC_AIR_SUN_VISIBLE(p - a * (4. * ell))
    + OC_AIR_SUN_VISIBLE(p + b * (4. * ell)) + OC_AIR_SUN_VISIBLE(p - b * (4. * ell));
  return .25 * ((1. - s1) * near + (s1 - s3) * mid + s3 * far);
}
#endif
vec3 ocAirSunTransmittance(vec3 p) {
  float height, mu;
  vec2 depth = ocAirSunDepth(p, height, mu);
  vec3 tau = ocAirRayleigh * depth.x + ocAirMie.y * depth.y;
  if (ocAirLayer.x > 0.) tau += ocAirOzone.xyz * ocAirTableAt(height, mu).a;
  return exp(-tau);
}
#ifdef OC_AIR_POINT_LIGHTS
// Point sources scattered by the air (0.30, docs/render-0300.md §2), for a host with the point-light uniforms: each
// source's irradiance at p, attenuated by the air between (the Chapman column toward it, which also carries the
// planet's shadow), times the phase functions at its own scattering angle. Per unit length, in the sun's convention.
vec3 ocAirPointSource(vec3 p, vec3 d, vec2 density, float g, float g2) {
  vec3 sum = vec3(0.);
  float r = length(p);
  vec3 up = p / r;
  float ground = OC_AIR_GROUND(up), height = r - ground;
  for (int i = 0; i < 4; ++i) {
    if (i >= ocPointCount) break;
    vec3 delta = ocPointLights[i].xyz - p;
    float a = ocPointLights[i].w, d2 = max(dot(delta, delta), a * a);
    vec3 l = delta * inversesqrt(d2);
    float c = dot(up, l), mu = dot(d, l);
    vec3 tau = ocAirRayleigh * (ocChapman(ground * ocAir.z, height * ocAir.z, c) / ocAir.z)
      + ocAirMie.y * (ocChapman(ground * ocAir.w, height * ocAir.w, c) / ocAir.w);
    float phaseR = .0596831 * (1. + mu * mu);
    float phaseM = .1193662 * (1. - g2) * (1. + mu * mu) / ((2. + g2) * pow(max(1e-4, 1. + g2 - 2. * g * mu), 1.5));
    sum += ocPointColors[i] / d2 * exp(-tau) * (ocAirRayleigh * density.x * phaseR + ocAirMie.x * density.y * phaseM);
  }
  return sum;
}
#endif
vec3 ocAirScatter(vec3 o, vec3 d, float t0, float t1, int steps, out vec3 transmittance) {
  transmittance = vec3(1.);
  if (t1 <= t0) return vec3(0.);
  float ds = (t1 - t0) / float(steps);
  float mu = dot(d, ocAirSun), g = ocAirMie.z, g2 = g * g;
  // Rayleigh and Cornette–Shanks phase functions, per steradian.
  float phaseR = .0596831 * (1. + mu * mu);
  float phaseM = .1193662 * (1. - g2) * (1. + mu * mu) / ((2. + g2) * pow(max(1e-4, 1. + g2 - 2. * g * mu), 1.5));
  vec3 sum = vec3(0.);
  bool table = ocAirLayer.x > 0.;
  // Ozone between a sample and the observer: C(sample, −d) − C(entry, −d), columns of the whole line beyond each point.
  float entryOzone = table ? ocAirOzoneColumn(o + d * t0, -d) : 0.;
  for (int i = 0; i < 32; i++) {
    if (i >= steps) break;
    vec3 p = o + d * (t0 + (float(i) + .5) * ds);
    float height, muSun;
    vec2 sun = ocAirSunDepth(p, height, muSun);
    vec2 density = exp(-max(height, -.02) * ocAir.zw);
    vec3 step = (ocAirRayleigh * density.x + ocAirMie.y * density.y) * ds;
    vec3 tau = ocAirRayleigh * sun.x + ocAirMie.y * sun.y;
    vec3 multiple = vec3(0.), view = transmittance;
    if (table) {
      // 0.29: ozone toward the sun and the observer, and all higher orders as isotropic light (Hillaire 2020).
      vec4 entry = ocAirTableAt(height, muSun);
      tau += ocAirOzone.xyz * entry.a;
      view *= exp(-ocAirOzone.xyz * max(0., ocAirOzoneColumn(p, -d) - entryOzone));
      multiple = entry.rgb * ocAirLayer.y * (ocAirRayleigh * density.x + ocAirMie.x * density.y);
    }
    vec3 toSun = exp(-tau);
    // Mid-segment transmittance back to the observer. Air in a caster's shadow loses its sunlight, all orders alike.
#ifdef OC_AIR_ECLIPSE_TRANSPORT
    // 0.30: in a shadow the higher orders come from the lit air around the point, not from its own view of the sun.
    vec3 single = toSun * (ocAirRayleigh * density.x * phaseR + ocAirMie.x * density.y * phaseM);
    sum += view * exp(-.5 * step) * (OC_AIR_SUN_VISIBLE(p) * single + (table ? ocAirSpreadVisible(p, density) : OC_AIR_SUN_VISIBLE(p)) * multiple) * ds;
#else
    sum += view * exp(-.5 * step) * OC_AIR_SUN_VISIBLE(p) * (toSun * (ocAirRayleigh * density.x * phaseR + ocAirMie.x * density.y * phaseM) + multiple) * ds;
#endif
#ifdef OC_AIR_POINT_LIGHTS
    if (ocPointLayers > 0.) sum += view * exp(-.5 * step) * ocAirPointSource(p, d, density, g, g2) * ds;
#endif
    transmittance *= exp(-step);
  }
  if (table) transmittance *= exp(-ocAirOzone.xyz * max(0., ocAirOzoneColumn(o + d * t1, -d) - entryOzone));
  // Solar irradiance π in the display convention.
  return 3.14159265 * sum;
}
`
}
