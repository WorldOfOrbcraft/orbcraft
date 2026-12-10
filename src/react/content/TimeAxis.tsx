import {useEffect, useMemo, useRef, type CSSProperties, type PointerEvent} from 'react'
import {formatAxisValue, panWindow, timeToUnit, unitToTime, zoomWindow, type TimeAxisMapping, type TimeWindow} from '../../content/time'
import {visibleChronoBands, type ChronoBand, type ChronoIndex} from '../../content/scale'
import {localized} from '../../content/evidence'
import type {LocalizedText, TimeAxis as ContentTimeAxis} from '../../content/types'

export interface TimeAxisMarker {id: string; older: number; younger: number; label?: string; color?: string; lane?: string}
export interface TimeAxisProps {
  window: TimeWindow
  onWindowChange?: (window: TimeWindow) => void
  /** Outer limits for zoom and pan. */
  limits?: TimeWindow
  cursor?: number
  onCursorChange?: (bp: number) => void
  mapping?: TimeAxisMapping
  /** Parallel scales, one band group each (ICS, MIS, regional periods). */
  scales?: readonly ChronoIndex[]
  markers?: readonly TimeAxisMarker[]
  onMarkerSelect?: (id: string) => void
  selectedMarker?: string | null
  axis?: ContentTimeAxis
  language?: keyof LocalizedText
  width: number
  bandHeight?: number
  laneHeight?: number
  minBandPixels?: number
  className?: string
  style?: CSSProperties
  ariaLabel?: string
}

/**
 * Width of a 10 px tick label, estimated without a canvas (the server renders these too):
 * full-width characters 10 px, capitals 7, digits 5.8, other letters 5.6, spaces and small
 * punctuation 3, a hyphen 4, anything else 6.
 */
function tickLabelWidth(text: string): number {
  let w = 0
  for (const ch of text) {
    const c = ch.codePointAt(0)!
    w += c >= 0x2e80 ? 10 : c >= 48 && c <= 57 ? 5.8 : c >= 65 && c <= 90 ? 7 : c >= 97 && c <= 122 ? 5.6 : c === 32 || c === 0xa0 || c === 46 || c === 44 || c === 58 || c === 59 || c === 39 ? 3 : c === 45 ? 4 : 6
  }
  return w
}

/**
 * Multi-scale time axis: hierarchical bands that reveal finer ranks as you zoom, marker lanes
 * and a cursor. Wheel zooms around the pointer, drag pans, click sets the cursor. A wheel turn
 * that zooms the axis does not scroll the page; one that leaves the window as it is (no
 * `onWindowChange`, a horizontal turn, a zoom held at `limits`) does.
 * Colours come from CSS variables (`--oc-axis-*`) or unit colours.
 */
