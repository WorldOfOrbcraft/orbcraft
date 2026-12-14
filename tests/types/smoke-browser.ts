import type {Browser, Page} from 'playwright-core'
import type {SmokeBrowser, SmokePage} from '../../src/site/smoke'

// A real Playwright session must satisfy the structural contracts used by site checks.
type Compatible<Contract, Implementation extends Contract> = Implementation
export type BrowserContract = Compatible<SmokeBrowser, Browser>
export type PageContract = Compatible<SmokePage, Page>
