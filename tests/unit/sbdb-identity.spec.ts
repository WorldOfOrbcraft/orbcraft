import {packAvailable} from './packAvailable'
const hasPack = packAvailable('solar/sbdb/identity.json')
import {describe, expect, test} from 'bun:test'
import {createHash} from 'node:crypto'
import {existsSync, readdirSync, readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {join} from 'node:path'

// The legacy JPL SBDB snapshot (public/packs/solar/sbdb) once answered Solar NAIF 953031823 (1998 WW31) and
// 953092511 (2001 QW322) with 31823 Viete and 92511 (2000 NK20). docs/sbdb-identity.md has the cause and the repair.
const root = new URL('../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const pack = join(root, 'public/packs/solar/sbdb')
const read = (path: string) => readFileSync(join(pack, path))
const json = (path: string) => JSON.parse(read(path).toString('utf8'))
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex')

interface Row { name: string, naifId: number, solarId: string, url: string, designation: string, raw: string, retrievedAt: string, jpl: {des: string, spkid: string, fullname: string, kind: string}, parameters: {name: string, value: string | null}[] }
const catalog = (hasPack ? json('catalog.json') : undefined) as {count: number, bodies: Row[]}
const identity = (hasPack ? json('identity.json') : undefined) as {
  crosswalk: Record<string, {solarId: string, name: string, designation: string, sbdbSpkId: number, evidence: string, evidenceSha256: string}>
  labelConflicts: {naifId: number, registryName: string, sbdbFullname: string}[]
  corrections: {naifId: number, wrongSbdbSpkId: number, wrongSbdbFullname: string, wrongQuery: string, quarantine: string}[]
}
const row = (naifId: number) => catalog.bodies.find(body => body.naifId === naifId)!
const provisional = /^\d{4} [A-Z]{2}\d*$/

describe.skipIf(!hasPack)('legacy sbdb identity', () => {
  test('1998 WW31 and 2001 QW322 resolve to their own SBDB objects, by SPK-ID, not by a guessed MPC number', () => {
    expect(row(953031823).jpl).toMatchObject({des: '1998 WW31', spkid: '50031846', fullname: '(1998 WW31)'})
    expect(row(953092511).jpl).toMatchObject({des: '2001 QW322', spkid: '50092534', fullname: '(2001 QW322)'})
    for (const [naif, entry] of Object.entries(identity.crosswalk)) {
      const body = row(Number(naif))
      expect(body.name).toBe(entry.name)
      expect(body.solarId).toBe(entry.solarId)
      expect(body.designation).toBe(entry.designation)
      expect(body.url).toBe(`https://ssd-api.jpl.nasa.gov/sbdb.api?spk=${entry.sbdbSpkId}&phys-par=1&no-orbit=1`)
    }
  })

  test('the mislabelled responses and their science values are gone from the pack', () => {
    const text = new Set(['catalog.json', 'index.html'].map(file => read(file).toString('utf8')))
    const files = readdirSync(join(pack, 'raw')).filter(file => file.endsWith('.json') && !file.endsWith('.receipt.json'))
    expect(files.length).toBe(174)
    for (const correction of identity.corrections) {
      for (const page of text) {
        expect(page).not.toContain(correction.wrongSbdbFullname)
        expect(page).not.toContain(`"spkid": "${correction.wrongSbdbSpkId}"`)
        expect(page).not.toContain(`des=${correction.wrongQuery.slice(4)}&`)
      }
      for (const file of files) expect(json(`raw/${file}`).object.spkid).not.toBe(String(correction.wrongSbdbSpkId))
      expect(correction.quarantine.startsWith('.local/')).toBe(true) // outside the shipped tree
    }
    expect(text.size).toBe(2)
    // H is the only physical reading SBDB holds for either object; the Viete and NK20 diameters and albedos did not follow.
    for (const naif of [953031823, 953092511]) expect(row(naif).parameters.map(parameter => parameter.name)).toEqual(['H'])
  })

  test('every row matches its cached response, its receipt hash and the registry name', () => {
    expect(catalog.bodies.length).toBe(catalog.count)
    expect(new Set(catalog.bodies.map(body => body.jpl.spkid)).size).toBe(174)
    const conflicts = new Map(identity.labelConflicts.map(item => [item.naifId, item]))
    for (const body of catalog.bodies) {
      const bytes = read(body.raw)
      expect(json(body.raw).object).toEqual(body.jpl)
      const receipt = json(body.raw.replace(/\.json$/, '.receipt.json'))
      expect(receipt.url).toBe(body.url)
      expect(receipt.retrievedAt).toBe(body.retrievedAt)
      if ('sha256' in receipt) expect(receipt.sha256).toBe(sha256(bytes))
      if (conflicts.has(body.naifId)) {
        expect(body.name).toBe(conflicts.get(body.naifId)!.registryName)
        expect(body.jpl.fullname).toBe(conflicts.get(body.naifId)!.sbdbFullname)
      } else if (provisional.test(body.name)) {
        expect(body.jpl.fullname.includes(body.name) || body.jpl.des === body.name).toBe(true)
      }
      // A 95xxxxxxx binary-system code is never read as a number: it may only be queried through the reviewed SPK-ID.
      if (String(body.naifId).length === 9 && String(body.naifId).startsWith('95')) expect(body.url).toContain('sbdb.api?spk=')
    }
    expect(identity.labelConflicts.map(item => item.naifId)).toEqual([20120132]) // 2004 GV9 vs 120132 (2003 FY128), registry label only
  })

  test('the installed raw responses are byte for byte the evidence kept under .local', () => {
    for (const [naif, entry] of Object.entries(identity.crosswalk)) {
      expect(sha256(read(`raw/${naif}.json`))).toBe(entry.evidenceSha256)
      const evidence = join(root, entry.evidence) // .local is not part of a checkout; verify it when this machine has it
      if (existsSync(evidence)) expect(sha256(readFileSync(evidence))).toBe(entry.evidenceSha256)
    }
    for (const correction of identity.corrections) {
      const kept = join(root, correction.quarantine)
      if (existsSync(kept)) expect(JSON.parse(readFileSync(kept, 'utf8')).object.spkid).toBe(String(correction.wrongSbdbSpkId))
    }
  })

  const python = spawnSync('python', ['-I', '-c', 'print(1)'])
  test.skipIf(python.status !== 0)('the generator refuses to map a 95 code to an MPC number or to accept a different body', () => {
    const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(pack)})
import identity
ww31 = {"name": "1998 WW31", "solarId": "1998ww31", "naifId": 953031823, "kind": "asteroid"}
viete = {"des": "31823", "spkid": "20031823", "kind": "an", "fullname": "31823 Viete (1999 TN3)"}
out = {"params": identity.expected(ww31)["params"]}
try:
    identity.check(ww31, viete); out["viete"] = "accepted"
except AssertionError:
    out["viete"] = "rejected"
try:
    identity.expected({"name": "2005 AB1", "solarId": "x", "naifId": 953999999, "kind": "asteroid"}); out["unknown95"] = "mapped"
except SystemExit:
    out["unknown95"] = "refused"
print(json.dumps(out))`
    const run = spawnSync('python', ['-I', '-c', script], {encoding: 'utf8'})
    expect(run.status).toBe(0)
    expect(JSON.parse(run.stdout)).toEqual({params: {spk: 50031846}, viete: 'rejected', unknown95: 'refused'})
    const verify = spawnSync('python', ['-I', join(pack, 'verify.py')], {encoding: 'utf8'})
    expect(verify.status).toBe(0)
    expect(verify.stdout).toContain('174 bodies')
  })
})
