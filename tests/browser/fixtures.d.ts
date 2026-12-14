// Browser tests load the bundled entries by URL. Use their source contracts before dist exists.
declare module '*/dist/view.js' {
  export const mountViewport: typeof import('../../src/view/viewport').mountViewport
}
declare module '*/dist/content.js' {
  const content: typeof import('../../src/content/index')
  export = content
}
interface Window {
  selected: string[]
  eras: string[]
  release(): void
}
