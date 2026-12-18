// Read-only local ETOPO 2022 60″ source used by the atlas builders. Verify every
// tile actually used, even when the source repository is already checked out.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {createHydroTiles} from '../../src/data/hydroTiles'

export function hydroSource(source:string,maxSpan:number){
  const manifestBytes = readFileSync(resolve(source, 'manifest.json'))
  const sums = new Map(readFileSync(resolve(source, 'SHA256SUMS'), 'utf8').trim().split(/\r?\n/).map(l => {
    const [h, f] = l.trim().split(/\s+/); return [f, h] as const
  }))
  const usedTiles: Record<string, string> = {}
  const tiles = createHydroTiles({
    baseUrl: 'https://local.invalid/', manifest: JSON.parse(manifestBytes.toString('utf8')), maxSpan, attempts: 1,
    fetch: async request => {
      const path = new URL(String(request)).pathname.slice(1)
      if (!/^[0-9]+-[0-9]+\.bin\.gz$/.test(path)) throw new Error('Unexpected tile ' + path)
      const bytes = readFileSync(resolve(source, path))
      const digest = createHash('sha256').update(bytes).digest('hex')
      if (sums.get(path) !== digest) throw new Error('Checksum mismatch ' + path)
      usedTiles[path] = digest
      return new Response(new Uint8Array(bytes))
    },
  })
  return {tiles,manifestBytes,usedTiles}
}
