import {useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode} from 'react'
import {cx} from './model/shared'
import {fitGraphLabels, graphLabelPx, layoutGraphLabels, readGraphLabelFont, type GraphLabelFont} from './graphLabels'

// `./react/graph` (0.27.0): the small radial graph of an entry and its relations that azeroth (`RelationGraph` in
// `entry-extras.tsx`) and warhammer (`EntryPage.tsx`) each wrote as an SVG, in one component. A star, not a layout of a
// network: one entry in the middle, up to a dozen or two related entries round it, each a link.

/** An entry related to the one in the middle. */
export interface RelationNode {
  id: string
  /** The name shown (cut to `labelLength`) and read out in full. */
  label: string
  /** The kind of entry: its colour (`kindColors`), its place in the order (`kindOrder`) and `data-kind`. */
  kind?: string
  /** Where the entry is: the node is a link. */
  href?: string
  /** How it is related: 'ally', 'part of' (several when it is related in more than one way). Read with the name, and drawn on the edge with `edgeLabels`. */
  relation?: string | readonly string[]
  /** 'in': the relation runs from the node to the middle (a dashed edge); 'out' and 'both' (default): a solid one. */
  direction?: 'out' | 'in' | 'both'
}
export interface RelationGraphProps {
  /** The entry in the middle. */
  center: {id: string; label: string; kind?: string}
  nodes: readonly RelationNode[]
  /** The accessible name of the graph ('Relations of Elara'). Required: the picture has no text of its own. */
  title: string
  /** At most this many nodes are drawn (the first by `kindOrder`, then in the order given). Default 18; the rest are the `caption`'s to point to. */
  maxNodes?: number
  /** Kinds in the order of preference when there are more nodes than `maxNodes`; others come after. */
  kindOrder?: readonly string[]
  /** A colour for a kind of entry (CSS colour or `var(--x)`): the work's colours are the site's. Kinds without one use `--oc-accent`. */
  kindColors?: Readonly<Record<string, string>>
  /** Names longer than this many characters are cut with an ellipsis; 0 never. Default 14. */
  labelLength?: number
  /** Write edge relations where there is room. Default false. */
  edgeLabels?: boolean
  /** Draw nothing when there are fewer nodes than this. Default 1. */
  minNodes?: number
  /** Under the graph; a function gets the number of nodes left out for `maxNodes`. */
  caption?: ReactNode | ((hidden: number) => ReactNode)
  /** A click on a node's link (no modifier key): the page's router moves (`navigate(node.href)`) and the click is not sent to the browser. */
  onNavigate?(node: RelationNode, event: MouseEvent<Element>): void
  /** The minimum square size and circle radius in drawing units. Labels can extend the drawing; `minLabelPx` can shrink both. Default 360 and 125. */
  size?: number
  radius?: number
  /**
   * The smallest size, in CSS px, the names may have on screen. Labels are part of the drawing, so a wide label shrinks
   * the whole graph (text = 11 units × the width shown ÷ the drawing's width). With this set the ring and the square
   * shrink until the text is at least this large (`labelFit`); a graph that is large enough is not changed. Undefined
   * or 0 (default): the drawing is as large as its labels need and the text is whatever size follows. Best effort: the
   * ring is not drawn tighter than 14 units between nodes and not below 35% of `radius`.
   */
  minLabelPx?: number
  /**
   * How labels are brought to `minLabelPx`. 'radius' (default): only the ring and the square shrink, names wrap as
   * before. 'truncate': names longer than `labelLines` rows are cut with an ellipsis first (`data-truncated`; the full
   * name stays in the node's tooltip and accessible name) and the ring shrinks only if that is not enough.
   */
  labelFit?: 'radius' | 'truncate'
  /** Rows a name may take with `labelFit: 'truncate'`. Default 2. */
  labelLines?: number
  /**
   * Where a name's row may end (0.31). 'char' (default, as 0.30): wherever the row is full, at its last space when it
   * has one, otherwise inside the word ('Middenhe' / 'im'). 'word': only between words (spaces, after a hyphen, dash or
   * slash, between Han or kana characters); a word longer than the row widens its row rather than being split, so the
   * drawing can grow and, with `minLabelPx`, the ring shrink a little more. With 'truncate', whole words are dropped
   * before the ellipsis.
   */
  labelWrap?: 'char' | 'word'
  /** With `minLabelPx`: the narrowest a row is made, in drawing units (0.31). Default 72 (or the default width of a
   * small `size`), as 0.30. Lower lets more names stack into narrow rows; higher keeps short names ('Graf Boris') on one. */
  labelMinWidth?: number
  /**
   * With `minLabelPx` (0.31): when the ring at its smallest still leaves the names below `minLabelPx`, draw fewer
   * nodes, down to this many, leaving out the last by `kindOrder` (the caption's count includes them). Undefined
   * (default): all of `maxNodes` are drawn, as 0.30.
   */
  fitNodes?: number
  /**
   * The size and row height of the names, in drawing units (CSS px on the SVG's text, which the viewBox scales), that
   * wrapping, spacing and `minLabelPx` reckon with (0.32). Undefined (default): the mounted graph reads them from its
   * rendered `.oc-relation-label` (`font-size`, and `line-height` when a length; 'normal' keeps 15 : 11), so a site's
   * stylesheet that changes them is followed; on the server and before mounting, 11 and 15 as `ui.css`. Give them
   * when the server's markup should already match the site's stylesheet. A size given without a row height keeps 15 : 11.
   */
  labelFontSize?: number
  labelLineHeight?: number
  /** The width in CSS px the graph is assumed to be shown at: on the server and before it is measured. The mounted graph follows its real width. Default 480, the stylesheet's maximum. */
  displayWidth?: number
  className?: string
}

