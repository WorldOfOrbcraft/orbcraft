import type {ReactNode} from 'react'
import {Link} from './Link'
import {cx} from '../model/shared'

export interface Chip {
  id: string
  label: ReactNode
  /** A count shown after the label. */
  count?: number
  /** A link: the chip is a `Link`. */
  href?: string
  /** For a selectable list (`onSelect`): this chip is on. */
  selected?: boolean
  disabled?: boolean
}
export interface ChipsProps {
  items: readonly Chip[]
  /** Makes the chips buttons with `aria-pressed` (`selected`); called with the chip clicked. A chip with an `href` is a link still. */
  onSelect?(chip: Chip): void
  /** The name of the list (`aria-label`), for a list that is a group of filters. */
  label?: string
  className?: string
}
/**
 * A list of short items: tags of an entry, related entries, filters. Plain text, links (`href`) or toggles (`onSelect`,
 * with `aria-pressed`). The chip-lists of azeroth, warhammer, scp and the templates.
 */
export function Chips({items, onSelect, label, className}: ChipsProps) {
  return <ul className={cx('oc-chips', className)} aria-label={label}>
    {items.map(chip => {
      const body = <>{chip.label}{chip.count !== undefined && <small className="oc-chip-count">{chip.count}</small>}</>
      return <li key={chip.id} className="oc-chip" data-selected={chip.selected ? '' : undefined}>
        {chip.href && !chip.disabled ? <Link to={chip.href}>{body}</Link>
          : onSelect ? <button type="button" aria-pressed={!!chip.selected} disabled={chip.disabled} onClick={() => onSelect(chip)}>{body}</button>
          : <span>{body}</span>}
      </li>
    })}
  </ul>
}
