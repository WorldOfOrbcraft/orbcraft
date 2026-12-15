// Continuous zoom and a drill-down by levels (0.26.0, warhammer's star map): a map zooms continuously while a page
// keeps a few levels it shows (system, sector, galaxy...), one in its URL. `zoomLevels` maps a zoom to a level with a
// hysteresis, so that a camera that rests near a threshold does not flicker between two levels, and a level to the zoom
// a camera takes when the page goes to it. No camera, no DOM: it reads and gives zoom numbers.

export interface ZoomLevelsOptions {
  /** The zoom at which each level after the first begins, ascending: n thresholds make n + 1 levels (level 0 is below the first). */
  thresholds: readonly number[]
  /**
   * Zoom levels past a threshold before the level changes, in both directions: going up takes `threshold + hysteresis`
   * and coming back takes `threshold − hysteresis`, so a zoom between the two keeps the level it has. Default 0.15
   * (a wheel notch is about a fifth). 0 changes the level at the threshold, as a plain comparison does.
   */
  hysteresis?: number
}

export interface LevelTracker {
  /** The level now. */
  readonly level: number
  /** Reads a zoom; returns the new level when it changed, else undefined. */
  update(zoom: number): number | undefined
  /** The level is this (a page went to it by the URL or a button), whatever the zoom was. */
  set(level: number): void
}

export interface ZoomLevels {
  /** The number of levels: thresholds + 1. */
  readonly count: number
  /** The level a zoom shows when `from` was shown before it (default 0): `from` is kept within the hysteresis band of its thresholds. */
  levelAt(zoom: number, from?: number): number
  /**
   * The zoom a camera takes to show a level, one that `levelAt` keeps there from any other: `'start'` (default) is
   * just past its threshold (`threshold + hysteresis`), `'middle'` is the middle of its range (a quarter of a level
   * past the start for the last, and for the first one level below the first threshold).
   */
  zoomOf(level: number, where?: 'start' | 'middle'): number
  /** A tracker that holds the level between zooms (one per map). */
  tracker(level?: number): LevelTracker
}

export function zoomLevels(options: ZoomLevelsOptions): ZoomLevels {
  const marks = [...options.thresholds], h = Math.max(0, options.hysteresis ?? 0.15), count = marks.length + 1
  for (let i = 1; i < marks.length; i++) if (!(marks[i] > marks[i - 1] + 2 * h)) throw RangeError('zoomLevels: thresholds must rise by more than twice the hysteresis')
  const clamp = (level: number) => Math.max(0, Math.min(count - 1, Math.round(level)))
  function levelAt(zoom: number, from = 0): number {
    let level = clamp(from)
    while (level < marks.length && zoom >= marks[level] + h) level++
    while (level > 0 && zoom < marks[level - 1] - h) level--
    return level
  }
  return {
    count, levelAt,
    zoomOf(level, where = 'start') {
      const at = clamp(level), low = at === 0 ? marks[0] - 1 : marks[at - 1] + h
      if (where === 'start') return at === 0 ? marks[0] - 1 : low
      const high = at < marks.length ? marks[at] - h : low + 0.5
      return (low + high) / 2
    },
    tracker(level = 0) {
      let current = clamp(level)
      return {
        get level() {return current},
        update(zoom) {
          const next = levelAt(zoom, current)
          if (next === current) return undefined
          return current = next
        },
        set(next) {current = clamp(next)},
      }
    },
  }
}
