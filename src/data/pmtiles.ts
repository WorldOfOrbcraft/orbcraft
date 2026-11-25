export function pmtilesSource(url: string) {
  const archive = import('pmtiles').then(({PMTiles}) => new PMTiles(url))
  return {id: url, async read(z: number, x: number, y: number, signal?: AbortSignal) {const tile = await (await archive).getZxy(z, x, y, signal); return tile ? {data: tile.data, cacheControl: tile.cacheControl, expires: tile.expires} : null}, header: async () => (await archive).getHeader()}
}
