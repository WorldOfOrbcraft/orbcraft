// Near-surface air of the planet-force simulation: storms, thermal lows and blast pulses (docs/planet-forces.md).
//
// Storms are Holland (1980) vortices: v(r) = v_m sqrt((R_m / r)^B exp(1 - (R_m / r)^B)), B = 1.5, with a 20 degree
// inflow and the matching pressure deficit dp = rho e v_m^2 / B. Their intensity relaxes toward a potential
// intensity set by the water temperature (about 3 m/s per kelvin of sea-surface warming, capped at 95 m/s), they
// decay over land and cold water, and they drift with a climatological steering flow plus a poleward beta drift.
// Surface stress on water follows tau = rho_air C_d |U| U, C_d = 1e-3 (0.75 + 0.067 |U|) capped at 2.5e-3.
// A hot surface warms the boundary layer; the warm column is lighter, so a thermal low forms with acceleration
// grad(g H dT_air / T). Its wind is the steady balance of that force, Coriolis and quadratic drag. Impact blasts
// solve the spherical acoustic wave equation for an initially local pressure anomaly (pulse.ts).
import {RAD, wrapLongitude} from '../../core/angles'
import {arc, cellIndex, clamp, forCap, smoothstep, tangentEN, unitAt, type ForceGrid} from './grid'
import {createPressurePulses} from './pulse'
import type {PlanetAir, PlanetMaterialModel} from './materials'

export interface Storm {lat: number; lon: number; r: number; v: number; spin: number; ve: number; vn: number; age: number}

export interface AirSettings {
  gravity: number
  rotation: number
  /** Storm decay e-fold over land and toward the potential intensity over water, animation seconds. */
  stormLandS: number
  stormOceanS: number
  maxStorms: number
  /** Cap on thermal-low wind, m/s. */
  thermalCapMs: number
}

const HOLLAND_B = 1.5, INFLOW = 20 * RAD, LINEAR_DRAG = 1e-5, BL_DRAG = 1.5e-3

