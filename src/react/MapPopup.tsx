import {useLayoutEffect, useRef, type HTMLAttributes} from 'react'
import {applyMapOverlay, type OverlayOptions} from '../overlays/layout'
import type {Pixel, Viewport} from '../core/types'

export interface MapPopupProps extends HTMLAttributes<HTMLDivElement> {
  anchor: Pixel
  viewport: Viewport
  options?: OverlayOptions
}
export function MapPopup({anchor,viewport,options,children,role='tooltip',...props}:MapPopupProps) {
  const ref=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const element=ref.current!
    const position=()=>applyMapOverlay(element,anchor,viewport,options)
    position()
    const observer=new ResizeObserver(position)
    observer.observe(element)
    return ()=>observer.disconnect()
  },[anchor,viewport,options])
  return <div {...props} role={role} ref={ref}>{children}</div>
}
