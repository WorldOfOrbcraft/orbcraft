import {useEffect, useId, useRef, useState, type ReactNode} from 'react'
import {announce} from '../a11y/announce'
import {useMediaQuery} from '../a11y/motion'
import {cx} from '../cx'

// 0.49 ui: the share link of a page. evo (ExplorerWorkspace, StoryStudio) and solar (platform.ts, PreviewAvailability)
// each copied the address with `navigator.clipboard.writeText`, and evo kept a field to copy by hand when the clipboard
// was refused; this is that, with the system's share sheet where there is one.

/** What a share came to. */
export type ShareOutcome = 'shared' | 'copied' | 'manual' | 'cancelled'

export interface ShareLabels {
  /** The button. Default 'Share link' ('Copy link' when the share sheet is not used). */
  share: string
  copy: string
  /** Announced and shown after the copy. Default 'Link copied'. */
  copied: string
  /** Shown above the field when the clipboard refused. Default 'Copy this link:'. */
  manual: string
}
const DEFAULT_LABELS: ShareLabels = {share: 'Share link', copy: 'Copy link', copied: 'Link copied', manual: 'Copy this link:'}

export interface ShareData {url: string; title?: string; text?: string}

/**
 * Shares a link: the system's share sheet (`navigator.share`) when `native` and the browser has one for it, else the
 * clipboard. Resolves to what happened: 'shared', 'copied', 'cancelled' (the sheet was closed), or 'manual' when
 * neither worked (the caller shows the link to copy by hand).
 */
export async function shareLink(data: ShareData, {native = true}: {native?: boolean} = {}): Promise<ShareOutcome> {
  const nav = typeof navigator === 'object' ? navigator : undefined
  if (native && nav?.share && (!nav.canShare || nav.canShare(data))) {
    try {await nav.share(data); return 'shared'} catch (error) {
      if ((error as Error)?.name === 'AbortError') return 'cancelled'
    }
  }
  try {
    if (!nav?.clipboard?.writeText) return 'manual'
    await nav.clipboard.writeText(data.url)
    return 'copied'
  } catch {return 'manual'}
}

export interface ShareButtonProps {
  /** The link; default the page's address. A function is called at the click (a state that changes: the map's view). */
  url?: string | (() => string)
  title?: string
  text?: string
  /**
   * 'auto' (default): the system's share sheet where the device has one with a coarse pointer (phones), else copy.
   * 'native': the sheet wherever there is one. 'copy': always the clipboard.
   */
  mode?: 'auto' | 'native' | 'copy'
  onShare?(outcome: ShareOutcome, url: string): void
  labels?: Partial<ShareLabels>
  /** How long the "copied" note stays, ms. Default 2000. */
  noteMs?: number
  className?: string
  children?: ReactNode
}

/**
 * A button that shares or copies a link and says so: the note 'Link copied' is shown beside it and read out. When the
 * clipboard is refused it shows the link in a read-only field, selected, to copy by hand.
 */
export function ShareButton({url, title, text, mode = 'auto', onShare, labels, noteMs = 2000, className, children}: ShareButtonProps) {
  const words = {...DEFAULT_LABELS, ...labels}, id = useId()
  const [state, setState] = useState<{outcome: ShareOutcome; url: string} | null>(null)
  const field = useRef<HTMLInputElement>(null)
  const coarse = useMediaQuery('(pointer: coarse)')
  const native = mode === 'native' || (mode === 'auto' && coarse)
  useEffect(() => {
    if (state?.outcome === 'manual') field.current?.select()
    if (state?.outcome !== 'copied') return
    const timer = setTimeout(() => setState(null), noteMs)
    return () => clearTimeout(timer)
  }, [state, noteMs])
  const click = async () => {
    const link = typeof url === 'function' ? url() : url ?? (typeof location === 'object' ? location.href : '')
    const outcome = await shareLink({url: link, title, text}, {native})
    setState({outcome, url: link})
    if (outcome === 'copied') announce(words.copied)
    onShare?.(outcome, link)
  }
  return <span className={cx('oc-share', className)} data-state={state?.outcome}>
    <button type="button" onClick={() => void click()} aria-describedby={state?.outcome === 'manual' ? `${id}-manual` : undefined}>{children ?? (native ? words.share : words.copy)}</button>
    {state?.outcome === 'copied' && <span className="oc-share-note" aria-hidden="true">{words.copied}</span>}
    {state?.outcome === 'manual' && <span className="oc-share-manual">
      <label id={`${id}-manual`} htmlFor={`${id}-field`}>{words.manual}</label>
      <input ref={field} id={`${id}-field`} type="url" readOnly value={state.url} onFocus={event => event.currentTarget.select()} />
    </span>}
  </span>
}
