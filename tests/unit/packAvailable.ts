import {existsSync} from 'node:fs'
import {resolve} from 'node:path'

// Published datasets live outside the source archive. Never fabricate observations.
// In the pack validation job, missing inputs must fail instead of skipping.
export function packAvailable(relative: string) {
  const present = existsSync(resolve(import.meta.dir, '../../public/packs', relative))
  if (!present && process.env.ORBCRAFT_REQUIRE_PACKS === '1') throw new Error('Missing pack input: ' + relative)
  return present
}
