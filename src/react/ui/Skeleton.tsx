import type {CSSProperties} from 'react'
import {cx} from '../cx'

export interface SkeletonProps {
  /** `text` (default): `lines` lines of text, the last shorter; `block`: one rectangle; `circle`: a disc. */
  shape?: 'text' | 'block' | 'circle'
  /** Lines of `text`. Default 3. */
  lines?: number
  /** CSS lengths; a number is pixels. Default: the width of the box (`circle`: 2.5rem) and a line or 8rem high. */
  width?: number | string
  height?: number | string
  className?: string
  style?: CSSProperties
}

const length = (value: number | string | undefined) => typeof value === 'number' ? `${value}px` : value

/**
 * A placeholder for content on its way (0.27.0), hidden from screen readers (put the words in a `StateMessage`). It
 * pulses with `prefers-reduced-motion: no-preference` only. Size is the one thing set inline.
 */
export function Skeleton({shape = 'text', lines = 3, width, height, className, style}: SkeletonProps) {
  const size: CSSProperties = {width: length(width), height: length(height), ...style}
  if (shape !== 'text') return <span className={cx('oc-skeleton', className)} data-shape={shape} style={size} aria-hidden="true" />
  const count = Math.max(1, Math.floor(lines) || 1)
  return <span className={cx('oc-skeleton', className)} data-shape="text" style={{width: size.width, ...style}} aria-hidden="true">
    {Array.from({length: count}, (_, i) => <span key={i} className="oc-skeleton-line" data-last={i === count - 1 && count > 1 || undefined} style={{height: size.height}} />)}
  </span>
}
