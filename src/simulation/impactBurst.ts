// Impact overlay with host-side guards: salvaged timings and repeat suppression. No game dependency.
import {createImpactOverlay,type ImpactOverlay,type ImpactOverlayOptions,type ImpactTiming,type ImpactVisual} from './impactOverlay'

const finite = (n:unknown):n is number => typeof n === 'number' && Number.isFinite(n)

/** A timing that keeps what is usable. The overlay refuses the whole contact when any of the time, the duration or a
 * drift component is not finite (or the duration is not positive), so one bad number from the host erased a burst that
 * everything else about was fine. Here a bad duration takes the plan's own (one), a bad drift component is no drift
 * along that axis, and a bad time puts the contact at the overlay's clock now. `undefined` stays undefined. */
export function salvageTiming(timing:ImpactTiming|undefined):ImpactTiming|undefined {
  if (!timing || typeof timing !== 'object') return timing
  const {time,duration,drift} = timing
  const out:Record<string,unknown> = {}
  if (finite(time)) out.time = time
  if (finite(duration) && duration > 0) out.duration = duration
  if (drift && typeof drift === 'object') {
    const d = {x:finite(drift.x) ? drift.x : 0,y:finite(drift.y) ? drift.y : 0,z:finite(drift.z) ? drift.z : 0}
    if (d.x || d.y || d.z) out.drift = d.z ? d : {x:d.x,y:d.y}
  }
  // `time` is required by the type, absent here only when the host's was bad: the overlay then reads its own clock.
  return out as unknown as ImpactTiming
}

/** Contacts kept to recognise a repeat. The overlay holds at most 32. */
const KEY_LIMIT = 64
const keyOf = (e:ImpactVisual,time:number) => [time,e.seed,e.kind,e.x,e.y,e.z ?? 0,e.vx,e.vy,e.vz ?? 0,e.radius,e.speed].join('|')

/** The guarded overlay: bursts of collisions and breakups (`createImpactOverlay`) with two guards on the
 * host's side of the contract. A timing with one bad number keeps its burst (`salvageTiming`). A contact submitted again
 * (the same contact, seed and time, as a replay or a re-simulated step does) while the first still stands is one burst,
 * not two stacked flashes and two places taken; seeking back before its birth, which the overlay answers by dropping
 * it, lets it be submitted again. Only timed contacts can repeat: their time identifies them. */
export function createBursts(options:ImpactOverlayOptions = {}):ImpactOverlay {
  const overlay = createImpactOverlay(options)
  const born = new Map<string,number>()
  let seen = -Infinity
  function rewind(time:number) {for (const [key,at] of born) if (at > time) born.delete(key)}
  const settle = () => {if (!overlay.active) born.clear()}
  return {
    add(event,timing) {
      const t = salvageTiming(timing)
      if (t && finite(t.time) && event) {
        const key = keyOf(event,t.time)
        if (born.has(key)) return
        if (born.size >= KEY_LIMIT) born.delete(born.keys().next().value!)
        born.set(key,t.time)
      }
      overlay.add(event,t)
    },
    draw(ctx,dt,view,reduced) {overlay.draw(ctx,dt,view,reduced);settle()},
    drawAt(ctx,time,view,reduced) {
      if (finite(time)) {
        if (time < seen) rewind(time)
        seen = time
      }
      overlay.drawAt(ctx,time,view,reduced)
      settle()
    },
    clear() {overlay.clear();born.clear();seen = -Infinity},
    get active() {return overlay.active},
    get stats() {return overlay.stats},
  }
}
