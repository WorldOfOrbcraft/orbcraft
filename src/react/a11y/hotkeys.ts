import {useEffect, useRef} from 'react'

// 0.49 ui: keyboard shortcuts of a page. evo's GlobalSearch, solar's AppShell and homo's App each listened to `keydown`
// on the window for '/' and Ctrl/⌘+K with their own test for "the user is typing" and for an IME composition; this is
// that listener once, with the shortcuts as data so that a help dialog (`ShortcutsHelp`) can list them.

/**
 * A shortcut as written: keys joined by '+', the last one the key itself (`KeyboardEvent.key`, case ignored for
 * letters), the others modifiers: `ctrl`, `alt`, `shift`, `meta`, and `mod` for ⌘ on Apple systems and Ctrl elsewhere.
 * `'/'`, `'?'`, `'mod+k'`, `'shift+ArrowUp'`, `'Escape'`. Space is `'Space'`, plus is `'Plus'`.
 */
export type Hotkey = string

export interface ParsedHotkey {key: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean; mod: boolean}

/** A shortcut's parts. Throws for an empty key. */
export function parseHotkey(hotkey: Hotkey): ParsedHotkey {
  const parts = hotkey.split('+').map(part => part.trim())
  const last = parts.pop()
  // 'shift++' and 'mod++' leave an empty part for the '+' key.
  const key = last === '' && parts.length && parts[parts.length - 1] === '' ? (parts.pop(), '+') : last
  if (!key) throw Error(`hotkey ${JSON.stringify(hotkey)}: no key`)
  const mods = new Set(parts.map(part => part.toLowerCase()))
  for (const mod of mods) if (!['ctrl', 'control', 'alt', 'option', 'shift', 'meta', 'cmd', 'command', 'mod'].includes(mod)) throw Error(`hotkey ${JSON.stringify(hotkey)}: unknown modifier ${mod}`)
  const named = key === 'Space' ? ' ' : key === 'Plus' ? '+' : key
  return {key: named, ctrl: mods.has('ctrl') || mods.has('control'), alt: mods.has('alt') || mods.has('option'), shift: mods.has('shift'), meta: mods.has('meta') || mods.has('cmd') || mods.has('command'), mod: mods.has('mod')}
}

/** Whether the page runs on an Apple system, where `mod` is ⌘ (false without a browser). */
export function isApplePlatform(): boolean {
  if (typeof navigator !== 'object') return false
  const platform = (navigator as Navigator & {userAgentData?: {platform?: string}}).userAgentData?.platform ?? navigator.platform ?? ''
  return /mac|iphone|ipad|ipod/i.test(platform)
}

/**
 * Whether a key event is the shortcut. Letters compare without case. A printable key that needs Shift on some layouts
 * ('?', '/', '+') matches whatever Shift is, unless the shortcut names `shift`; other keys need exactly the modifiers
 * named. `apple` decides `mod` (default `isApplePlatform()`).
 */
export function matchHotkey(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>, hotkey: Hotkey | ParsedHotkey, apple = isApplePlatform()): boolean {
  const want = typeof hotkey === 'string' ? parseHotkey(hotkey) : hotkey
  const ctrl = want.ctrl || (want.mod && !apple), meta = want.meta || (want.mod && apple)
  if (event.ctrlKey !== ctrl || event.metaKey !== meta || event.altKey !== want.alt) return false
  const key = event.key ?? ''
  const symbol = key.length === 1 && key.toLowerCase() === key.toUpperCase()
  if (!(symbol && !want.shift) && event.shiftKey !== want.shift) return false
  return key.length === 1 && want.key.length === 1 ? key.toLowerCase() === want.key.toLowerCase() : key === want.key
}

/** How a shortcut is shown to a reader: `mod+k` is '⌘K' on Apple systems and 'Ctrl+K' elsewhere. */
export function formatHotkey(hotkey: Hotkey, apple = isApplePlatform()): string {
  const want = parseHotkey(hotkey)
  const names: string[] = []
  if (want.ctrl || (want.mod && !apple)) names.push(apple ? '⌃' : 'Ctrl')
  if (want.alt) names.push(apple ? '⌥' : 'Alt')
  if (want.shift) names.push(apple ? '⇧' : 'Shift')
  if (want.meta || (want.mod && apple)) names.push(apple ? '⌘' : 'Meta')
  const key = want.key === ' ' ? 'Space' : want.key.length === 1 ? want.key.toUpperCase() : want.key
  names.push(key)
  return names.join(apple ? '' : '+')
}

/**
 * Whether a key event's target takes text: an input that is typed in, a text area, a select, an element that is
 * `contenteditable` or `role="textbox"`/`combobox`/`searchbox`. A shortcut without a modifier does not fire there.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
  const element = target as Element | null
  if (!element || typeof element.closest !== 'function') return false
  if (element.closest('textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="searchbox"]')) return true
  const input = element.closest('input') as HTMLInputElement | null
  return !!input && !['button', 'checkbox', 'radio', 'range', 'color', 'file', 'image', 'reset', 'submit'].includes(input.type)
}

/** A shortcut of a page. */
export interface HotkeyBinding {
  /** One shortcut or several for the same action (`['/', 'mod+k']`). */
  keys: Hotkey | readonly Hotkey[]
  /** What it does; the event's default is prevented when it returns anything but `false`. */
  handler(event: KeyboardEvent): void | boolean
  /** What it does, in the page's words: the line of `ShortcutsHelp`. */
  description?: string
  /** Also while typing in a field. Default: only shortcuts with Ctrl, Alt or ⌘ fire in a field. */
  inInputs?: boolean
  /** Off without removing it from the list. */
  disabled?: boolean
}

export interface UseHotkeysOptions {
  /** All bindings on. Default true. */
  enabled?: boolean
  /** Where the listener is: default the window. A panel's shortcuts listen on the panel. */
  target?: EventTarget | null
}

/**
 * Listens for the page's shortcuts: each binding's handler runs for the first of its keys that matches, once per key
 * press (repeats of a held key too). Keys pressed while an input method composes text, and plain keys typed in a
 * field (`isTypingTarget`), are left alone. The bindings can change on each render without listening again.
 */
export function useHotkeys(bindings: readonly HotkeyBinding[], options: UseHotkeysOptions = {}): void {
  const latest = useRef(bindings)
  latest.current = bindings
  const {enabled = true, target} = options
  useEffect(() => {
    if (!enabled) return
    const host = target ?? (typeof window === 'object' ? window : null)
    if (!host) return
    const apple = isApplePlatform()
    const listen = (raw: Event) => {
      const event = raw as KeyboardEvent
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented) return
      const typing = isTypingTarget(event.target)
      for (const binding of latest.current) {
        if (binding.disabled) continue
        const keys = typeof binding.keys === 'string' ? [binding.keys] : binding.keys
        const hit = keys.find(key => matchHotkey(event, key, apple))
        if (!hit) continue
        const parsed = parseHotkey(hit)
        if (typing && !binding.inInputs && !(parsed.ctrl || parsed.alt || parsed.meta || parsed.mod)) continue
        if (binding.handler(event) !== false) event.preventDefault()
        return
      }
    }
    host.addEventListener('keydown', listen)
    return () => host.removeEventListener('keydown', listen)
  }, [enabled, target])
}
