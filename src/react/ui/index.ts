// `@dajiaohuang/orbcraft/react/ui` (0.27.0): small display components every site wrote for itself — a badge for material
// that comes with a caveat, one shape for loading, empty and error states, and a skeleton. Each is its own export; a site
// pays for the ones it imports. Their look is `@dajiaohuang/orbcraft/styles/components.css` (docs/styles-0270.md).
export {Badge, BADGE_TONES, badgeLabels, claimBadgeTone, type BadgeProps, type BadgeTone} from './Badge'
export {StateMessage, stateLabels, type StateMessageProps, type StateKind} from './StateMessage'
export {Skeleton, type SkeletonProps} from './Skeleton'
// 0.49: the controls of a page that are not of a map, by their ARIA patterns (keyboard, names, focus); the look is
// `@dajiaohuang/orbcraft/styles/kit.css`.
export {Tabs, type TabItem, type TabsProps} from './Tabs'
export {SegmentedControl, type SegmentOption, type SegmentedControlProps} from './Segmented'
export {Disclosure, type DisclosureProps} from './Disclosure'
export {Dialog, type DialogProps} from './Dialog'