export function TimeAxis(props: TimeAxisProps) {
  const {window, width, mapping = {}, language = 'en'} = props
  const bandHeight = props.bandHeight ?? 18, laneHeight = props.laneHeight ?? 14
  const drag = useRef<{x: number; window: TimeWindow; moved: boolean} | null>(null)
  const groups = useMemo(() => (props.scales ?? []).map(index => {
    const visible = visibleChronoBands(index, window, width, {...mapping, minPixels: props.minBandPixels})
    // Bands of each row in their original order, instead of filtering all bands once per row.
    const rows: ChronoBand[][] = visible.ranks.map(() => [])
    for (const band of visible.bands) rows[band.row]?.push(band)
    return {index, ...visible, rows}
  }), [props.scales, window, width, mapping.mode, mapping.knee, mapping.origin, props.minBandPixels])
  // Lanes in order of first appearance, each with its markers in input order.
  const laneMarkers = useMemo(() => {
    const byLane = new Map<string, TimeAxisMarker[]>()
    for (const m of props.markers ?? []) {
      const lane = m.lane ?? ''
      const list = byLane.get(lane)
      if (list) list.push(m)
      else byLane.set(lane, [m])
    }
    return byLane
  }, [props.markers])
  const lanes = useMemo(() => [...laneMarkers.keys()], [laneMarkers])
  const bandRows = groups.reduce((n, g) => n + g.ranks.length, 0)
  const ticksTop = bandRows * bandHeight + lanes.length * laneHeight
  const height = ticksTop + 22
  const x = (bp: number) => timeToUnit(bp, window, mapping) * width
  const ageAt = (px: number) => unitToTime(px / width, window, mapping)
  const ticks = useMemo(() => {
    const count = Math.max(2, Math.floor(width / 110))
    return Array.from({length: count + 1}, (_, i): number => unitToTime(i / count, window, mapping))
  }, [window, width, mapping.mode, mapping.knee, mapping.origin])
  // Tick labels; null where a label would run into its neighbour (long calendar labels, narrow
  // axes). The two end labels are placed first. Widths are estimated for the 10 px text.
  const tickLabels = useMemo(() => {
    const texts = ticks.map(t => formatAxisValue(props.axis, t, language))
    const boxes = texts.map((text, i) => {
      const w = tickLabelWidth(text)
      const at = Math.min(width - 2, Math.max(2, timeToUnit(ticks[i], window, mapping) * width))
      return i === 0 ? [at, at + w] : i === texts.length - 1 ? [at - w, at] : [at - w / 2, at + w / 2]
    })
    const kept = [0]
    for (let i = 1; i < texts.length; i++) {
      const free = () => boxes[i][0] >= boxes[kept[kept.length - 1]][1] + 6
      if (i === texts.length - 1) while (kept.length > 1 && !free()) kept.pop()
      if (free()) kept.push(i)
    }
    return texts.map((text, i) => kept.includes(i) ? text : null)
  }, [ticks, props.axis, language, width, window, mapping.mode, mapping.knee, mapping.origin])

  // React attaches wheel listeners as passive, so preventDefault there cannot keep the page from
  // scrolling; the listener goes on the element itself, reading this render's values.
  const svg = useRef<SVGSVGElement>(null)
  const onWheel = (event: WheelEvent) => {
    if (!props.onWindowChange) return
    const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
    const next = zoomWindow(window, ageAt(event.clientX - rect.left), Math.exp(-event.deltaY * 0.0015), mapping, props.limits)
    if (next.older === window.older && next.younger === window.younger) return
    event.preventDefault()
    props.onWindowChange(next)
  }
  const wheel = useRef(onWheel)
  wheel.current = onWheel
  useEffect(() => {
    const element = svg.current
    if (!element) return
    const listener = (event: WheelEvent) => wheel.current(event)
    element.addEventListener('wheel', listener, {passive: false})
    return () => element.removeEventListener('wheel', listener)
  }, [])
  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {x: event.clientX, window, moved: false}
  }
  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const state = drag.current
    if (!state || !props.onWindowChange) return
    const dx = event.clientX - state.x
    if (Math.abs(dx) > 3) state.moved = true
    if (state.moved) props.onWindowChange(panWindow(state.window, -dx / width, mapping, props.limits))
  }
  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    const state = drag.current
    drag.current = null
    if (state && !state.moved && props.onCursorChange) {
      const rect = event.currentTarget.getBoundingClientRect()
      props.onCursorChange(ageAt(event.clientX - rect.left))
    }
  }

  let row = 0
  return (
    <svg ref={svg} className={props.className} style={{display: 'block', touchAction: 'none', userSelect: 'none', ...props.style}} width={width} height={height}
      role="slider" aria-label={props.ariaLabel ?? 'Time'} aria-valuenow={props.cursor} aria-valuetext={props.cursor === undefined ? undefined : formatAxisValue(props.axis, props.cursor, language)}
      tabIndex={0} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={() => {drag.current = null}}
      onKeyDown={event => {
        if (!props.onWindowChange) return
        if (event.key === 'ArrowLeft') props.onWindowChange(panWindow(window, -0.1, mapping, props.limits))
        else if (event.key === 'ArrowRight') props.onWindowChange(panWindow(window, 0.1, mapping, props.limits))
        else if (event.key === '+' || event.key === '=') props.onWindowChange(zoomWindow(window, props.cursor ?? (window.older + window.younger) / 2, 1.5, mapping, props.limits))
        else if (event.key === '-') props.onWindowChange(zoomWindow(window, props.cursor ?? (window.older + window.younger) / 2, 1 / 1.5, mapping, props.limits))
      }}>
      {groups.map(group => group.ranks.map((rank, r) => {
        const y = (row++) * bandHeight
        return <g key={`${group.index.scale.id}/${rank}`} data-scale={group.index.scale.id} data-rank={rank}>
          {(group.rows[r] ?? []).map(band => {
            const w = Math.max(0, band.end - band.start)
            const name = localized(band.unit.name, language)
            const label = w > name.length * 6.5 + 6 ? name : band.unit.abbreviation && w > band.unit.abbreviation.length * 7 + 4 ? band.unit.abbreviation : ''
            return <g key={band.unit.id}>
              <rect x={band.start} y={y} width={w} height={bandHeight - 1} fill={band.unit.color ?? 'var(--oc-axis-band, #3b4c5a)'} stroke="var(--oc-axis-band-stroke, rgba(0,0,0,.35))" strokeWidth={0.5}><title>{name}</title></rect>
              {label && <text x={band.start + w / 2} y={y + bandHeight / 2} dominantBaseline="central" textAnchor="middle" fontSize={11} fill="var(--oc-axis-band-text, #10161b)" pointerEvents="none">{label}</text>}
            </g>
          })}
        </g>
      }))}
      {lanes.map((lane, i) => {
        const y = bandRows * bandHeight + i * laneHeight
        return <g key={lane || 'markers'} data-lane={lane}>
          {laneMarkers.get(lane)!.filter(m => m.older >= window.younger && m.younger <= window.older).map(m => {
            const a = Math.max(0, x(Math.min(m.older, window.older))), b = Math.min(width, x(Math.max(m.younger, window.younger)))
            const selected = props.selectedMarker === m.id
            return <rect key={m.id} x={a} y={y + 2} width={Math.max(3, b - a)} height={laneHeight - 4} rx={2} fill={m.color ?? 'var(--oc-axis-marker, #e5654b)'}
              stroke={selected ? 'var(--oc-axis-selected, #fff)' : 'none'} strokeWidth={1.5} style={{cursor: props.onMarkerSelect ? 'pointer' : undefined}}
              onPointerDown={event => event.stopPropagation()} onClick={() => props.onMarkerSelect?.(m.id)}><title>{m.label ?? m.id}</title></rect>
          })}
        </g>
      })}
      <line x1={0} x2={width} y1={ticksTop + 0.5} y2={ticksTop + 0.5} stroke="var(--oc-axis-line, #8aa0b0)" />
      {ticks.map((t, i) => <g key={i}>
        <line x1={x(t)} x2={x(t)} y1={ticksTop} y2={ticksTop + 4} stroke="var(--oc-axis-line, #8aa0b0)" />
        {tickLabels[i] !== null && <text x={Math.min(width - 2, Math.max(2, x(t)))} y={ticksTop + 15} fontSize={10} textAnchor={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : 'middle'} fill="var(--oc-axis-text, #c8d3db)">{tickLabels[i]}</text>}
      </g>)}
      {props.cursor !== undefined && props.cursor <= window.older && props.cursor >= window.younger &&
        <line x1={x(props.cursor)} x2={x(props.cursor)} y1={0} y2={height} stroke="var(--oc-axis-cursor, #ffd166)" strokeWidth={2} pointerEvents="none" />}
    </svg>
  )
}