/** Where `count` nodes go on a circle of `radius` about the middle of a square of `size`: the first at the top, then clockwise. */
export function radialLayout(count: number, size: number, radius: number): {x: number; y: number; angle: number}[] {
  const middle = size / 2
  return Array.from({length: count}, (_, index) => {
    const angle = -Math.PI / 2 + index * 2 * Math.PI / Math.max(1, count)
    return {x: middle + Math.cos(angle) * radius, y: middle + Math.sin(angle) * radius, angle}
  })
}
/** The nodes to draw: by `kindOrder` (stable), no more than `max`. */
export function limitNodes<T extends {kind?: string}>(nodes: readonly T[], max: number, kindOrder: readonly string[] = []): T[] {
  const rank = (node: T) => { const at = node.kind === undefined ? -1 : kindOrder.indexOf(node.kind); return at < 0 ? kindOrder.length : at }
  return nodes.map((node, index) => ({node, index})).sort((a, b) => rank(a.node) - rank(b.node) || a.index - b.index).slice(0, Math.max(0, max)).map(entry => entry.node)
}
const cut = (text: string, length: number) => length > 0 && [...text].length > length ? [...text].slice(0, length - 1).join('') + '…' : text
const relationText = (node: RelationNode) => node.relation === undefined ? '' : typeof node.relation === 'string' ? node.relation : node.relation.join(', ')

const useBeforePaint = typeof document === 'undefined' ? useEffect : useLayoutEffect

/**
 * The entry and its relations as a star: the entry in the middle, the related entries round it, each a link and each
 * with its kind's colour; an edge is dashed when the relation runs towards the middle. Accessible: a group named
 * `title`, a link for each node named with its full name and relation. The colours and names are the site's.
 */
