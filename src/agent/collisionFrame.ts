import {AgentFault, record, type AgentData} from './contracts'
import {prepareSystem} from './system'

/** Convert one physical snapshot to a stationary, renderable system scene. */
export function collisionFrame(snapshot: unknown, initialBodies: unknown, span: unknown, profile: unknown): AgentData {
  record(snapshot, 'collision snapshot')
  if (!Array.isArray(snapshot.bodies) || !Array.isArray(initialBodies))
    throw new AgentFault('invalid_input', 'Expected collision snapshot and initial bodies')

  const originals = new Map<number, {name: string; color: string}>()
  const names = new Set<string>()
  for (const value of initialBodies) {
    record(value, 'initial body')
    if (!Number.isSafeInteger(value.id) || (value.id as number) < 0 || typeof value.name !== 'string' ||
        !value.name.trim() || value.name.length > 96 || names.has(value.name) ||
        typeof value.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.color) || originals.has(value.id as number))
      throw new AgentFault('invalid_input', 'Invalid collision initial body identity')
    originals.set(value.id as number, {name: value.name, color: value.color})
    names.add(value.name)
  }
  const ids = new Set<number>()
  const bodies = snapshot.bodies.map((value: unknown) => {
    record(value, 'snapshot body')
    if (!Number.isSafeInteger(value.id) || (value.id as number) < 0 || ids.has(value.id as number))
      throw new AgentFault('invalid_input', 'Invalid collision snapshot body id')
    const id = value.id as number
    ids.add(id)
    let identity = originals.get(id)
    if (!identity) {
      let name = `Fragment ${id}`, suffix = 1
      while (names.has(name)) name = `Fragment ${id} (${suffix++})`
      names.add(name)
      const color = '#' + ((Math.imul(id, 0x9e3779b1) >>> 8) & 0xffffff).toString(16).padStart(6, '0')
      identity = {name, color}
    }
    return {...identity, radius: value.radius, x: value.x, y: value.y, z: value.z, vx: 0, vy: 0, vz: 0}
  })
  const scene = {profile, span, bodies}
  // Reuse the authoritative system limits; never discard unrenderable bodies.
  prepareSystem(scene)
  return scene
}
