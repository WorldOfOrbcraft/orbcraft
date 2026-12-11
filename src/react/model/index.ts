// `@dajiaohuang/orbcraft/react/model` (0.18.0): React components for the provenance, time and nesting fields of the
// content model (`/content/model`): placement badges, citation locators, name verification marks, names-only entry
// cards, relative and ordinal times, and nesting diagrams. Each component is its own export; a site pays for the ones
// it imports. No styles beyond layout: every component carries `oc-*` classes and `data-*` attributes to style by.
//
// Extension points: placement bases and locator kinds from a profile (`registry`), glyphs and labels by id, locator
// formatters by kind (`format`), and render props for claims, refs and cells.
export {PlacementBadge, PlacementLegend, placementBases, PLACEMENT_GLYPHS, type PlacementBadgeProps, type PlacementLegendProps} from './Placement'
export {LocatorCite, locatorCheckLabels, type LocatorCiteProps, type LocatorFormatter} from './Locator'
export {VerificationMark, verificationLabels, VERIFICATION_GLYPHS, type VerificationMarkProps} from './Verification'
export {NameCard, nameCardLabels, type NameCardProps} from './NameCard'
export {TimeText, EraList, type TimeTextProps, type EraListProps} from './Time'
export {NestingDiagram, type NestingDiagramProps} from './NestingDiagram'
export {SR_ONLY} from './shared'
