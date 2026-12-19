import {useId, useRef, useState} from 'react'
import type {ProjectionGroup} from '../../projections/catalog'
import {groupProjectionChoices, projectionGroups} from '../../projections/catalog'
import {cx} from '../cx'
import {SR_ONLY} from '../srOnly'

/** What the picker needs of a choice: `ProjectionChoice` of `./projections/catalog` fits, and a site's own map can be one. */
export interface ProjectionOption {
  id: string
  name: {en: string; zh: string}
  group: ProjectionGroup
  /** Fetches and registers the projection; called before the choice is passed on. */
  load?(): Promise<void>
}
export interface ProjectionSelectLabels {
  /** The name of the picker, and the visible label of the menu. Default 'Projection'. */
  projection: string
  /** Group names; default those of `projectionGroups` in `language`. */
  groups: Partial<Record<ProjectionGroup, string>>
  /** Announced while a choice loads. Default 'Loading…'. */
  loading: string
  /** Announced when a choice cannot be loaded. Default 'The projection could not be loaded.' */
  failed: string
}
const DEFAULT_LABELS = {projection: 'Projection', loading: 'Loading…', failed: 'The projection could not be loaded.'}

export interface ProjectionSelectProps<C extends ProjectionOption> {
  /** The projections the site offers (`[equalEarthChoice, mollweideChoice, ...]` of `./projections/catalog`): the picker holds the loaders of these and no others. */
  choices: readonly C[]
  /** The id of the projection in use. */
  value: string
  /** The choice made, after its module has loaded (`load`). */
  onChange(choice: C): void
  language?: 'en' | 'zh'
  /** 'select' (default): a menu with the choices in groups. 'segments': buttons, for a few maps. */
  variant?: 'select' | 'segments'
  /** Groups in the menu (the groups of `projectionGroups`, empty ones left out). Default true; false is one flat list. */
  grouped?: boolean
  /** Wait for `choice.load()` before `onChange`. Default true. */
  load?: boolean
  /** A choice could not load: the value stays; the menu reads `labels.failed`. */
  onError?(error: unknown, choice: C): void
  labels?: Partial<ProjectionSelectLabels>
  /**
   * 0.28.0: the picker is shown and cannot be changed (a 3D globe that has no flat projection to pick): the menu (or every
   * button) is `disabled`, `data-disabled` is on the root, and a choice that is made anyway is ignored. A load that has
   * begun finishes and is passed on. Default false.
   */
  disabled?: boolean
  /**
   * 0.28.0: the label of the menu is not drawn (a compact toolbar that keeps one row on a phone) but stays for screen
   * readers: the `<label>` is still tied to the menu, so the menu keeps the name `labels.projection`. The 'segments'
   * variant has no visible label to hide (its group is named by `aria-label`). Default false.
   */
  hideLabel?: boolean
  className?: string
}
/**
 * The map projection picker: the site's choices of `./projections/catalog` in groups by what each keeps (area, shape,
 * distance, ...), the wording the site's `labels`, the module of a map fetched when it is chosen. A menu, or
 * buttons for a few maps. arda `.projection-picker`, azeroth `.segments`, warhammer `.map-top`, homo, evo and stellaris.
 */
export function ProjectionSelect<C extends ProjectionOption>({choices, value, onChange, language = 'en', variant = 'select', grouped = true, load = true, onError, labels, disabled = false, hideLabel = false, className}: ProjectionSelectProps<C>) {
  const words = {...DEFAULT_LABELS, ...labels}, id = useId()
  const [busy, setBusy] = useState<string | null>(null), [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const nameOf = (choice: ProjectionOption) => choice.name[language] ?? choice.name.en
  const choose = async (choice: C) => {
    if (disabled || choice.id === value) return
    const turn = ++latest.current
    setFailed(false)
    if (load && choice.load) {
      setBusy(choice.id)
      try {await choice.load()} catch (error) {
        if (turn === latest.current) {setBusy(null); setFailed(true)}
        onError?.(error, choice)
        return
      }
      if (turn !== latest.current) return
      setBusy(null)
    }
    onChange(choice)
  }
  const status = <span role="status" className="oc-projection-status">{busy ? words.loading : failed ? words.failed : ''}</span>
  if (variant === 'segments') return <div className={cx('oc-projection', className)} role="group" aria-label={words.projection} aria-busy={busy !== null} aria-disabled={disabled || undefined} data-disabled={disabled ? '' : undefined} data-variant="segments">
    {choices.map(choice => <button key={choice.id} type="button" aria-pressed={choice.id === value} disabled={disabled} data-loading={busy === choice.id ? '' : undefined} onClick={() => void choose(choice)}>{nameOf(choice)}</button>)}
    {status}
  </div>
  const option = (choice: C) => <option key={choice.id} value={choice.id}>{nameOf(choice)}</option>
  const groupName = (group: ProjectionGroup) => words.groups?.[group] ?? projectionGroups.find(entry => entry.id === group)!.name[language]
  return <div className={cx('oc-projection', className)} aria-busy={busy !== null} data-disabled={disabled ? '' : undefined} data-hide-label={hideLabel ? '' : undefined} data-variant="select">
    <label htmlFor={id} style={hideLabel ? SR_ONLY : undefined}>{words.projection}</label>
    <select id={id} value={value} disabled={disabled} onChange={event => {const choice = choices.find(entry => entry.id === event.currentTarget.value); if (choice) void choose(choice)}}>
      {grouped ? groupProjectionChoices(choices).map(group => <optgroup key={group.group} label={groupName(group.group)}>{group.choices.map(option)}</optgroup>) : choices.map(option)}
    </select>
    {status}
  </div>
}
