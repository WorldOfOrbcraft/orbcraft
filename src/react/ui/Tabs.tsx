import {useId, useRef, useState, type KeyboardEvent, type ReactNode} from 'react'
import {rovingIndex} from '../a11y/focus'
import {cx} from '../cx'

export interface TabItem {
  id: string
  label: ReactNode
  /** The panel of the tab. Leave it out and give `controls` when the panel is elsewhere in the page (the map). */
  panel?: ReactNode
  /** The `id` of a panel outside the component that this tab shows (`aria-controls`). */
  controls?: string
  disabled?: boolean
}

export interface TabsProps {
  items: readonly TabItem[]
  /** The tab shown (controlled). */
  value?: string
  /** The tab shown first (uncontrolled). Default the first enabled one. */
  defaultValue?: string
  onChange?(id: string): void
  /** The name of the list of tabs. */
  label?: string
  /**
   * 'automatic' (default): an arrow key shows the tab it moves to. 'manual': it only moves the focus, and Enter or
   * Space shows the tab (for panels that are slow to draw).
   */
  activation?: 'automatic' | 'manual'
  orientation?: 'horizontal' | 'vertical'
  /** Keep the panels of the tabs not shown in the page (hidden). Default false: only the shown panel is drawn. */
  keepMounted?: boolean
  className?: string
}

/**
 * Tabs by the ARIA pattern: a `tablist` of `tab` buttons (one in the tab order, the arrow keys, Home and End move
 * between them) and `tabpanel`s named by their tab. Panels are the items' `panel`, or a panel of the page named by
 * `controls`. glorantha, lands-between and warhammer wrote a `role="tablist"` of buttons with no panel;
 * orions-arm `App` and solar `BodyInspector` the full pattern.
 */
export function Tabs({items, value, defaultValue, onChange, label, activation = 'automatic', orientation = 'horizontal', keepMounted = false, className}: TabsProps) {
  const id = useId()
  const firstEnabled = items.find(item => !item.disabled)?.id
  const [inner, setInner] = useState(defaultValue ?? firstEnabled)
  const shown = value ?? inner ?? firstEnabled
  const list = useRef<HTMLDivElement>(null)
  const show = (next: string) => {setInner(next); if (next !== shown) onChange?.(next)}
  const keys = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (activation === 'manual' && (event.key === 'Enter' || event.key === ' ')) {event.preventDefault(); show(items[index].id); return}
    const enabled = items.map((item, i) => ({item, i})).filter(entry => !entry.item.disabled)
    const at = enabled.findIndex(entry => entry.i === index)
    const rtl = !!list.current && getComputedStyle(list.current).direction === 'rtl'
    const to = rovingIndex(event.key, at, enabled.length, {orientation, rtl})
    if (to === null) return
    event.preventDefault()
    const target = enabled[to]
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target.i]?.focus()
    if (activation === 'automatic') show(target.item.id)
  }
  const panelId = (item: TabItem) => item.controls ?? `${id}-panel-${item.id}`
  return <div className={cx('oc-tabs', className)} data-orientation={orientation}>
    <div ref={list} role="tablist" aria-label={label} aria-orientation={orientation} className="oc-tablist">
      {items.map((item, index) => {
        const selected = item.id === shown
        return <button key={item.id} type="button" role="tab" id={`${id}-tab-${item.id}`} aria-selected={selected} aria-controls={item.controls || (item.panel !== undefined && (selected || keepMounted)) ? panelId(item) : undefined}
          tabIndex={selected ? 0 : -1} disabled={item.disabled} onClick={() => show(item.id)} onKeyDown={event => keys(event, index)}>{item.label}</button>
      })}
    </div>
    {items.filter(item => item.panel !== undefined && !item.controls).map(item => {
      const selected = item.id === shown
      if (!selected && !keepMounted) return null
      return <div key={item.id} role="tabpanel" id={panelId(item)} aria-labelledby={`${id}-tab-${item.id}`} tabIndex={0} hidden={!selected} className="oc-tabpanel">{item.panel}</div>
    })}
  </div>
}
