import {useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode} from 'react'
import {nestedLayout, sectionLayout, type NestCell, type NestLayoutOptions, type NestNode, type SectionLayoutOptions} from '../../content/frames'
import type {LocalizedText} from '../../content/types'
import {cx, say, type Lang} from './shared'

export interface NestingDiagramProps<T> {
  /** Nesting trees: `frameTree(frames)`, `realmTree(pack)`, or `nestingTree` of anything. */
  roots: readonly NestNode<T>[]
  /**
   * `boxes` (the default): nested rectangles; `rings`: a sunburst, the roots innermost; `section` (0.25.0): a cosmology
   * in section, children `above` and `below` their parent stacked over and under its band in order, the others inside
   * it (`sectionLayout`; `side` and `sides` say which relation goes where).
   */
  layout?: 'boxes' | 'rings' | 'section'
  /**
   * 0.19.0: cells laid out beforehand, in the units of `width` and `height`, instead of `nestedLayout`: a section
   * (`sectionLayout` of `/content/frames`: the sky above, the underworld below) or any layout of your own that gives
   * rectangles (`x`, `y`, `width`, `height`) or, with `layout: 'rings'`, annulus sectors.
   */
  cells?: readonly NestCell<T>[]
  /** Size in CSS pixels; the SVG scales to its box (`viewBox`). Default 480 × 320 (rings: the smaller side). */
  width?: number
  height?: number
  /** The diagram's accessible name. */
  title: string
  language?: Lang
  /** A node's label; default its item's `name` or `label` (localised), else its id. */
  label?: (node: NestNode<T>) => string
  /** More words for screen readers and the tooltip ("plane, 3 realms"). */
  describe?: (node: NestNode<T>) => string | undefined
  /**
   * Fill of a cell; default a tint by depth, `var(--oc-nesting-fill-0)` … `-4` (styles/components.css derives them from
   * the surface and text tokens; without the stylesheet they are light greys). The label is drawn in `textColor`
   * (default `var(--oc-nesting-text)`, else near black) over it.
   */
  fill?: (node: NestNode<T>) => string
  textColor?: string
  /** The selected node's id: drawn with a thick outline and `aria-selected`. */
  selected?: string
  /** Enter, Space or a click on a cell. */
  onSelect?: (node: NestNode<T>) => void
  /** Passed to `nestedLayout`: shares of a box's smaller side, or `{abs}` in CSS pixels. */
  padding?: NestLayoutOptions<T>['padding']
  header?: NestLayoutOptions<T>['header']
  weight?: NestLayoutOptions<T>['weight']
  /** section: the side of its parent a node lies on; default its item's `realm.relation`. */
  side?: SectionLayoutOptions<T>['side']
  /** section: the relations that stack above and below (`SectionSides`). */
  sides?: SectionLayoutOptions<T>['sides']
  /**
   * section (or `cells` with `side`): how a band is drawn. `box` (the default) a rectangle; `dome` a vault for a band
   * above its parent (the sky's dome over the world) and a bowl for a band below (the underworld). 0.27.0 (glorantha-atlas):
   * a function chooses for each cell — `'vault'`, `'bowl'` or `'box'` (undefined: box) — so a parent can be a dome
   * itself (the sky as the root, the world inside it): `cell => cell.node.id === 'sky' ? 'vault' : undefined`. The
   * children of a vault lie in the rectangle of the cell; give the layout a `header` or padding to keep them clear
   * of the curve's corners.
   */
  bandShape?: 'box' | 'dome' | ((cell: NestCell<T>) => BandShape | undefined)
  /** Drawn after a cell (an icon, a count); in the cell's coordinates. */
  renderCell?: (cell: NestCell<T>) => ReactNode
  className?: string
  style?: CSSProperties
}

/** The shape of a band (0.27.0): a rectangle, a vault (a dome over a flat base) or a bowl (hung from its top edge). */
export type BandShape = 'box' | 'vault' | 'bowl'

const TAU = 2 * Math.PI
const GREYS = ['#e8edf2', '#d3dce6', '#bccad8', '#a6b8ca', '#91a7bd']

