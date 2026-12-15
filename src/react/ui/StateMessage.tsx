import type {CSSProperties, ReactNode} from 'react'
import type {LocalizedText} from '../../content/types'
import {cx} from '../cx'

export type StateKind = 'loading' | 'empty' | 'error'

/** The words of a message that is given no children, in English and Chinese. */
export const stateLabels: Record<StateKind, LocalizedText> = {
  loading: {en: 'Loading…', zh: '加载中…'},
  empty: {en: 'Nothing here yet.', zh: '这里还没有内容。'},
  error: {en: 'Something went wrong.', zh: '出错了。'},
}

export interface StateMessageProps {
  kind: StateKind
  /** The words; default those of `stateLabels` in `language`. */
  children?: ReactNode
  language?: keyof LocalizedText
  /** A button or link under the words (retry, clear the filter, go back). */
  action?: ReactNode
  className?: string
  style?: CSSProperties
}

/**
 * A loading, empty or error state in one shape (0.27.0): `<div class="oc-state" data-kind>`. Loading is a polite status
 * (`aria-busy`), an error an alert; empty is plain text. Put a `Skeleton` in `children` for a loading panel that keeps its
 * shape.
 */
export function StateMessage({kind, children, language = 'en', action, className, style}: StateMessageProps) {
  const words = children ?? stateLabels[kind][language] ?? stateLabels[kind].en
  return <div className={cx('oc-state', className)} data-kind={kind} role={kind === 'error' ? 'alert' : kind === 'loading' ? 'status' : undefined}
    aria-busy={kind === 'loading' || undefined} style={style}>
    <div className="oc-state-body">{words}</div>
    {action !== undefined && action !== null && <div className="oc-state-action">{action}</div>}
  </div>
}
