import type {MouseEvent, ReactNode} from 'react'
import {cx} from './model/shared'
import {graphLabelLine, layoutGraphLabels} from './graphLabels'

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
  /** The minimum square size and circle radius in drawing units. Labels can extend the drawing. Default 360 and 125. */
  size?: number
  radius?: number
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

/**
 * The entry and its relations as a star: the entry in the middle, the related entries round it, each a link and each
 * with its kind's colour; an edge is dashed when the relation runs towards the middle. Accessible: a group named
 * `title`, a link for each node named with its full name and relation. The colours and names are the site's.
 */
export function RelationGraph({center, nodes, title, maxNodes = 18, kindOrder, kindColors, labelLength = 14, edgeLabels, minNodes = 1, caption, onNavigate, size = 360, radius = 125, className}: RelationGraphProps) {
  const shown = limitNodes(nodes, maxNodes, kindOrder)
  if (nodes.length < minNodes || shown.length === 0) return null
  const places = radialLayout(shown.length, size, radius), middle = size / 2, hidden = nodes.length - shown.length
  const nodeRadius = shown.length === 1 ? 6 : Math.min(6, Math.max(.5, Math.abs(radius) * Math.sin(Math.PI / shown.length) - 1.25))
  const relations = shown.map(relationText)
  const {labels, edges, viewBox} = layoutGraphLabels(size, places, shown.map(node => cut(node.label, labelLength)), edgeLabels ? relations : [])
  const fill = (kind: string | undefined) => kind !== undefined && kindColors?.[kind] ? {fill: kindColors[kind]} : undefined
  return <figure className={cx('oc-relation-graph', className)}>
    <svg viewBox={viewBox.join(' ')} role="group" aria-label={title}>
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
          <text className="oc-relation-label" x={label.x} y={label.y} textAnchor={label.anchor} direction="ltr">{label.lines.length === 1 ? label.lines[0]
            : label.lines.map((line, row) => <tspan key={row} x={label.x} dy={row ? graphLabelLine : 0}>{line}</tspan>)}</text>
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
