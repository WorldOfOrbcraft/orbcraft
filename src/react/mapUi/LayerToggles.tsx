import type {ReactNode} from 'react'
import {cx} from '../model/shared'
import {Swatch, type LegendItem} from './Legend'

export interface LayerToggle {
  id: string
  label: ReactNode
  /** A swatch before the label: the layer's colour, line or point (as a `Legend` item). */
  swatch?: Omit<LegendItem, 'label'>
  disabled?: boolean
  /** A note read with the label and shown as its tooltip: why a layer is off, what it holds. */
  hint?: string
}
export interface LayerTogglesProps {
  layers: readonly LayerToggle[]
  /** Which layers are on, by id; absent means off. */
  values: Readonly<Record<string, boolean>>
  onChange(id: string, on: boolean): void
  /** The heading of the group (a `legend` of the fieldset). */
  title?: ReactNode
  /** The name of the group when there is no visible `title`. */
  label?: string
  className?: string
}
/**
 * A list of check boxes for the layers of a map (`fieldset`): 44 px rows, a swatch where a layer has one, labels the
 * site writes. arda `.layers`, azeroth `.layer-list`, westeros `.toggle`, orions-arm, homo and evo.
 */
export function LayerToggles({layers, values, onChange, title, label, className}: LayerTogglesProps) {
  return <fieldset className={cx('oc-layers', className)} aria-label={title ? undefined : label}>
    {title && <legend>{title}</legend>}
    {layers.map(layer => <label key={layer.id} className="oc-layer" title={layer.hint} data-disabled={layer.disabled ? '' : undefined}>
      <input type="checkbox" checked={!!values[layer.id]} disabled={layer.disabled} onChange={event => onChange(layer.id, event.currentTarget.checked)} />
      {layer.swatch && <Swatch item={layer.swatch} />}
      <span>{layer.label}</span>
    </label>)}
  </fieldset>
}