export function createAir(g: ForceGrid, model: PlanetMaterialModel, settings: AirSettings) {
  const {W, H, N, R} = g
  const air: PlanetAir | null = model.air
  const windEast = new Float32Array(N), windNorth = new Float32Array(N)
  const pressure = new Float32Array(N), tauE = new Float32Array(N), tauN = new Float32Array(N)
  const pulses = createPressurePulses(g, air?.pulseSpeedMs ?? 0)
  let storms: Storm[] = [], forcing = false

  function addStorm(lat: number, lon: number, r: number, s: number, bearing: number | undefined, spin: number | undefined) {
    if (!air || model.storms === 'none') return false
    const sign = spin !== undefined && spin !== 0 ? Math.sign(spin) : lat >= 0 ? 1 : -1
    const v = clamp(45 * s, 0, 95)
    const push = bearing === undefined ? [0, 0] : [Math.sin(bearing * RAD) * 8 * Math.min(2, s), Math.cos(bearing * RAD) * 8 * Math.min(2, s)]
    const c = unitAt(lat, lon)
    for (const st of storms) {
      const q = unitAt(st.lat, st.lon)
      if (arc(q[0], q[1], q[2], c[0], c[1], c[2]) < .6 * st.r) {
        // stirring an existing storm feeds and drags it instead of stacking a second vortex
        st.v = clamp(st.v + .35 * v, 0, 95); st.lat = clamp(st.lat + (lat - st.lat) * .5, -85, 85)
        st.lon = wrapLongitude(st.lon + wrapLongitude(lon - st.lon) * .5); st.r = st.r * .8 + r * .2
        if (spin !== undefined && spin !== 0) st.spin = sign
        st.ve += push[0]; st.vn += push[1]
        return true
      }
    }
    storms.push({lat: clamp(lat, -85, 85), lon, r, v, spin: sign, ve: push[0], vn: push[1], age: 0})
    if (storms.length > settings.maxStorms) storms.shift()
    return true
  }

  /**
   * Potential intensity over water, m/s: 70 m/s over warm tropical water fading to 0 by 45 degrees, plus about
   * 3 m/s per kelvin of warming (capped at 95); cooling the sea by 3 K brings it under the ~26 C genesis threshold.
   */
  const potential = (lat: number, sstK: number) => {
    const base = 70 * clamp((45 - Math.abs(lat)) / 25, 0, 1)
    return sstK >= 0 ? Math.min(95, base + 3 * sstK) : base * Math.max(0, 1 + sstK / 3)
  }

  function moveStorms(dtAnim: number, airScale: number, heat: Float32Array, wet: Uint8Array) {
    const air = dtAnim * airScale
    const landK = Math.exp(-dtAnim / Math.max(settings.stormLandS, 1e-3)), oceanTau = Math.max(settings.stormOceanS, 1e-3)
    for (const st of storms) {
      st.age += dtAnim
      const a = Math.abs(st.lat)
      let steerE: number, steerN: number
      if (model.storms === 'persistent') {steerE = 20 * Math.cos(6 * st.lat * RAD); steerN = 0}
      else {steerE = a < 28 ? -5 : a < 60 ? 7 : 2; steerN = 2.2 * st.spin}
      const ve = steerE + st.ve, vn = steerN + st.vn
      st.ve *= Math.exp(-dtAnim / 2); st.vn *= Math.exp(-dtAnim / 2)
      st.lat = clamp(st.lat + vn * air / R / RAD, -86, 86)
      st.lon = wrapLongitude(st.lon + ve * air / (R * Math.max(.05, Math.cos(st.lat * RAD))) / RAD)
      const j = cellIndex(g, st.lon, st.lat)
      if (model.storms === 'persistent') st.v *= Math.exp(-dtAnim / (100 * oceanTau))
      else if (model.storms === 'dry' || !wet[j] || Math.abs(st.lat) > 65) st.v *= model.storms === 'dry' ? Math.exp(-dtAnim / oceanTau) : landK
      else {
        // the heat engine needs a cyclone (low-pressure core, inflow) and enough Coriolis force: an anticyclone or
        // a vortex within a few degrees of the equator only spins down
        const cyclonic = st.spin * st.lat > 0
        const vp = cyclonic ? potential(st.lat, heat[j] * model.heatScaleK) * smoothstep(Math.abs(st.lat) / 5) : 0
        st.v += (vp - st.v) * (1 - Math.exp(-dtAnim / oceanTau))
      }
    }
    storms = storms.filter(st => st.v > 1)
  }

  /** Adds one storm's wind, pressure deficit and water stress. */
  function vortex(st: Storm, wet: Uint8Array | null) {
    if (!air) return
    const c = unitAt(st.lat, st.lon), rm = .35 * st.r, ca = Math.cos(INFLOW) * st.spin, sa = Math.sin(INFLOW)
    const dp = air.densityKgM3 * Math.E * st.v * st.v / HOLLAND_B
    forCap(g, st.lat, st.lon, 2 * st.r, (i, d, qx, qy, qz) => {
      if (d < 1e-7) return
      const fade = 1 - smoothstep((d - 1.2 * st.r) / (.8 * st.r))
      const xB = (rm / d) ** HOLLAND_B
      const speed = st.v * Math.sqrt(xB * Math.exp(1 - xB)) * fade
      const sd = Math.sin(d), cd = Math.cos(d)
      // tangential c x q / sin d (counter-clockwise from space) and inflow (c - q cos d) / sin d
      const tx = (c[1] * qz - c[2] * qy) / sd, ty = (c[2] * qx - c[0] * qz) / sd, tz = (c[0] * qy - c[1] * qx) / sd
      const ix = (c[0] - qx * cd) / sd, iy = (c[1] - qy * cd) / sd, iz = (c[2] - qz * cd) / sd
      const y = (i / W) | 0, x = i - y * W
      const [ue, un] = tangentEN(g, x, y, speed * (ca * tx + sa * ix), speed * (ca * ty + sa * iy), speed * (ca * tz + sa * iz))
      windEast[i] += ue; windNorth[i] += un
      if (wet) {
        pressure[i] -= dp * (1 - Math.exp(-xB)) * fade
        forcing = true
      }
    })
  }

  function thermalWind(heat: Float32Array) {
    if (!air) return
    const scale = settings.gravity * air.boundaryLayerM * model.heatScaleK * air.heatCoupling / air.temperatureK
    const a = BL_DRAG / air.boundaryLayerM
    for (let y = 0; y < H; y++) {
      const row = y * W, kx = g.stride[y], dx = 2 * g.dxE[y], f = 2 * settings.rotation * g.sinLat[y]
      for (let x = 0; x < W; x++) {
        const i = row + x
        const he = heat[row + (x + kx) % W], hw = heat[row + (x - kx + W) % W]
        const hn = y > 0 ? heat[i - W] : heat[i], hs = y < H - 1 ? heat[i + W] : heat[i]
        const dxh = he - hw, dyh = hn - hs
        if (dxh < 1e-5 && dxh > -1e-5 && dyh < 1e-5 && dyh > -1e-5) continue
        // acceleration toward warm air is +grad(phi); G = -grad(phi)
        const Gx = -scale * dxh / dx, Gy = -scale * dyh / (2 * g.northM)
        const G = Math.hypot(Gx, Gy)
        // below 1e-7 m/s^2 the balanced wind is under 0.3 m/s even at the equator
        if (!(G > 1e-7)) continue
        // speed m solves m^2 ((r0 + a m)^2 + f^2) = G^2 (Newton from the drag-limited guess)
        let m = Math.min(G / Math.max(LINEAR_DRAG, Math.abs(f)), Math.sqrt(G / a))
        for (let it = 0; it < 6; it++) {
          const r = LINEAR_DRAG + a * m, F = m * m * (r * r + f * f) - G * G
          const dF = 2 * m * (r * r + f * f) + m * m * 2 * r * a
          if (!(dF > 0)) break
          m = Math.max(0, m - F / dF)
        }
        const r = LINEAR_DRAG + a * m, den = r * r + f * f
        let ue = -(r * Gx + f * Gy) / den, un = -(r * Gy - f * Gx) / den
        const sp = Math.hypot(ue, un)
        if (sp > settings.thermalCapMs) {ue *= settings.thermalCapMs / sp; un *= settings.thermalCapMs / sp}
        windEast[i] += ue; windNorth[i] += un
      }
    }
  }

  /** Recomputes wind (and water forcing) for the current storms, blasts and heat. Returns true if any air moves. */
  function update(dtAnim: number, airScale: number, heat: Float32Array, heatLive: boolean, wet: Uint8Array, waterForcing: boolean) {
    windEast.fill(0); windNorth.fill(0)
    if (forcing) {pressure.fill(0); tauE.fill(0); tauN.fill(0); forcing = false}
    if (!air) return false
    moveStorms(dtAnim, airScale, heat, wet)
    for (const st of storms) vortex(st, waterForcing ? wet : null)
    if (forcing && waterForcing) {
      for (let i = 0; i < N; i++) {
        if (!wet[i]) continue
        const ue = windEast[i], un = windNorth[i], s = Math.hypot(ue, un)
        if (s < .5) continue
        const cd = Math.min(2.5e-3, 1e-3 * (.75 + .067 * s))
        tauE[i] = air.densityKgM3 * cd * s * ue; tauN[i] = air.densityKgM3 * cd * s * un
      }
    }
    // Water stress requires a resolved storm. An isolated thermal low or an acoustic
    // transient must not start driving the sea merely because a storm appeared far away.
    if (heatLive) thermalWind(heat)
    const pulseLive = pulses.step(dtAnim*airScale,windEast,windNorth)
    return storms.length > 0 || pulseLive || heatLive
  }

  function reset() {storms = []; pulses.reset(); windEast.fill(0); windNorth.fill(0); pressure.fill(0); tauE.fill(0); tauN.fill(0); forcing = false}

  /** Captures the complete state; the returned function puts it back (any number of times). */
  function snapshot() {
    const keep = [windEast, windNorth, pressure, tauE, tauN].map(a => a.slice())
    const st = storms.map(s => ({...s})), restorePulses = pulses.snapshot(), was = forcing
    return () => {
      [windEast, windNorth, pressure, tauE, tauN].forEach((a, k) => a.set(keep[k]))
      storms = st.map(s => ({...s})); restorePulses(); forcing = was
    }
  }

  return {
    windEast, windNorth, pressure, tauE, tauN, snapshot,
    get forcing() {return forcing},
    get storms() {return storms},
    get busy() {return storms.length > 0 || pulses.active},
    get blasts() {return pulses.count},
    addStorm, addBlast: pulses.add, update, reset,
  }
}

export type PlanetAirState = ReturnType<typeof createAir>
