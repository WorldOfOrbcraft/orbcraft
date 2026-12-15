import {useLayoutEffect, useRef, type HTMLAttributes} from 'react'
import {applyMapOverlay, type OverlayOptions} from '../overlays/layout'
import type {Pixel, Viewport} from '../core/types'
import {cx} from './cx'

export interface MapPopupProps extends HTMLAttributes<HTMLDivElement> {
  anchor: Pixel
  viewport: Viewport
  options?: OverlayOptions
}
/**
 * A popup pinned to a map position, kept inside the map's box. Since 0.27.0 it carries the class `oc-popup` (the look is
 * `styles/components.css`; your `className` is added to it) and `data-placement`, the side of the anchor it took.
 */
export function MapPopup({anchor,viewport,options,children,role='tooltip',className,...props}:MapPopupProps) {
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const element=ref.current!
    const position=()=>applyMapOverlay(element,anchor,viewport,options)
    position()
    const observer=new ResizeObserver(position)
    observer.observe(element)
    return ()=>observer.disconnect()
  },[anchor,viewport,options])
  return <div {...props} className={cx('oc-popup', className)} role={role} ref={ref}>{children}</div>
}
