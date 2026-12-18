import {useEffect, useRef, useState, type ReactNode} from 'react'
import type {PaleoExplorerOptions} from '../../paleo/explorer'

export interface PaleoButtonProps extends Omit<PaleoExplorerOptions, 'signal'> {
  children: ReactNode
  className?: string
  title?: string
}

/** Defer the globe, geometry readers and exporter until the user asks for a comparison.
 * A map can unmount during the import or while a large grid is being processed. */
export function PaleoButton({children, className, title, ...options}: PaleoButtonProps) {
  const active = useRef<AbortController | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  useEffect(() => () => { active.current?.abort(); active.current = null }, [])

  async function open() {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const {signal} = controller
    setBusy(true)
    setFailed(false)
    try {
      const {openPaleoExplorer} = await import('../../paleo/explorer')
      if (!signal.aborted) await openPaleoExplorer({...options, signal})
    } catch {
      if (!signal.aborted) setFailed(true)
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }
  return <>
    <button type="button" className={className} title={title} aria-haspopup="dialog" aria-busy={busy}
      aria-expanded={busy} onClick={open}>{children}</button>
    {failed && <small role="alert">{options.lang === 'zh' ? '图集未载入，请重试。' : 'Could not open the atlas. Try again.'}</small>}
  </>
}