export function RelationGraph({center, nodes, title, maxNodes = 18, kindOrder, kindColors, labelLength = 14, edgeLabels, minNodes = 1, caption, onNavigate, size: minSize = 360, radius: ringRadius = 125, minLabelPx, labelFit = 'radius', labelLines = 2, labelWrap, labelMinWidth, fitNodes, labelFontSize, labelLineHeight, displayWidth = 480, className}: RelationGraphProps) {
  const listed = limitNodes(nodes, maxNodes, kindOrder)
  const fitting = minLabelPx !== undefined && minLabelPx > 0
  const svg = useRef<SVGSVGElement>(null)
  const [measured, setMeasured] = useState(displayWidth)
  // 0.32: the label font as the stylesheet sets it, read from a rendered label once mounted and when the graph resizes.
  const readsFont = labelFontSize === undefined
  const [cssFont, setCssFont] = useState<GraphLabelFont>()
  useBeforePaint(() => {
    const element = svg.current
    if ((!fitting && !readsFont) || !element) return
    const read = () => {
      if (fitting) { const width = Math.round(element.getBoundingClientRect().width); if (width > 0) setMeasured(width) }
      if (readsFont) {
        const font = readGraphLabelFont(element.querySelector('.oc-relation-label'))
        if (font) setCssFont(old => old && old.size === font.size && old.line === font.line ? old : font)
      }
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(read)
    observer.observe(element)
    return () => observer.disconnect()
  }, [fitting, readsFont, className])
  const font: Partial<GraphLabelFont> | undefined = labelFontSize !== undefined ? {size: labelFontSize, ...labelLineHeight !== undefined && {line: labelLineHeight}}
    : cssFont ? {size: cssFont.size, line: labelLineHeight ?? cssFont.line} : labelLineHeight !== undefined ? {line: labelLineHeight} : undefined
  if (nodes.length < minNodes || listed.length === 0) return null
  const allRelations = listed.map(relationText), allNames = listed.map(node => cut(node.label, labelLength))
  const word = labelWrap === 'word' ? {wrap: 'word' as const} : undefined
  const layoutOptions = word || font ? {...word, ...font && {font}} : undefined
  const fitOptions = fitting ? {minPx: minLabelPx, displayWidth: measured, mode: labelFit, lines: Math.max(1, Math.floor(labelLines)), ...word, ...labelMinWidth !== undefined && {minWidth: labelMinWidth}, ...font && {font}} : undefined
  const layoutOf = (count: number) => {
    const placesAt = (square: number, ring: number) => radialLayout(count, square, ring)
    const names = allNames.slice(0, count), edgeText = edgeLabels ? allRelations.slice(0, count) : []
    if (fitOptions) return fitGraphLabels(minSize, ringRadius, count, placesAt, names, edgeText, fitOptions)
    const places = placesAt(minSize, ringRadius)
    return {size: minSize, radius: ringRadius, places, layout: layoutGraphLabels(minSize, places, names, edgeText, layoutOptions)}
  }
  let drawn = listed.length, fitted = layoutOf(drawn)
  // `fitNodes`: one node fewer at a time until the names reach `minLabelPx`.
  const fewest = fitNodes === undefined ? drawn : Math.max(1, Math.min(drawn, Math.floor(fitNodes)))
  const {size: fontSize, line: rowHeight} = fitted.layout.font
  while (fitOptions && drawn > fewest && graphLabelPx(fitted.layout, measured, fontSize) < minLabelPx!) fitted = layoutOf(--drawn)
  const shown = drawn === listed.length ? listed : listed.slice(0, drawn), relations = allRelations.slice(0, drawn)
  const hidden = nodes.length - shown.length
  const {size, radius, places, layout: {labels, edges, viewBox}} = fitted
  const middle = size / 2
  const nodeRadius = shown.length === 1 ? 6 : Math.min(6, Math.max(.5, Math.abs(radius) * Math.sin(Math.PI / shown.length) - 1.25))
  const fill = (kind: string | undefined) => kind !== undefined && kindColors?.[kind] ? {fill: kindColors[kind]} : undefined
  return <figure className={cx('oc-relation-graph', className)}>
    <svg ref={svg} viewBox={viewBox.join(' ')} role="group" aria-label={title}>
      {shown.map((node, index) => <line key={'e' + node.id + index} x1={middle} y1={middle} x2={places[index].x} y2={places[index].y} data-direction={node.direction ?? 'both'} />)}
      {labels.map(({leader}, index) => leader && <line key={index} className="oc-relation-leader" aria-hidden="true" pointerEvents="none"
        x1={places[index].x} y1={places[index].y} x2={leader.x} y2={leader.y} />)}
      <circle className="oc-relation-center" cx={middle} cy={middle} r={9} data-kind={center.kind} style={fill(center.kind)}><title>{center.label}</title></circle>
      {shown.map((node, index) => {
        const {x, y} = places[index], relation = relations[index], label = labels[index]
        const name = `${node.label}${relation ? ` · ${relation}` : ''}`
        const body = <>
          <title>{name}</title>
          <circle cx={x} cy={y} r={nodeRadius} data-kind={node.kind} style={fill(node.kind)} />
          {/* Make the reserved label area clickable even in spaces and between wrapped lines.
              The layout keeps this box clear of other labels and node circles. */}
          {node.href && <rect className="oc-relation-hit" aria-hidden="true" fill="transparent"
            x={label.box.left} y={label.box.top} width={label.box.right - label.box.left} height={label.box.bottom - label.box.top} />}
          <text className="oc-relation-label" x={label.x} y={label.y} textAnchor={label.anchor} direction="ltr" data-truncated={label.truncated}>{label.lines.length === 1 ? label.lines[0]
            : label.lines.map((line, row) => <tspan key={row} x={label.x} dy={row ? rowHeight : 0}>{line}</tspan>)}</text>
        </>
        const annotation = edges[index]
        const edge = annotation && <text className="oc-relation-edge" x={annotation.x} y={annotation.y} textAnchor="middle" aria-hidden="true">{annotation.text}</text>
        return node.href
          ? <a key={node.id + index} href={node.href} className="oc-relation-node" aria-label={name}
            onClick={onNavigate ? event => {
              if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
              event.preventDefault()
              onNavigate(node, event)
            } : undefined}>{body}{edge}</a>
          : <g key={node.id + index} className="oc-relation-node">{body}{edge}</g>
      })}
    </svg>
    {caption !== undefined && caption !== null && <figcaption>{typeof caption === 'function' ? caption(hidden) : caption}</figcaption>}
  </figure>
}
