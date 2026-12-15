import type {ElementType, ReactNode} from 'react'
import {Link} from './Link'
import {cx} from '../model/shared'

export interface EntryCardProps {
  title: ReactNode
  /** The entry's page: the title is a link and the whole card answers a click. */
  href?: string
  /** A line above the title: the kind of entry. */
  eyebrow?: ReactNode
  summary?: ReactNode
  /** Badges beside the title row (a `Badge`, `VerificationMark`, `PlacementBadge`). */
  badges?: ReactNode
  /** Facts below the summary (dates, places). */
  meta?: ReactNode
  /** A picture or map thumbnail before the text. */
  media?: ReactNode
  footer?: ReactNode
  /** The level of the title, 2 to 6. Default 3. */
  headingLevel?: 2 | 3 | 4 | 5 | 6
  /** The element of the card. Default 'article'; a `li` for an item of a list. */
  as?: ElementType
  /** True for a card of one line of text and no summary. */
  compact?: boolean
  className?: string
}
/**
 * The frame of an entry in a list or a result: eyebrow, title (the link), badges, summary, meta and footer in slots, so a
 * site fills them with what it knows. The stretched title link makes the whole card a link; links inside the card stay
 * links of their own. warhammer's `EntryRow`, stellaris's `EntryCard`, azeroth's `feature-card`.
 */
export function EntryCard({title, href, eyebrow, summary, badges, meta, media, footer, headingLevel = 3, as: Tag = 'article', compact, className}: EntryCardProps) {
  const Heading = `h${headingLevel}` as 'h3'
  return <Tag className={cx('oc-entry-card', className)} data-compact={compact ? '' : undefined} data-linked={href ? '' : undefined}>
    {media && <div className="oc-entry-media">{media}</div>}
    <div className="oc-entry-body">
      {eyebrow && <p className="oc-entry-eyebrow">{eyebrow}</p>}
      <Heading className="oc-entry-title">{href ? <Link to={href}>{title}</Link> : title}{badges && <span className="oc-entry-badges">{badges}</span>}</Heading>
      {summary && !compact && <p className="oc-entry-summary">{summary}</p>}
      {meta && <div className="oc-entry-meta">{meta}</div>}
      {footer && <div className="oc-entry-footer">{footer}</div>}
    </div>
  </Tag>
}
