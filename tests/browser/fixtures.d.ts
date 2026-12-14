// Browser tests load the bundled entries by URL. Use their source contracts before dist exists.
interface Window {
  terrainWork: {renders: number; paints: number}
  selected: string[]
  eras: string[]
  release(): void
}
