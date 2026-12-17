// Continuous zoom and a drill-down by levels (0.26.0, warhammer's star map): a map zooms continuously while a page
// keeps a few levels it shows (system, sector, galaxy...), one in its URL. `zoomLevels` maps a zoom to a level with a
// hysteresis, so that a camera that rests near a threshold does not flicker between two levels, and a level to the zoom
// a camera takes when the page goes to it. No camera, no DOM: it reads and gives zoom numbers. 0.28.0: a tracker can hold
// a level as a floor (`hold`) while a fit onto a sub-area is below its threshold, and lets it go by the zoom or by hand.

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

/** How a floor is held and let go (0.28.0): see `LevelTracker.hold`. */
export interface LevelHoldOptions {
  /**
   * The zoom the hold is anchored at, usually the one a fit ended on. Left out, the hold waits for `settle(zoom)` and
   * is not released by the zoom until then (a camera still on its way to the fit is not a camera that zoomed out).
   */
  zoom?: number
  /**
   * Zoom levels below the anchor at which the floor is let go (strictly below: `zoom < anchor − releaseBelow`).
   * Default 0.5; 0 lets go at once when the zoom is below the anchor; `Infinity` never lets go by the zoom. A negative
   * number counts as 0 and NaN as the default.
   */
  releaseBelow?: number
}

export interface LevelTracker {
  /** The level now: the level the zoom gives, or the floor held, whichever is higher. */
  readonly level: number
  /** The floor of a hold in force, else undefined (a page reads it to see that a hold was let go). */
  readonly held: number | undefined
  /** Reads a zoom; returns the new level (as `level`) when it changed, else undefined. Lets a hold go when it ends (below). */
  update(zoom: number): number | undefined
  /** The level is this (a page went to it by the URL or a button), whatever the zoom was; any hold is let go. */
  set(level: number): void
  /**
   * Holds `level` as a floor while the zoom gives a lower one, so that a fit onto a sub-area whose zoom lies below the
   * threshold of its level (a drill-down) still shows that level. The level the zoom gives goes on being tracked, with
   * its hysteresis, and `level` is the higher of the two. A hold with an anchor is let go by `update`: when the zoom gives
   * a level above the floor (the floor is no longer needed), or when it falls `releaseBelow` under the anchor; one still
   * waiting for `settle` is let go by neither (the camera is on its way, whatever zoom it passes). By hand: `unhold()`,
   * `set()`, or another `hold()` (replaces the one in force). A level past the last is the last. Nothing is held (and
   * `held` is undefined) for a floor at level 0, which no zoom gives less than; a NaN level is ignored and leaves a hold
   * in force as it was.
   */
  hold(level: number, options?: LevelHoldOptions): void
  /** Anchors a hold that has no anchor yet at this zoom (the fit's end); nothing for no hold, an anchored one, or a zoom that is not finite. */
  settle(zoom: number): void
  /** Lets go of the hold: `level` is at once the one the zoom gives. */
  unhold(): void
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
  const clamp = (level: number) => level !== level ? 0 : Math.max(0, Math.min(count - 1, Math.round(level)))
  function levelAt(zoom: number, from = 0): number {
    let level = clamp(from)
    while (level < marks.length && zoom >= marks[level] + h) level++
    while (level > 0 && zoom < marks[level - 1] - h) level--
    return level
  }
  return {
    count, levelAt,
    zoomOf(level, where = 'start') {
      if (!marks.length) return 0
      const at = clamp(level), low = at === 0 ? marks[0] - 1 : marks[at - 1] + h
      if (where === 'start') return at === 0 ? marks[0] - 1 : low
      const high = at < marks.length ? marks[at] - h : low + 0.5
      return (low + high) / 2
    },
    tracker(level = 0) {
      // `natural` is what the zoom gives, with its hysteresis, hold or none; a hold only lifts what `level` shows.
      let natural = clamp(level), floor: {level: number; anchor: number; below: number} | undefined
      const shown = () => floor ? Math.max(natural, floor.level) : natural
      return {
        get level() {return shown()},
        get held() {return floor?.level},
        update(zoom) {
          const before = shown()
          natural = levelAt(zoom, natural)
          // A hold without its anchor is a camera still on its way: it is let go by neither the zoom nor its level.
          if (floor && floor.anchor === floor.anchor && (natural > floor.level || zoom < floor.anchor - floor.below)) floor = undefined
          const after = shown()
          return after === before ? undefined : after
        },
        set(next) {
          if (next !== next) return
          natural = clamp(next); floor = undefined
        },
        hold(next, {zoom, releaseBelow} = {}) {
          if (next !== next) return
          const at = clamp(next)
          floor = at > 0 ? {level: at, anchor: Number.isFinite(zoom) ? zoom! : NaN, below: releaseBelow === undefined || releaseBelow !== releaseBelow ? 0.5 : Math.max(0, releaseBelow)} : undefined
        },
        settle(zoom) {
          if (floor && floor.anchor !== floor.anchor && Number.isFinite(zoom)) floor.anchor = zoom
        },
        unhold() {floor = undefined},
      }
    },
  }
}
