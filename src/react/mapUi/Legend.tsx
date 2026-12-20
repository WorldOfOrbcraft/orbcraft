import {useId, type ReactNode} from 'react'
import {cx} from '../cx'

/** A mark of a legend: an area (`fill`), a line, or a point of a shape. */
export interface LegendItem {
  id?: string
  kind?: 'fill' | 'line' | 'point'
  /** A CSS colour or `var(--x)`; the colours of a site's data are its own. */
  color: string
  label: ReactNode
  /** Of a line: the dash as the `stroke-dasharray` ('4 3'). Solid when absent. */
  dash?: string
  /** Of a line: its width in px of the 20 px swatch. Default 2. */
  width?: number
  /** Of a point. Default 'circle'. */
  shape?: 'circle' | 'square' | 'diamond' | 'triangle'
  /** The outline of an area or point; default none for an area, the page's background for a point. */
  stroke?: string
}

/** The small picture of a legend item or of a layer toggle (an `svg`, hidden from readers: the label names it). */
export function Swatch({item}: {item: Omit<LegendItem, 'label'>}) {
  const kind = item.kind ?? 'fill'
  return <svg className="oc-swatch" viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false" data-kind={kind}>
    {kind === 'line'
      ? <line x1="1" y1="10" x2="19" y2="10" style={{stroke: item.color, strokeWidth: item.width ?? 2, strokeDasharray: item.dash, strokeLinecap: item.dash ? 'butt' : 'round'}} />
      : kind === 'point'
        ? <path d={POINTS[item.shape ?? 'circle']} style={{fill: item.color, stroke: item.stroke ?? 'var(--oc-surface, Canvas)', strokeWidth: 1.5}} />
        : <rect x="2" y="3" width="16" height="14" rx="2" style={{fill: item.color, stroke: item.stroke ?? 'none', strokeWidth: item.stroke ? 1.5 : 0}} />}
  </svg>
}
const POINTS = {
  circle: 'M10 4a6 6 0 1 0 0.001 0z',
  square: 'M4.5 4.5h11v11h-11z',
  diamond: 'M10 3 17 10 10 17 3 10z',
  triangle: 'M10 3.5 17 16.5H3z',
}

export interface LegendProps {
  items: readonly LegendItem[]
  /** A heading of the legend. */
  title?: ReactNode
  /** The name of the group when there is no visible `title`. */
  label?: string
  orientation?: 'vertical' | 'horizontal'
  className?: string
}
/**
 * What a map's colours, lines and points stand for: a list of swatches (areas, lines with their dash, points of a
 * shape) and their words. The swatches are drawn here; the colours and the words are the site's data. dune and
 * megacity `.legend`, scp `.swatch`, sagan4, snaiad, lovecraft, stellaris `.region-legend`, homo, evo and solar.
 */
export function Legend({items, title, label, orientation = 'vertical', className}: LegendProps) {
  // 0.49: a visible title names the group (`aria-labelledby`); before, a titled legend was a group without a name.
  const heading = useId()
  return <div className={cx('oc-legend', className)} role="group" aria-label={title ? undefined : label} aria-labelledby={title ? heading : undefined} data-orientation={orientation}>
    {title && <p id={heading} className="oc-legend-title">{title}</p>}
    <ul>{items.map((item, index) => <li key={item.id ?? index} className="oc-legend-item"><Swatch item={item} /><span>{item.label}</span></li>)}</ul>
  </div>
}
