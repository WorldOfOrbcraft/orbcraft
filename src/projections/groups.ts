// The groups of a projection menu and a list of choices sorted into them (0.37.0: apart from `./choice`, whose
// `projectionGroupOf` every choice calls, so that a menu in a later chunk does not bring these to a map route that
// names its choices).
import type {ProjectionLabel} from '../core/projectionNames'
import type {ProjectionGroup} from './choice'

/** The groups in menu order, each with its name in English and Chinese. */
export const projectionGroups: readonly {id: ProjectionGroup; name: ProjectionLabel}[] = [
  {id: 'equal-area', name: {en: 'Equal-area', zh: '等积'}},
  {id: 'compromise', name: {en: 'Compromise', zh: '折中'}},
  {id: 'conformal', name: {en: 'Conformal', zh: '等角'}},
  {id: 'equidistant', name: {en: 'Equidistant', zh: '等距'}},
  {id: 'azimuthal', name: {en: 'Azimuthal and globe', zh: '方位与球面'}},
  {id: 'interrupted', name: {en: 'Interrupted', zh: '断裂'}},
  {id: 'other', name: {en: 'Other', zh: '其他'}},
]

/** The choices of a list in their groups, in the order of `projectionGroups`, empty groups left out; the list's order kept within each. */
export function groupProjectionChoices<C extends {group: ProjectionGroup}>(choices: readonly C[]): {group: ProjectionGroup; name: ProjectionLabel; choices: C[]}[] {
  return projectionGroups.map(group => ({group: group.id, name: group.name, choices: choices.filter(entry => entry.group === group.id)})).filter(group => group.choices.length > 0)
}
