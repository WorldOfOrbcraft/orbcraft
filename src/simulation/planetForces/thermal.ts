import {STEFAN_BOLTZMANN} from '../../physics/contract'
import type {ForceGrid} from './grid'
import {MIXED_DEPTH_M, type PlanetMaterialModel} from './materials'

const EMISSIVITY = .95, CONVECTION_W_M2K = 15, AIR_SEA_W_M2K = 40
const MAX_HEAT_STEPS = 16
/** Above this share of touched rows the remaining substeps sweep the whole plane (docs/thermal-perf.md). */
const DENSE_ROWS = .5

/** Transport a signed temperature anomaly over a sphere, then exchange energy with
 * air, space and freshly deposited material. The host provides its existing scratch
 * plane. All mutable temperatures and depths remain in the host's checkpoint.
 * Scratch is workspace only: after `advect` its rows outside the moving anomaly
 * may hold earlier values. */
export function createThermalLayer(g:ForceGrid, model:PlanetMaterialModel) {
  const {W,H,N,northM,stride,dxE,faceCos,meanCos} = g
  const gas = model.globalFluid
  const sea = model.fluid === 'water'
  const mixed = sea ? MIXED_DEPTH_M.water : model.fluid === 'lava' ? MIXED_DEPTH_M.lava : 0
  const T = model.surfaceTempK, T4 = T ** 4, scale = model.heatScaleK
  const emissivity = EMISSIVITY * STEFAN_BOLTZMANN
  const backgroundRate = 4 * emissivity * T ** 3
  const convection = model.air ? CONVECTION_W_M2K : 0
  const boilCap = sea ? (373.15 - T) / scale : Infinity
  const south = new Float64Array(H), north = new Float64Array(H)
  for (let y=1;y<H;y++) {
    south[y] = faceCos[y]/(northM*meanCos[y])
    north[y] = faceCos[y]/(northM*meanCos[y-1])
  }
  // Rows that may hold a movable anomaly (a superset), and rows a substep can change.
  const live = new Uint8Array(H), touched = new Uint8Array(H)
  // Integer views copy rows bit for bit, NaN payloads included, without allocating per step.
  let heatPlane:Float32Array|null = null, scratchPlane:Float32Array|null = null
  let heatBits:Uint32Array = new Uint32Array(0), scratchBits = heatBits

  /** One donor-cell transfer per edge, over the depth common to both columns.
   * Moving the same energy into a shallower column changes its temperature more.
   * Polar rows use different receiving and sending areas on a north-south face.
   * With finite velocities an edge whose two cells are both zero moves nothing.
   * A local anomaly therefore updates only its rows and their neighbours, with the
   * same arithmetic in the same order as the sweep over every edge. */
  function advect(seconds:number, heat:Float32Array, scratch:Float32Array, wet:Uint8Array,
    depth:Float32Array, u:ArrayLike<number>, v:ArrayLike<number>) {
    if ((!mixed && !gas) || !(seconds>0)) return
    // The fastest wet velocity, and the rows holding a wet anomaly: only those can
    // move, because a dry cell neither sends nor receives. Once a row is known to be
    // live the rest of it is read for the velocity alone.
    let vmax = 0, nan = false, rows = 0
    for (let y=0;y<H;y++) {
      let hot = 0, i=y*W
      const end=i+W
      if (gas) {
        for (;i<end;i++) {
          const a = Math.max(Math.abs(u[i]),Math.abs(v[i]))
          if (!(a<=vmax)) {if (a>vmax) vmax=a; else nan=true}
          if (heat[i]!==0) {hot=1; break}
        }
        for (;i<end;i++) {
          const a = Math.max(Math.abs(u[i]),Math.abs(v[i]))
          if (!(a<=vmax)) {if (a>vmax) vmax=a; else nan=true}
        }
      } else {
        for (;i<end;i++) {
          if (!wet[i]) continue
          const a = Math.max(Math.abs(u[i]),Math.abs(v[i]))
          if (!(a<=vmax)) {if (a>vmax) vmax=a; else nan=true}
          if (heat[i]!==0) {hot=1; break}
        }
        for (;i<end;i++) {
          if (!wet[i]) continue
          const a = Math.max(Math.abs(u[i]),Math.abs(v[i]))
          if (!(a<=vmax)) {if (a>vmax) vmax=a; else nan=true}
        }
      }
      live[y]=hot
      rows+=hot
    }
    if (!(vmax>1e-6)) return
    // Each cell can lose heat through four faces. Near a pole, one north-south face
    // can span almost twice the average width of that cell. The two together span
    // at most twice its width. Limit extreme face fluxes when the work cap binds.
    const steps = Math.ceil(2 * seconds * vmax * (1/g.minDx + 1/northM))
    const n = Math.min(MAX_HEAT_STEPS, Math.max(1, steps)), dt = seconds/n
    const limited = steps > MAX_HEAT_STEPS
    let s = 0
    // A non-finite velocity or step carries NaN even from a zero donor: sweep every edge.
    if (!nan && vmax<Infinity && dt<Infinity) {
      if (!rows) return
      if (heatPlane!==heat) {heatPlane=heat; heatBits=new Uint32Array(heat.buffer,heat.byteOffset,heat.length)}
      if (scratchPlane!==scratch) {scratchPlane=scratch; scratchBits=new Uint32Array(scratch.buffer,scratch.byteOffset,scratch.length)}
      const hb = heatBits, sb = scratchBits
      for (;s<n;s++) {
        let spread = 0
        for (let y=0;y<H;y++) {
          const t = live[y] | (y ? live[y-1] : 0) | (y+1<H ? live[y+1] : 0)
          touched[y] = t
          spread += t
        }
        if (!spread) return
        // a widespread anomaly continues with the sweep below
        if (spread > DENSE_ROWS*H) break
        for (let y=0;y<H;y++) {
          if (!touched[y]) continue
          const end=(y+1)*W
          for (let i=y*W;i<end;i++) sb[i]=hb[i]
        }
        for (let y=0;y<H;y++) {
          const row=y*W, k=stride[y], c=dt/dxE[y]
          if (live[y]) {
            if (gas) for (let x=0;x<W;x++) {
              const i=row+x, e=x+k<W ? i+k : i+k-W
              const hi=heat[i], he=heat[e]
              if (hi===0 && he===0) continue
              const U = .5*(u[i]+u[e])
              if (U===0) continue
              let fraction=U*c
              if (limited) fraction=Math.max(-.25,Math.min(.25,fraction))
              const flux = fraction * (U>0 ? hi : he)
              if (flux===0) continue
              scratch[i] -= flux
              scratch[e] += flux
            }
            else for (let x=0;x<W;x++) {
              const i=row+x, e=x+k<W ? i+k : i+k-W
              const hi=heat[i], he=heat[e]
              if (hi===0 && he===0 || !(wet[i] && wet[e])) continue
              const U = u[i]
              if (U===0) continue
              let fraction=U*c
              if (limited) fraction=Math.max(-.25,Math.min(.25,fraction))
              const flux = fraction * (U>0 ? hi : he)
              if (flux===0) continue
              const a = Math.min(mixed,depth[i]), b = Math.min(mixed,depth[e])
              scratch[i] -= a>b ? flux*(b/a) : flux
              scratch[e] += b>a ? flux*(a/b) : flux
            }
          }
          if (!y || !(live[y] || live[y-1])) continue
          const sa=south[y], na=north[y]
          if (gas) for (let x=0;x<W;x++) {
            const i=row+x, j=i-W
            const hi=heat[i], hj=heat[j]
            if (hi===0 && hj===0) continue
            const V = .5*(v[i]+v[j])
            if (V===0) continue
            let distance=V*dt
            if (limited) distance=Math.max(-.25/na,Math.min(.25/sa,distance))
            const flux = distance * (V>0 ? hi : hj)
            if (flux===0) continue
            scratch[i] -= flux*sa
            scratch[j] += flux*na
          }
          else for (let x=0;x<W;x++) {
            const i=row+x, j=i-W
            const hi=heat[i], hj=heat[j]
            if (hi===0 && hj===0 || !(wet[i] && wet[j])) continue
            const V = v[i]
            if (V===0) continue
            let distance=V*dt
            if (limited) distance=Math.max(-.25/na,Math.min(.25/sa,distance))
            const flux = distance * (V>0 ? hi : hj)
            if (flux===0) continue
            const a = Math.min(mixed,depth[i]), b = Math.min(mixed,depth[j])
            scratch[i] -= (a>b ? flux*(b/a) : flux)*sa
            scratch[j] += (b>a ? flux*(a/b) : flux)*na
          }
        }
        for (let y=0;y<H;y++) {
          if (!touched[y]) continue
          let hot = 0
          const end=(y+1)*W
          for (let i=y*W;i<end;i++) {
            const b = sb[i]
            hb[i] = b
            // any bit but the sign: a non-zero value or NaN
            if (b<<1 && (gas || wet[i])) hot = 1
          }
          live[y] = hot
        }
      }
    }
    // The sweep over every edge, unchanged.
    for (;s<n;s++) {
      scratch.set(heat)
      for (let y=0;y<H;y++) {
        const row=y*W, k=stride[y], c=dt/dxE[y]
        for (let x=0;x<W;x++) {
          const i=row+x, e=x+k<W ? i+k : i+k-W
          const U = gas ? .5*(u[i]+u[e]) : wet[i] && wet[e] ? u[i] : 0
          if (U===0) continue
          let fraction=U*c
          if (limited) fraction=Math.max(-.25,Math.min(.25,fraction))
          const flux = fraction * (U>0 ? heat[i] : heat[e])
          if (flux===0) continue
          const a = gas ? 1 : Math.min(mixed,depth[i]), b = gas ? 1 : Math.min(mixed,depth[e])
          scratch[i] -= a>b ? flux*(b/a) : flux
          scratch[e] += b>a ? flux*(a/b) : flux
        }
        if (!y) continue
        const sa=south[y], na=north[y]
        for (let x=0;x<W;x++) {
          const i=row+x, j=i-W
          const V = gas ? .5*(v[i]+v[j]) : wet[i] && wet[j] ? v[i] : 0
          if (V===0) continue
          let distance=V*dt
          if (limited) distance=Math.max(-.25/na,Math.min(.25/sa,distance))
          const flux = distance * (V>0 ? heat[i] : heat[j])
          if (flux===0) continue
          const a = gas ? 1 : Math.min(mixed,depth[i]), b = gas ? 1 : Math.min(mixed,depth[j])
          scratch[i] -= (a>b ? flux*(b/a) : flux)*sa
          scratch[j] += (b>a ? flux*(a/b) : flux)*na
        }
      }
      heat.set(scratch)
    }
  }

  /** Implicit cooling of the local surface or liquid column. The deposit thickness
   * is integrated over this step. Adding one hot metre mixes the enthalpy of one
   * active crust layer into the column, regardless of the animation frame rate. */
  function exchange(seconds:number, heat:Float32Array, wet:Uint8Array, depth:Float32Array, fresh?:Float32Array) {
    let peak = 0
    for (let i=0;i<N;i++) {
      let t=heat[i]
      const thickness=fresh?.[i] ?? 0
      if (!t && !thickness) {
        if (t!==t) heat[i]=0
        continue
      }
      if (!Number.isFinite(t)) t=0
      const liquid = mixed>0 && wet[i] && depth[i]>0
      const capacity = liquid ? model.fluidHeatCapacity*Math.min(1,depth[i]/mixed) : model.layerHeatCapacity
      if (liquid && t>boilCap) t=boilCap
      const dK=t*scale
      const loss = liquid && sea
        ? AIR_SEA_W_M2K*Math.exp(Math.min(.06*Math.max(dK,0),8))
        : (dK>0 ? emissivity*((T+dK)**4-T4)/dK : backgroundRate) + (liquid ? 0 : convection)
      const mix = thickness>0 ? thickness*model.layerHeatCapacity/capacity : 0
      t=(t+mix)/(1+mix+seconds*(loss/capacity))
      if (liquid && t>boilCap) t=boilCap
      if (t>1) t=1
      if (Math.abs(t)<1e-4) t=0
      heat[i]=t
      peak=Math.max(peak,Math.abs(t))
    }
    return peak
  }
  return {boilCap,advect,exchange}
}
