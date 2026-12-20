import {useMemo, useState} from 'react'
import {formatHotkey, isApplePlatform, useHotkeys, type HotkeyBinding} from '../a11y/hotkeys'
import {Dialog} from '../ui/Dialog'

export interface KeyboardShortcutsLabels {
  /** The dialog's title. Default 'Keyboard shortcuts'. */
  title: string
  close: string
  /** The line of the help key itself. Default 'Show keyboard shortcuts'. */
  help: string
  /** Between two keys of the same action. Default 'or'. */
  or: string
}
const DEFAULT_LABELS: KeyboardShortcutsLabels = {title: 'Keyboard shortcuts', close: 'Close', help: 'Show keyboard shortcuts', or: 'or'}

export interface KeyboardShortcutsProps {
  /** The page's shortcuts; those with a `description` are listed in the help. */
  bindings: readonly HotkeyBinding[]
  /** The key that opens the list. Default '?'; null: no help dialog (the bindings still work). */
  helpKey?: string | null
  /** The help is open (controlled), for a button of the page that opens it. */
  open?: boolean
  onOpenChange?(open: boolean): void
  enabled?: boolean
  labels?: Partial<KeyboardShortcutsLabels>
}

/**
 * The page's keyboard shortcuts (`useHotkeys`) and the dialog that lists them, opened by '?' (WCAG 2.1.4: every
 * shortcut of one character is listed, and works only where nothing is typed). evo `GlobalSearch` and solar
 * `AppShell` ('/' and Ctrl/⌘+K for search), homo `App` ('/' and Escape).
 */
export function KeyboardShortcuts({bindings, helpKey = '?', open, onOpenChange, enabled = true, labels}: KeyboardShortcutsProps) {
  const words = {...DEFAULT_LABELS, ...labels}
  const [inner, setInner] = useState(false)
  const shown = open ?? inner
  const set = (next: boolean) => {setInner(next); onOpenChange?.(next)}
  const all = useMemo<HotkeyBinding[]>(() => helpKey ? [...bindings, {keys: helpKey, description: words.help, handler: () => set(!shown)}] : [...bindings],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bindings, helpKey, words.help, shown])
  useHotkeys(all, {enabled: enabled && !shown})
  if (!helpKey && open === undefined) return null
  const apple = isApplePlatform()
  return <Dialog open={shown} onClose={() => set(false)} title={words.title} closeLabel={words.close} className="oc-shortcuts">
    <dl className="oc-shortcuts-list">
      {all.filter(binding => binding.description && !binding.disabled).map((binding, index) => {
        const keys = typeof binding.keys === 'string' ? [binding.keys] : binding.keys
        return <div key={index} className="oc-shortcut">
          <dt>{keys.map((key, i) => <span key={key}>{i > 0 && <span className="oc-shortcut-or"> {words.or} </span>}<kbd>{formatHotkey(key, apple)}</kbd></span>)}</dt>
          <dd>{binding.description}</dd>
        </div>
      })}
    </dl>
  </Dialog>
}
