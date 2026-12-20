import {useId, useRef, type KeyboardEvent, type ReactNode} from 'react'
import {rovingIndex} from '../a11y/focus'
import {cx} from '../cx'

export interface SegmentOption {
  id: string
  label: ReactNode
  disabled?: boolean
  /** A longer explanation (the tooltip, and the description read with the option). */
  hint?: string
}
export interface SegmentedControlProps {
  options: readonly SegmentOption[]
  value: string
  onChange(id: string): void
  /** The name of the group (required: the choice needs a name). */
  label: string
  /** Show the name above the buttons. Default false (read out only). */
  showLabel?: boolean
  className?: string
}

/**
 * One choice of a few, as a row of buttons: a `radiogroup` of `radio`s, one in the tab order, the arrow keys move
 * and choose. For a choice that changes a view (which map, which plane, which era) rather than shows a panel: what
 * glorantha `MapPage` / `PlanesPage` `.frames`, lands-between `.planes` and warhammer `ChroniclePage` drew as tabs.
 */
export function SegmentedControl({options, value, onChange, label, showLabel = false, className}: SegmentedControlProps) {
  const id = useId(), group = useRef<HTMLDivElement>(null)
  const enabled = options.filter(option => !option.disabled)
  const current = enabled.some(option => option.id === value) ? value : enabled[0]?.id
  const keys = (event: KeyboardEvent<HTMLButtonElement>) => {
    const at = enabled.findIndex(option => option.id === value)
    const rtl = !!group.current && getComputedStyle(group.current).direction === 'rtl'
    const to = rovingIndex(event.key, at, enabled.length, {orientation: 'both', rtl})
    if (to === null) return
    event.preventDefault()
    const next = enabled[to]
    group.current?.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus()
    onChange(next.id)
  }
  return <div className={cx('oc-segmented', className)}>
    {showLabel && <span id={`${id}-label`} className="oc-segmented-label">{label}</span>}
    <div ref={group} role="radiogroup" aria-label={showLabel ? undefined : label} aria-labelledby={showLabel ? `${id}-label` : undefined} className="oc-segments">
      {options.map(option => <button key={option.id} type="button" role="radio" data-id={option.id} aria-checked={option.id === value} tabIndex={option.id === current ? 0 : -1}
        disabled={option.disabled} title={option.hint} aria-describedby={option.hint ? `${id}-hint-${option.id}` : undefined}
        onClick={() => option.id !== value && onChange(option.id)} onKeyDown={keys}>
        {option.label}{option.hint && <span id={`${id}-hint-${option.id}`} hidden>{option.hint}</span>}
      </button>)}
    </div>
  </div>
}
