import type {Pixel, Viewport} from '../core/types'
export type OverlayPlacement = 'top' | 'bottom' | 'left' | 'right'
export interface OverlayOptions {
  placement?: OverlayPlacement
  offset?: Pixel
  padding?: number
  gap?: number
  position?: 'absolute' | 'fixed'
}
/** Coordinates are CSS pixels in the host's own coordinate system. */
export function placeMapOverlay([x,y]: Pixel, size: Viewport, bounds: Viewport, options: OverlayOptions = {}) {
  const {gap = 8, padding = 4} = options
  const placement = options.placement ?? 'top'
  const opposite = {top:'bottom',bottom:'top',left:'right',right:'left'} as const
  function position(side: OverlayPlacement): Pixel {
    if (options.offset) {
      const [dx,dy] = options.offset
      return side === placement ? [x+dx,y+dy] : [x+dx,y-dy-size.height]
    }
    switch (side) {
      case 'top': return [x-size.width/2,y-gap-size.height]
      case 'bottom': return [x-size.width/2,y+gap]
      case 'left': return [x-gap-size.width,y-size.height/2]
      case 'right': return [x+gap,y-size.height/2]
    }
  }
  function overflow([left,top]:Pixel) {
    return Math.max(0,padding-left) + Math.max(0,padding-top) +
      Math.max(0,left+size.width+padding-bounds.width) + Math.max(0,top+size.height+padding-bounds.height)
  }
  const other = opposite[placement]
  const side = overflow(position(other)) < overflow(position(placement)) ? other : placement
  const [left,top] = position(side)
  return {x: Math.max(padding,Math.min(left,bounds.width-size.width-padding)),
    y: Math.max(padding,Math.min(top,bounds.height-size.height-padding)), placement: side}
}
export function applyMapOverlay(element: HTMLElement, anchor: Pixel, bounds: Viewport, options?: OverlayOptions) {
  const pos = placeMapOverlay(anchor, element.getBoundingClientRect(), bounds, options)
  Object.assign(element.style, {position:options?.position??'absolute',left:pos.x+'px',top:pos.y+'px'})
  element.dataset.placement = pos.placement
}
export interface MapLabel {id:string; x:number; y:number; width:number}
/** Pin exact scientific coordinates, including positions outside the viewport. */
export function anchorMapElement(element:HTMLElement,[x,y]:Pixel) {
  Object.assign(element.style,{position:'absolute',left:x+'px',top:y+'px'})
}
/** A rectangle in the map's CSS pixels: left, top, right, bottom. */
export type MapKeepOut = readonly [left: number, top: number, right: number, bottom: number]
export interface MapLabelOptions {
  /**
   * Rectangles no label may meet, such as the map's own controls, with whatever gap they want
   * round them. A position whose 14 px tall box meets one is passed over for the next.
   */
  keepOut?: readonly MapKeepOut[]
}
/**
 * Inputs are in priority order. Each label is tried right/above, right/below, left/above and
 * left/below its point, and dropped when no position keeps clear of the edges (2 px), of the
 * labels placed before it (4 px) and of the `keepOut` rectangles.
 */
export function placeMapLabels<T extends MapLabel>(labels: readonly T[], width:number, height:number, options: MapLabelOptions = {}) {
  const placed:T[] = []
  const keepOut = options.keepOut ?? [], keepOuts = keepOut.length
  // Labels are 14px tall with a 4px gap. Only adjacent rows can overlap.
  const rows = new Map<number,T[]>()
  const overlapsRow = (bucket: T[] | undefined, x: number, y: number, w: number) => {
    if (!bucket) return false
    for (let i = 0; i < bucket.length; i++) {
      const other = bucket[i]
      if (x<other.x+other.width+4 && x+w+4>other.x && y<other.y+18 && y+18>other.y) return true
    }
    return false
  }
  for (const label of labels) {
    const w = label.width
    for (let attempt = 0; attempt < 4; attempt++) {
      // Right/above, right/below, left/above, left/below.
      const x = label.x + (attempt < 2 ? 7 : -w-7), y = label.y + (attempt & 1 ? 10 : -8)
      if (x<2 || y<2 || x+w>width-2 || y+14>height-2) continue
      if (keepOuts && covered(keepOut, x, y, w)) continue
      const row = Math.floor(y/18)
      if (overlapsRow(rows.get(row), x, y, w) || overlapsRow(rows.get(row-1), x, y, w) || overlapsRow(rows.get(row+1), x, y, w)) continue
      const candidate = {...label,x,y}
      const bucket = rows.get(row)
      if (bucket) bucket.push(candidate)
      else rows.set(row,[candidate])
      placed.push(candidate)
      break
    }
  }
  return placed
}
/**
 * Added in 0.15.8 (#57): the boxes of labels that `placeMapLabels` placed, as rectangles for other labels to keep
 * clear of (`avoid` of `graticuleLabels`, `labelKeepOut` of a region painter, `keepOut` of another `placeMapLabels`),
 * grown by `gap` pixels on every side.
 */
export function mapLabelBoxes(placed: readonly MapLabel[], gap = 0): MapKeepOut[] {
  return placed.map(({x, y, width}) => [x - gap, y - gap, x + width + gap, y + 14 + gap] as const)
}
/** True when a label box at x, y, `w` wide and 14 px tall, meets one of the rectangles. */
function covered(keepOut: readonly MapKeepOut[], x: number, y: number, w: number) {
  for (let i = 0; i < keepOut.length; i++) {
    const [left, top, right, bottom] = keepOut[i]
    if (x < right && x + w > left && y < bottom && y + 14 > top) return true
  }
  return false
}
