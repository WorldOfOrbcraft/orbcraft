import {useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject} from 'react'

// 0.49 ui: the one walk of a container's focusable controls, the Tab trap of a modal and the arrow keys of a group of
// controls. The map toolbar, the drawer, the dialog, the tabs and the segmented control use these; they were copies in
// solar's CommandPalette and FirstRunGuide, evo's GlobalSearch and the drawer of `./react/map-ui`.

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [contenteditable]:not([contenteditable="false"]), [tabindex]:not([tabindex="-1"])'

/** The controls of a container that Tab or an arrow key can move to, in document order: shown, enabled, not `inert`. */
export function focusableElements(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)]
    .filter(element => !element.hidden && element.tabIndex >= 0 && !element.closest('[inert]') && element.getClientRects().length > 0)
}

/**
 * Keeps Tab and Shift+Tab inside `root` (a modal): from the last control to the first and back. Returns true when it
 * moved the focus (the event's default is then prevented). With no control inside, the focus stays on `root`.
 */
export function trapTabKey(event: KeyboardEvent | ReactKeyboardEvent, root: HTMLElement): boolean {
  if (event.key !== 'Tab') return false
  const items = focusableElements(root)
  if (!items.length) {event.preventDefault(); root.focus(); return true}
  const first = items[0], last = items[items.length - 1], at = root.ownerDocument.activeElement
  if (event.shiftKey && (at === first || at === root || !root.contains(at))) {event.preventDefault(); last.focus(); return true}
  if (!event.shiftKey && (at === last || !root.contains(at))) {event.preventDefault(); first.focus(); return true}
  return false
}

export interface FocusTrapOptions {
  /** The trap is on (a modal that is open). Default true. */
  active?: boolean
  /**
   * What takes the focus when the trap starts: a selector inside the root, an element, or 'root' (the container itself,
   * which needs `tabIndex={-1}`). Default: the first element with `autofocus` / `data-autofocus`, else the root.
   */
  initialFocus?: string | HTMLElement | 'root' | null
  /** Give the focus back to the element that had it before, when the trap ends. Default true. */
  restoreFocus?: boolean
  /** Called for Escape inside the root (the trap does not close anything itself). */
  onEscape?(event: KeyboardEvent): void
  /** Keep Tab inside the root. Default true; false only moves and restores the focus (a non-modal panel). */
  trapTab?: boolean
}

/**
 * The focus of a modal: while `active`, the focus moves into `ref`, Tab cycles inside it and Escape calls `onEscape`;
 * when it ends the focus returns to where it was (if that element is still in the page). The listener is on the
 * document in the capture phase, so a key handled by a control inside still reaches it first only for Escape.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, options: FocusTrapOptions = {}): void {
  const {active = true, restoreFocus = true, trapTab = true} = options
  const latest = useRef(options)
  latest.current = options
  useEffect(() => {
    const root = ref.current
    if (!active || !root) return
    const before = root.ownerDocument.activeElement as HTMLElement | null
    const want = latest.current.initialFocus
    const target = want === 'root' ? root
      : typeof want === 'string' ? root.querySelector<HTMLElement>(want)
      : want instanceof HTMLElement ? want
      : root.querySelector<HTMLElement>('[autofocus], [data-autofocus]')
    if (!root.contains(root.ownerDocument.activeElement)) (target ?? root).focus({preventScroll: true})
    const keys = (event: KeyboardEvent) => {
      if (!root.isConnected) return
      if (event.key === 'Escape' && latest.current.onEscape && (root.contains(event.target as Node) || event.target === root.ownerDocument.body)) {
        latest.current.onEscape(event)
        return
      }
      if (trapTab) trapTabKey(event, root)
    }
    const doc = root.ownerDocument
    doc.addEventListener('keydown', keys, true)
    return () => {
      doc.removeEventListener('keydown', keys, true)
      if (restoreFocus && before && before.isConnected && typeof before.focus === 'function') before.focus({preventScroll: true})
    }
  }, [active, ref, restoreFocus, trapTab])
}

/** The direction keys of a group: which keys move forward and back. */
export type RovingOrientation = 'horizontal' | 'vertical' | 'both'

/**
 * The index the arrow keys, Home and End move to in a group of `count` items from `current` (-1: none), or null for
 * another key. 'horizontal' reads Left/Right (reversed in a right-to-left page with `rtl`), 'vertical' Up/Down, 'both'
 * all four. `loop` (default true) wraps at the ends.
 */
export function rovingIndex(key: string, current: number, count: number, {orientation = 'horizontal', loop = true, rtl = false}: {orientation?: RovingOrientation; loop?: boolean; rtl?: boolean} = {}): number | null {
  if (count <= 0) return null
  const horizontal = orientation !== 'vertical', vertical = orientation !== 'horizontal'
  let step = 0
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  if (horizontal && key === 'ArrowRight') step = rtl ? -1 : 1
  else if (horizontal && key === 'ArrowLeft') step = rtl ? 1 : -1
  else if (vertical && key === 'ArrowDown') step = 1
  else if (vertical && key === 'ArrowUp') step = -1
  else return null
  const from = current < 0 ? (step > 0 ? -1 : count) : current
  const next = from + step
  if (next < 0) return loop ? count - 1 : 0
  if (next >= count) return loop ? 0 : count - 1
  return next
}

/**
 * Moves the focus between the focusable controls of `root` with the arrow keys of `orientation`, Home and End (a
 * toolbar, a group of buttons). Returns the element focused, or null when the key is not one of these.
 */
export function moveFocusByKey(event: KeyboardEvent | ReactKeyboardEvent, root: HTMLElement, options: {orientation?: RovingOrientation; loop?: boolean; items?: HTMLElement[]} = {}): HTMLElement | null {
  const items = options.items ?? focusableElements(root)
  if (items.length < 2) return null
  const rtl = root.ownerDocument.defaultView?.getComputedStyle(root).direction === 'rtl'
  const at = items.indexOf(root.ownerDocument.activeElement as HTMLElement)
  const to = rovingIndex(event.key, at, items.length, {orientation: options.orientation, loop: options.loop, rtl})
  if (to === null) return null
  event.preventDefault()
  items[to].focus()
  return items[to]
}
