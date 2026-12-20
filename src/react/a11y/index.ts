// `@dajiaohuang/orbcraft/react/a11y` (0.49): what the components of the shell, the map controls and the display set
// share for keyboard and screen-reader use, as one module a site's own components can use too: the focus of a modal
// (`useFocusTrap`), the arrow keys of a group (`rovingIndex`, `moveFocusByKey`), the page's shortcuts (`useHotkeys`),
// the reduced-motion preference, a live region (`announce`), text for readers only, and an audit of a rendered page by
// WCAG 2.2 AA rules (`auditA11y`, with the contrast functions it uses). Each is its own export; nothing here has a look.
export {focusableElements, trapTabKey, useFocusTrap, rovingIndex, moveFocusByKey, type FocusTrapOptions, type RovingOrientation} from './focus'
export {formatHotkey, isApplePlatform, isTypingTarget, matchHotkey, parseHotkey, useHotkeys, type Hotkey, type HotkeyBinding, type ParsedHotkey, type UseHotkeysOptions} from './hotkeys'
export {matchesMedia, prefersReducedMotion, REDUCED_MOTION_QUERY, useMediaQuery, usePrefersReducedMotion} from './motion'
export {announce, VisuallyHidden, type VisuallyHiddenProps} from './announce'
export {A11Y_RULES, a11yAuditSource, auditA11y, compositeColor, contrastRatio, parseColor, relativeLuminance, type A11yAuditOptions, type A11yFinding, type A11yImpact, type A11yReport, type Rgba} from './audit'