/** Path of an annulus sector, angles clockwise from the top, around (c, c). */
function sector(c: number, r0: number, r1: number, a0: number, a1: number): string {
  const at = (r: number, a: number) => `${(c + r * Math.sin(a)).toFixed(2)} ${(c - r * Math.cos(a)).toFixed(2)}`
  if (a1 - a0 >= TAU - 1e-9) {
    // A full ring: two half circles each way, the inner one reversed so that the hole stays empty (evenodd).
    const outer = `M${at(r1, 0)}A${r1} ${r1} 0 1 1 ${at(r1, Math.PI)}A${r1} ${r1} 0 1 1 ${at(r1, 0)}Z`
    return r0 > 0 ? `${outer}M${at(r0, 0)}A${r0} ${r0} 0 1 0 ${at(r0, Math.PI)}A${r0} ${r0} 0 1 0 ${at(r0, 0)}Z` : outer
  }
  const large = a1 - a0 > Math.PI ? 1 : 0
  return `M${at(r1, a0)}A${r1} ${r1} 0 ${large} 1 ${at(r1, a1)}` + (r0 > 0 ? `L${at(r0, a1)}A${r0} ${r0} 0 ${large} 0 ${at(r0, a0)}Z` : `L${at(0, 0)}Z`)
}

/** A band drawn as a vault on its bottom edge (`above`) or a bowl hung from its top edge (`below`). */
function band(x: number, y: number, w: number, h: number, side: 'above' | 'below'): string {
  const rx = (w / 2).toFixed(2), ry = h.toFixed(2)
  return side === 'above'
    ? `M${x.toFixed(2)} ${(y + h).toFixed(2)}A${rx} ${ry} 0 0 1 ${(x + w).toFixed(2)} ${(y + h).toFixed(2)}Z`
    : `M${x.toFixed(2)} ${y.toFixed(2)}A${rx} ${ry} 0 0 0 ${(x + w).toFixed(2)} ${y.toFixed(2)}Z`
}

function defaultLabel<T>(node: NestNode<T>, language: Lang): string {
  const item = node.item as {name?: LocalizedText | string; label?: LocalizedText | string}
  const text = item?.name ?? item?.label
  return (typeof text === 'string' ? text : say(text, language)) ?? node.id
}

/**
 * A nesting diagram (0.18.0) of nested frames, the realms of a cosmology or any tree, drawn from `nestedLayout` of
 * `/content/frames` as nested boxes, rings or (0.25.0) a section ordered above and below in one SVG. Labels that do not fit their cell are left to the tooltip.
 *
 * Keyboard and screen readers: the diagram is a `tree`, each cell a `treeitem` with its level, label and description;
 * one cell takes Tab (the selected one, else the first root) and the arrows move between cells (Up: parent, Down:
 * first child, Left and Right: siblings, Home and End: first and last root); Enter and Space select. The diagram
 * itself has no colour meaning: depth is shown by nesting, selection by a thick outline.
 */
