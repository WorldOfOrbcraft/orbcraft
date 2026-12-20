// The positions of a `TimeAxis` (0.50): the built-in mappings of `./content` (linear, log with a knee), or a page's
// own monotone transform of the axis value (`transform`), for example a log scale that runs symmetrically through
// 0 BP. Without a transform every function is the `./content` one, so the axis draws what it drew before.
import {panWindow, timeToUnit, unitToTime, zoomWindow, type TimeAxisMapping, type TimeWindow} from '../../content/time'
import type {ChronoIndex} from '../../content/scale'
import type {ChronoUnit} from '../../content/types'

/**
 * A page's mapping of axis values (BP, or the axis's own years; larger is older) to a scale position that grows with
 * the value. The axis is linear in `forward(value)`. `inverse` undoes it. Both are called often; keep them pure.
 */
export interface TimeAxisTransform {
  forward(value: number): number
  inverse(position: number): number
}

export interface TimeAxisScale {
  /** 0 at the window's older edge, 1 at its younger edge. */
  toUnit(value: number, window: TimeWindow): number
  toValue(unit: number, window: TimeWindow): number
  zoom(window: TimeWindow, anchor: number, factor: number, limits?: TimeWindow): TimeWindow
  pan(window: TimeWindow, fraction: number, limits?: TimeWindow): TimeWindow
}

/** The scale of an axis: `./content` with `mapping`, or linear in `transform.forward`. */
export function timeAxisScale(mapping: TimeAxisMapping = {}, transform?: TimeAxisTransform): TimeAxisScale {
  if (!transform) return {
    toUnit: (value, window) => timeToUnit(value, window, mapping),
    toValue: (unit, window) => unitToTime(unit, window, mapping),
    zoom: (window, anchor, factor, limits) => zoomWindow(window, anchor, factor, mapping, limits),
    pan: (window, fraction, limits) => panWindow(window, fraction, mapping, limits),
  }
  const f = transform.forward, g = transform.inverse
  const toUnit = (value: number, window: TimeWindow) => {
    const hi = f(window.older), lo = f(window.younger)
    return (hi - f(value)) / (hi - lo)
  }
  const toValue = (unit: number, window: TimeWindow) => {
    const hi = f(window.older), lo = f(window.younger)
    return g(hi - unit * (hi - lo))
  }
  return {
    toUnit, toValue,
    // As `zoomWindow` and `panWindow`, in the transformed position.
    zoom(window, anchor, factor, limits) {
      const hi = f(window.older), lo = f(window.younger), a = f(anchor)
      let older = g(a + (hi - a) / factor), younger = g(a - (a - lo) / factor)
      if (limits) {older = Math.min(limits.older, older); younger = Math.max(limits.younger, younger)}
      return {older, younger}
    },
    pan(window, fraction, limits) {
      let older = toValue(fraction, window), younger = toValue(1 + fraction, window)
      if (limits) {
        // Shift by the overshoot in the transformed position, so the window keeps its scale length at a limit.
        if (older > limits.older) {const d = f(older) - f(limits.older); younger = g(f(younger) - d); older = limits.older}
        if (younger < limits.younger) {const d = f(limits.younger) - f(younger); older = g(f(older) + d); younger = limits.younger}
        older = Math.min(older, limits.older)
      }
      return {older, younger}
    },
  }
}

/**
 * A chrono index with every unit's ages put through `forward`, so `visibleChronoBands` on the transformed window with
 * the linear mapping lays the bands out on the transformed axis (rank legibility included).
 */
export function transformChronoIndex(index: ChronoIndex, forward: (value: number) => number): ChronoIndex {
  const units = new Map<string, ChronoUnit>()
  const move = (unit: ChronoUnit) => {
    let moved = units.get(unit.id)
    if (!moved) units.set(unit.id, moved = {...unit, older: forward(unit.older), younger: forward(unit.younger)})
    return moved
  }
  const remap = <K>(map: ReadonlyMap<K, readonly ChronoUnit[]>) => new Map([...map].map(([key, list]) => [key, list.map(move)] as const))
  return {scale: index.scale, byId: new Map([...index.byId].map(([id, unit]) => [id, move(unit)])), children: remap(index.children), byRank: remap(index.byRank)}
}
