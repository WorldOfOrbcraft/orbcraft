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
/** Inputs are in priority order. Try both sides before dropping a label. */
export function placeMapLabels<T extends MapLabel>(labels: readonly T[], width:number, height:number) {
  const placed:T[] = []
  // Labels are 14px tall with a 4px gap. Only adjacent rows can overlap.
  const rows = new Map<number,T[]>()
  for (const label of labels) {
    for (const [dx,dy] of [[7,-8],[7,10],[-label.width-7,-8],[-label.width-7,10]]) {
      const candidate = {...label,x:label.x+dx,y:label.y+dy}
      if (candidate.x<2 || candidate.y<2 || candidate.x+candidate.width>width-2 || candidate.y+14>height-2) continue
      const row = Math.floor(candidate.y/18)
      const overlaps = (other:T) => candidate.x<other.x+other.width+4 && candidate.x+candidate.width+4>other.x && candidate.y<other.y+18 && candidate.y+18>other.y
      if (rows.get(row)?.some(overlaps) || rows.get(row-1)?.some(overlaps) || rows.get(row+1)?.some(overlaps)) continue
      const bucket = rows.get(row)
      if (bucket) bucket.push(candidate)
      else rows.set(row,[candidate])
      placed.push(candidate)
      break
    }
  }
  return placed
}