export function NestingDiagram<T>({roots, layout = 'boxes', width = 480, height = 320, title, language = 'en', label, describe, fill, textColor = 'var(--oc-nesting-text, #111)',
  selected, onSelect, padding, header, weight, side: sideOf, sides, bandShape = 'box', cells: given, renderCell, className, style}: NestingDiagramProps<T>) {
  const rings = layout === 'rings'
  const side = Math.min(width, height)
  const cells = useMemo(() => given ?? (layout === 'section' ? sectionLayout(roots, {size: [width, height], padding, header, weight, side: sideOf, sides})
    : nestedLayout(roots, rings ? {layout: 'rings', size: side / 2, weight} : {layout: 'boxes', size: [width, height], padding, header, weight})),
  [given, roots, rings, layout, side, width, height, padding, header, weight, sideOf, sides])
  const shapeOf = (cell: NestCell<T>): BandShape => typeof bandShape === 'function' ? bandShape(cell) ?? 'box'
    : bandShape === 'dome' ? cell.side === 'above' ? 'vault' : cell.side === 'below' ? 'bowl' : 'box' : 'box'
  // Parent and siblings for the arrow keys, from the trees.
  const links = useMemo(() => {
    const parent = new Map<string, NestNode<T>>(), siblings = new Map<string, readonly NestNode<T>[]>()
    const walk = (nodes: readonly NestNode<T>[], up?: NestNode<T>) => {
      for (const node of nodes) {if (up) parent.set(node.id, up); siblings.set(node.id, nodes); walk(node.children, node)}
    }
    walk(roots)
    return {parent, siblings}
  }, [roots])
  const [focus, setFocus] = useState<string | undefined>(undefined)
  const refs = useRef(new Map<string, SVGGElement>())
  const tabbable = focus !== undefined && links.siblings.has(focus) ? focus : selected !== undefined && links.siblings.has(selected) ? selected : roots[0]?.id
  const move = (id: string | undefined) => {
    if (id === undefined) return
    setFocus(id)
    refs.current.get(id)?.focus()
  }
  const onKey = (node: NestNode<T>) => (event: KeyboardEvent) => {
    const list = links.siblings.get(node.id) ?? roots, at = list.indexOf(node)
    switch (event.key) {
      case 'ArrowUp': move(links.parent.get(node.id)?.id); break
      case 'ArrowDown': move(node.children[0]?.id); break
      case 'ArrowLeft': move(list[at - 1]?.id); break
      case 'ArrowRight': move(list[at + 1]?.id); break
      case 'Home': move(roots[0]?.id); break
      case 'End': move(roots[roots.length - 1]?.id); break
      case 'Enter': case ' ': onSelect?.(node); break
      default: return
    }
    event.preventDefault()
  }
  const font = rings ? Math.max(9, side / 40) : Math.max(9, Math.min(14, side / 28))
  const c = side / 2
  return <svg className={cx('oc-nesting', className)} viewBox={rings ? `0 0 ${side} ${side}` : `0 0 ${width} ${height}`} width={rings ? side : width} height={rings ? side : height}
    role="tree" aria-label={title} data-layout={layout} style={{maxWidth: '100%', height: 'auto', ...style}}>
    {cells.map(cell => {
      const {node} = cell
      const name = label ? label(node) : defaultLabel(node, language)
      const more = describe?.(node)
      const isSelected = node.id === selected
      const curve = rings ? 'box' : shapeOf(cell)
      const vault = curve === 'vault' ? 'above' : curve === 'bowl' ? 'below' : undefined
      const shape = rings ? <path d={sector(c, cell.r0!, cell.r1!, cell.a0!, cell.a1!)} fillRule="evenodd" />
        : vault ? <path d={band(cell.x!, cell.y!, Math.max(0, cell.width!), Math.max(0, cell.height!), vault)} />
          : <rect x={cell.x} y={cell.y} width={Math.max(0, cell.width!)} height={Math.max(0, cell.height!)} rx={2} />
      // The label is drawn only where it fits: boxes along their top, rings along the middle of their arc.
      let text: ReactNode = null
      const room = name.length * font * 0.6
      if (rings) {
        const mid = (cell.a0! + cell.a1!) / 2, r = (cell.r0! + cell.r1!) / 2
        if ((cell.r0 === 0 && cell.a1! - cell.a0! >= TAU - 1e-9 ? 2 * cell.r1! : r * (cell.a1! - cell.a0!)) > room && cell.r1! - cell.r0! > font) {
          const centre = cell.r0 === 0 && cell.a1! - cell.a0! >= TAU - 1e-9
          text = <text x={centre ? c : c + r * Math.sin(mid)} y={centre ? c : c - r * Math.cos(mid)} textAnchor="middle" dominantBaseline="central">{name}</text>
        }
      } else if (vault) {
        // In a vault the corners are outside the shape: the label sits in the middle, toward the parent. A vault that
        // holds cells itself (a parent drawn as a dome) keeps its label up under the curve, clear of them.
        const high = vault === 'below' || node.children.length > 0
        if (cell.width! * 0.6 > room && cell.height! > font + 4) text = <text x={cell.x! + cell.width! / 2} y={high ? cell.y! + cell.height! * 0.3 + font * 0.85 : cell.y! + cell.height! * 0.7} textAnchor="middle">{name}</text>
      } else if (cell.width! > room + 4 && cell.height! > font + 4) text = <text x={cell.x! + 4} y={cell.y! + 3 + font * 0.85}>{name}</text>
      return <g key={node.id} ref={element => {if (element) refs.current.set(node.id, element); else refs.current.delete(node.id)}}
        role="treeitem" aria-level={node.depth + 1} aria-label={more ? `${name}, ${more}` : name} aria-selected={isSelected}
        aria-expanded={node.children.length ? true : undefined} tabIndex={node.id === tabbable ? 0 : -1} data-id={node.id} data-depth={node.depth} data-side={cell.side}
        onKeyDown={onKey(node)} onFocus={() => setFocus(node.id)} onClick={onSelect ? () => {setFocus(node.id); onSelect(node)} : undefined}
        className="oc-nesting-cell" data-clickable={onSelect ? '' : undefined}
        fill={fill ? fill(node) : `var(--oc-nesting-fill-${node.depth % GREYS.length}, ${GREYS[node.depth % GREYS.length]})`} stroke="currentColor" strokeWidth={isSelected ? 3 : 1}>
        <title>{more ? `${name} — ${more}` : name}</title>
        {shape}
        {text && <g fill={textColor} stroke="none" fontSize={font} aria-hidden="true" pointerEvents="none">{text}</g>}
        {renderCell?.(cell)}
      </g>
    })}
  </svg>
}
