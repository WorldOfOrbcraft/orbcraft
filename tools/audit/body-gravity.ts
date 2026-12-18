import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {bodyGravities, GM_DE440} from '../../src/geodesy/bodyGravity'

const numeric = /^\s*\(\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:[ED]([+-]?\d+))?\s*\)/i

/** Read active GM variables only. SPICE informational lists and prose have no assignment authority. */
export function parseBodyGravityKernel(text: string) {
  if (!/^KPL\/PCK(?:\s|$)/i.test(text)) throw new Error('Expected a text PCK header')
  const sections = text.split(/^\s*\\(begindata|begintext)\s*$/gim)
  const assignments = new Map<number, number>()
  const list = new Set<number>()
  for (let i = 1; i < sections.length; i += 2) {
    if (sections[i].toLowerCase() !== 'begindata') continue
    const data = sections[i + 1]
    for (const assignment of data.matchAll(/^\s*BODY(\d+)_GM\s*(\+?=)/gim)) {
      const naif = Number(assignment[1])
      const value = numeric.exec(data.slice(assignment.index! + assignment[0].length))
      if (!Number.isSafeInteger(naif) || naif <= 0 || assignment[2] !== '=' || !value || assignments.has(naif)) {
        throw new Error('Invalid or duplicate GM assignment for NAIF ' + naif)
      }
      const exponent = Number(value[2] ?? 0)
      const gm = Number(value[1] + 'e' + (exponent + 9))
      if (!Number.isFinite(gm) || gm < 0 || (gm === 0 && /[1-9]/.test(value[1]))) {
        throw new Error('Invalid GM value for NAIF ' + naif)
      }
      assignments.set(naif, gm === 0 ? 0 : gm)
    }
    for (const match of data.matchAll(/^\s*BODY000_GMLIST\s*=\s*\(([^)]*)\)/gim)) {
      for (const token of match[1].trim().split(/\s+/)) {
        const naif = Number(token)
        if (!/^\d+$/.test(token) || !Number.isSafeInteger(naif) || naif <= 0 || list.has(naif)) {
          throw new Error('Invalid or duplicate GMLIST entry: ' + token)
        }
        list.add(naif)
      }
    }
  }
  if (!assignments.size) throw new Error('No active GM data')
  const listedWithoutAssignment = [...list].filter(naif => !assignments.has(naif)).sort((a, b) => a - b)
  const assignedOutsideList = [...assignments.keys()].filter(naif => !list.has(naif)).sort((a, b) => a - b)
  return {assignments, listedWithoutAssignment, assignedOutsideList}
}

export function auditBodyGravityKernel(bytes: Uint8Array) {
  const sha256 = createHash('sha256').update(bytes).digest('hex')
  if (sha256 !== GM_DE440.sha256) throw new Error('Kernel SHA-256 mismatch: ' + sha256)
  const parsed = parseBodyGravityKernel(new TextDecoder().decode(bytes))
  const rows = bodyGravities()
  if (rows.length !== parsed.assignments.size) throw new Error('Kernel assignment count differs')
  for (const {naif, gmM3S2} of rows) {
    if (parsed.assignments.get(naif) !== gmM3S2) throw new Error('GM or NAIF ID differs: ' + naif)
  }
  if (parsed.listedWithoutAssignment.join(',') !== '920512687' || parsed.assignedOutsideList.join(',') !== '617,920612687') {
    throw new Error('Unexpected BODY000_GMLIST discrepancy')
  }
  return {
    sha256, bytes: bytes.length, entries: rows.length,
    de440AstroValues: rows.filter(row => row.solution === 'de440-astro-values').length,
    systemBarycenters: rows.filter(row => row.kind === 'system-barycenter').length,
    explicitKernelZeroes: rows.filter(row => row.status === 'kernel-zero').map(row => row.naif),
    aggregateAssignedPrimaries: rows.filter(row => row.status === 'system-assigned').map(row => row.naif),
    listedWithoutAssignment: parsed.listedWithoutAssignment,
    assignedOutsideList: parsed.assignedOutsideList,
  }
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (!files.length) throw new Error('Usage: bun tools/audit/body-gravity.ts <NAIF gm_de440.tpc> [other copies...]')
  for (const path of files) {
    const bytes = await readFile(path)
    console.log(JSON.stringify({path, ...auditBodyGravityKernel(bytes)}, null, 2))
  }
}
