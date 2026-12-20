// The site kit (`@dajiaohuang/orbcraft/site`, since 0.17.0): what every atlas site wrote as its own scripts —
// vercel.json, .vercelignore, precompression, a static server that follows vercel.json, the smoke test, the
// licensing record and content guards — written once, configured by a site.config.mjs and run by `orbcraft-site`.
// Node only; nothing here reaches a browser bundle. See docs/sitekit-0170.md.

export {compileVercelSource, dataFolders, formatVercelJson, HASHED_NAME, IMMUTABLE, lintVercelConfig, matchVercelSource, NO_CACHE, precompressedFolders, precompressState, brotliFolders, type PrecompressState, implicitRedirect, routeVercel, VERCEL_SCHEMA, vercelSiteConfig,
  type CompiledSource, type DataFolder, type LintVercelOptions, type PrecompressedFolder, type SiteIssue, type VercelConfig, type VercelHas, type VercelHeaderRule, type VercelRedirect,
  type VercelRequest, type VercelResponse, type VercelRewrite, type VercelSiteOptions} from './vercel'
export {buildInputs, checkVercelIgnore, ignoredBy, parseIgnore, type BuildInput, type IgnoreRule, type VercelIgnoreOptions} from './ignore'
export {COMPRESSIBLE_TYPES, CONTENT_TYPES, contentTypeOf, serveSite, storedAs, serveStatic, serveVercel, staticRouter, vercelRouter, type ServedSite, type ServeSiteOptions, type ServeStaticOptions, type ServeVercelOptions, type OnTheFlyCompression, type ServeCommonOptions, type ServeEncoding, type SiteRequest, type SiteRoute,
  type SiteRouter, type StaticRouterOptions} from './serve'
export {freePort, isUnsafePort, parseExcludedPortRanges, portProblem, reservedPortRanges, setReservedPortRanges, UNSAFE_PORTS, type FreePortOptions, type PortRange} from './ports'
// 0.33: settledScreenshot and SmokeSettle too, for a site's own checks and flows that take screenshots.
export {runSmoke, settledScreenshot, SMOKE_CHECKS, SMOKE_VIEWPORTS, smokeName, type PerfModule, type SmokeBaseline, type SmokeCheck, type SmokeOptions, type SmokeBrowser, type SmokePage, type SmokePageResult, type SmokeReport,
  type SmokeRoute, type SmokeSettle, type SmokeShot, type SmokeViewport, type SmokeVisit} from './smoke'
export {expectNow, resolveTarget, runSmokeSteps, stepName, unmetExpectation, type FlowLocator, type FlowPage, type SmokeExpectation, type SmokeStep, type SmokeStepResult, type SmokeTarget} from './flow'
export {baselineProblem, compareImages, compareWithBaseline, decodePng, diffImage, encodePng, type BaselineCompareOptions, type BaselineResult, type BaselineStatus, type ImageDiff,
  type ImageDiffOptions, type RgbaImage} from './baseline'
export {mapInteraction, type MapInteractionContext, type MapInteractionOptions} from './interact'
export {checkNamesOnly, NAMES_ONLY_FIELDS, namesOnlyAudit, type NamesOnlyOptions} from './names'
export {checkLicensing, licensingTemplate, type LicensingCheckOptions, type LicensingRecord, type LicensingSource, type RobotsResult} from './licensing'
export {contentGuard, defineSite, forbiddenFields, listOutput, precompressSite, registerSiteChecker, runSiteChecks, SITE_CHECKERS, SITE_PRECOMPRESS_EXTENSIONS,
  siteContext, siteServeConfig, siteVercelConfig, unregisterSiteChecker, uploadSize, writeSiteVercelJson, type ContentGuardOptions, type GuardFinding, type SiteChecker, type SiteCheckReport, type SiteConfig,
  type SiteContext} from './checks'
export {extensionPattern, PRECOMPRESS_DATA_EXTENSIONS, PRECOMPRESS_EXTENSIONS, precompressAssets} from '../bundler/precompress'
export {FIRST_SCREEN_BUDGET, htmlFirstScreen, measureFirstScreen, staticImports, type FirstScreenBudget, type FirstScreenFile, type FirstScreenKind, type FirstScreenOptions,
  type FirstScreenReport} from './budget'
export {findSiteConfig, loadSiteConfig, siteConfigFiles, siteOutputDir} from './config'
export {checkPerfBudgets, measureSite, type InteractionMeasure, type PerfInteractions, type PerfBudget, type PerfMeasure, type PerfMeasureModule, type SitePerfOptions} from './perf'
export {measureLighthouse, type LighthouseFunction, type LighthouseOptions, type LighthouseResult, type LighthouseRow} from './lighthouse'
// 0.49: accessibility smoke checks (also SMOKE_CHECKS.a11y / contrast / keyboard) and the audit of a page.
export {a11yCheck, auditPage, contrastCheck, keyboardCheck, type A11yCheckOptions, type KeyboardCheckOptions} from './a11y'
export type {A11yAuditOptions, A11yFinding, A11yImpact, A11yReport} from '../react/a11y/audit'
