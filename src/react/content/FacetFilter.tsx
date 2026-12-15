import type {CSSProperties} from 'react'
import {facetOptions, type FacetOptionsOptions, type FacetSelection, type SearchFacets} from '../../content/searchFacets'
import type {LocalizedText} from '../../content/types'
import {cx} from '../model/shared'

export interface FacetFilterProps extends Omit<FacetOptionsOptions, 'language'> {
  /** The table `searchFacetsOf` built (`parseSearchFacets` of the JSON the search page loaded). */
  facets: SearchFacets
  /** Wanted values by facet, as `facetFilter` takes them. */
  selection: FacetSelection
  /** The selection after a box was ticked or cleared (a new object; the one given is not changed). */
  onChange(selection: FacetSelection): void
  language?: keyof LocalizedText
  /** Headings of the facets; default the facet's name. */
  headings?: Readonly<Record<string, string>>
  className?: string
  style?: CSSProperties
}
/**
 * Search filters over a facet table (0.26.0): a group of check boxes for each facet — claim nature, placement basis,
 * name verification, … — with the words of `facetOptions` and a count beside each. Any ticked value of a group
 * matches ("or"), every group with a tick must match ("and"): what `facetFilter` does with the selection.
 */
export function FacetFilter({facets, selection, onChange, language = 'en', headings, className, style, ...options}: FacetFilterProps) {
  const choices = facetOptions(facets, {...options, language})
  const groups = [...new Set(choices.map(choice => choice.facet))]
  const toggle = (facet: string, value: string, on: boolean) => {
    const now = (selection[facet] ?? []).filter(v => v !== value)
    onChange({...selection, [facet]: on ? [...now, value] : now})
  }
  return <div className={cx('oc-facet-filter', className)} style={style}>
    {groups.map(facet => <fieldset key={facet} data-facet={facet}>
      <legend>{headings?.[facet] ?? facet}</legend>
      {choices.filter(choice => choice.facet === facet).map(choice => <label key={choice.value} className="oc-facet-option">
        <input type="checkbox" checked={(selection[facet] ?? []).includes(choice.value)} onChange={event => toggle(facet, choice.value, event.currentTarget.checked)} />
        {' '}{choice.label} <small>({choice.count})</small>
      </label>)}
    </fieldset>)}
  </div>
}
