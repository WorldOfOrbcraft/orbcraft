import type {Page} from '@playwright/test'
import {freePort} from '../../src/site/ports'
import {createServer, preview, type PreviewServer, type ViteDevServer} from 'vite'

// 0.23.0 lib-interact (docs/interact-0230.md, audit group 19): the one way browser tests start a local server. Every
// server listens on 127.0.0.1 at a free port (`freePort` of ./site: the system's pick, minus the ports browsers refuse), so tests of several agents on one machine do
// not collide, and is closed by the test that opened it (`close`), never by a pattern over processes.

/** What a fixture page needs pre-bundled: React pages and pages of the map entries. */
export const REACT_DEPS = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom/client'] as const
export const MAP_DEPS = ['d3-geo'] as const
export const REACT_MAP_DEPS = [...REACT_DEPS, ...MAP_DEPS] as const

export interface TestServer<S extends ViteDevServer | PreviewServer = ViteDevServer | PreviewServer> {
  server: S
  /** The server's address with a path (or a full URL relative to it). */
  url(path?: string): string
  close(): Promise<void>
}
function wrap<S extends ViteDevServer | PreviewServer>(server: S): TestServer<S> {
  const base = server.resolvedUrls!.local[0]
  return {server, url: (path = '/') => new URL(path, base).href, close: () => server.close()}
}

// Fixtures are read-only snapshots. A recursive watcher here crawls every local data pack and scratch checkout
// on every page, and can reload an unrelated test mid-assertion. Keep Vite transforms and prebundling intact.
/** A Vite dev server over the checkout, without a config file, with `deps` pre-bundled (none: `[]`). */
export async function devServer(deps: readonly string[] = MAP_DEPS): Promise<TestServer<ViteDevServer>> {
  const server = await createServer({configFile: false, publicDir: false,
    optimizeDeps: {noDiscovery: true, include: [...deps]}, server: {watch: null, host: '127.0.0.1', port: await freePort()}})
  await server.listen()
  return wrap(server)
}

/** The demo's Vite dev server (`vite.demo.config.ts`). `publicDir: false` leaves the public directory out. */
export async function demoServer(options: {publicDir?: false} = {}): Promise<TestServer<ViteDevServer>> {
  const server = await createServer({configFile: 'vite.demo.config.ts', ...options, server: {watch: null, host: '127.0.0.1', port: await freePort()}})
  await server.listen()
  return wrap(server)
}

/** A static preview of a built directory (`dist`, `demo-dist`, `public`). */
export async function previewServer(outDir: string): Promise<TestServer<PreviewServer>> {
  return wrap(await preview({configFile: false, build: {outDir}, preview: {host: '127.0.0.1', port: await freePort()}}))
}

/** Records page errors and console errors of a page. */
export function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => message.type() === 'error' && errors.push(message.text()))
  return errors
}

export interface FixturePageOptions {
  /** The module the page loads, from the checkout's root (`/tests/fixtures/camera-view.tsx`). */
  script: string
  /** The page's path on the server. Default: the script's name without its extension. */
  path?: string
  /** Appended to the path (`?model=plane`). */
  search?: string
  /** Pre-bundled dependencies. Default `MAP_DEPS`. */
  deps?: readonly string[]
  /** What goes before the script: default `<div id="host"></div>`. */
  body?: string
  /** The body's style attribute; default none. */
  bodyStyle?: string
}
/**
 * A dev server and a page on it that loads one module: the HTML is answered by the test (`page.route`), so no file is
 * written. Returns the server, the page's URL, the errors the page reported and `close`.
 */
export async function openFixture(page: Page, options: FixturePageOptions): Promise<TestServer<ViteDevServer> & {pageUrl: string; errors: string[]}> {
  const served = await devServer(options.deps ?? MAP_DEPS)
  try {
    const errors = collectErrors(page)
    const name = options.path ?? '/' + options.script.split('/').pop()!.replace(/\.[^.]+$/, '')
    const pageUrl = served.url(name + (options.search ?? ''))
    const style = options.bodyStyle === undefined ? '' : ` style="${options.bodyStyle}"`
    await page.route(pageUrl, route => route.fulfill({contentType: 'text/html', body:
      `<!doctype html><body${style}>${options.body ?? '<div id="host"></div>'}<script type="module" src="${options.script}"></script></body>`}))
    await page.goto(pageUrl)
    return {...served, pageUrl, errors}
  } catch (error) {
    await served.close()
    throw error
  }
}
