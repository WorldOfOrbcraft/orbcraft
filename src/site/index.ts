// The site kit (`@dajiaohuang/orbcraft/site`, since 0.17.0): what every atlas site wrote as its own scripts —
// vercel.json, .vercelignore, precompression, a static server that follows vercel.json, the smoke test, the
// licensing record and content guards — written once, configured by a site.config.mjs and run by `orbcraft-site`.
// Node only; nothing here reaches a browser bundle. See docs/sitekit-0170.md.

export {compileVercelSource, formatVercelJson, HASHED_NAME, IMMUTABLE, lintVercelConfig, matchVercelSource, NO_CACHE, precompressedFolders, implicitRedirect, routeVercel, VERCEL_SCHEMA, vercelSiteConfig,
  type CompiledSource, type LintVercelOptions, type PrecompressedFolder, type SiteIssue, type VercelConfig, type VercelHas, type VercelHeaderRule, type VercelRedirect,
  type VercelRequest, type VercelResponse, type VercelRewrite, type VercelSiteOptions} from './vercel'
export {checkVercelIgnore, ignoredBy, parseIgnore, type IgnoreRule, type VercelIgnoreOptions} from './ignore'
export {CONTENT_TYPES, serveVercel, type ServedSite, type ServeVercelOptions} from './serve'
export {runSmoke, SMOKE_CHECKS, SMOKE_VIEWPORTS, smokeName, type PerfModule, type SmokeCheck, type SmokeOptions, type SmokePage, type SmokePageResult, type SmokeReport,
  type SmokeRoute, type SmokeViewport, type SmokeVisit} from './smoke'
export {checkLicensing, licensingTemplate, type LicensingCheckOptions, type LicensingRecord, type LicensingSource, type RobotsResult} from './licensing'
export {contentGuard, defineSite, forbiddenFields, listOutput, precompressSite, registerSiteChecker, runSiteChecks, SITE_CHECKERS, SITE_PRECOMPRESS_EXTENSIONS,
  siteVercelConfig, unregisterSiteChecker, writeSiteVercelJson, type ContentGuardOptions, type GuardFinding, type SiteChecker, type SiteCheckReport, type SiteConfig,
  type SiteContext} from './checks'
export {extensionPattern, PRECOMPRESS_DATA_EXTENSIONS, PRECOMPRESS_EXTENSIONS, precompressAssets} from '../bundler/precompress'
export {FIRST_SCREEN_BUDGET, htmlFirstScreen, measureFirstScreen, staticImports, type FirstScreenBudget, type FirstScreenFile, type FirstScreenKind, type FirstScreenOptions,
  type FirstScreenReport} from './budget'
export {checkPerfBudgets, measureSite, type PerfBudget, type PerfMeasure, type PerfMeasureModule, type SitePerfOptions} from './perf'
