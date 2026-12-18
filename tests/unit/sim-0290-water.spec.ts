import {expect, test} from 'bun:test'
import type {RpcEndpoint} from '../../src/render/workerRpc'
import {createForceChannel, createForcePublisher, createForceReader, forceTransfers, serveForceChannel, type ForceFrame,
  type ForceHistoryFactory, type WaterPlanes} from '../../src/simulation/forces'
import {createForceHistory} from '../../src/simulation/forces'
import {createPlanetForces} from '../../src/simulation/planetForces'

// docs/sim-0290.md, section 7: optional water planes chosen by the reader.
const W = 64, H = 32
const bed = Float32Array.from({length: W * H}, (_, i) => i % W > 28 && i % W < 44 ? 800 : -3000)
const ocean = () => {
  const f = createPlanetForces({width: W, height: H, material: 'ocean', elevation: bed})
  f.apply({kind: 'tsunami', lon: -60, lat: 0, radiusDeg: 15, strength: .7})
  return f
}
/** The field with counters on the two lazy getters. */
function counted(f: ReturnType<typeof ocean>) {
  const reads = {speed: 0, jump: 0}
  const view = Object.create(f, {
    waterSpeedMps: {get() {reads.speed++; return f.waterSpeedMps}},
    waterJumpMps: {get() {reads.jump++; return f.waterJumpMps}},
  }) as ForceFrame
  return {view, reads}
}
const send = (packet: ReturnType<ReturnType<typeof createForcePublisher>>) => structuredClone(packet, {transfer: forceTransfers(packet)})

test('without a selection the packets are the 0.28 packets; with one, unselected planes are neither read nor sent', () => {
  const a = ocean(), b = ocean(), pa = createForcePublisher(), pb = createForcePublisher(), ra = createForceReader(), rb = createForceReader()
  const {view, reads} = counted(b)
  for (let k = 0; k < 30; k++) {
    a.step(1 / 30); b.step(1 / 30)
    const full = pa(a), lean = pb(view, rb.recycle(), {speed: false})
    expect('currents' in full).toBe(false)
    expect(full.planes.waterSpeedMps).toBeDefined()
    expect(lean.currents).toEqual({speed: false, jump: true})
    expect(lean.planes.waterSpeedMps).toBeUndefined()
    const saved = forceTransfers(full).reduce((n, x) => n + x.byteLength, 0) - forceTransfers(lean).reduce((n, x) => n + x.byteLength, 0)
    expect(saved).toBe(W * H * 4)
    const fa = ra.read(send(full)), fb = rb.read(send(lean))
    expect(fb.waterSpeedMps).toBeUndefined()
    expect(fb.waterJumpMps).toEqual(fa.waterJumpMps!)
    expect(fb.wave).toEqual(fa.wave)
  }
  expect(reads).toEqual({speed: 0, jump: 30})
})

test('a plane switched on arrives without a wave change; switched off, it leaves the frame and its buffer is recycled', () => {
  const f = ocean(), publish = createForcePublisher(), reader = createForceReader()
  f.step(1 / 30)
  let frame = reader.read(send(publish(f, [], {speed: false, jump: false})))
  expect([frame.waterSpeedMps, frame.waterJumpMps]).toEqual([undefined, undefined])
  // Same wave revision, speed requested: the plane comes with metadata only otherwise.
  const on = publish(f, reader.recycle(), {speed: true, jump: false})
  expect(Object.keys(on.planes)).toEqual(['waterSpeedMps'])
  frame = reader.read(send(on))
  expect(frame.waterSpeedMps).toEqual(f.waterSpeedMps!)
  // Unchanged selection and wave: nothing is sent, the frame keeps the plane.
  const still = publish(f, reader.recycle(), {speed: true, jump: false})
  expect(Object.keys(still.planes)).toEqual([])
  frame = reader.read(send(still))
  expect(frame.waterSpeedMps).toEqual(f.waterSpeedMps!)
  frame = reader.read(send(publish(f, [], {speed: false, jump: false})))
  expect(frame.waterSpeedMps).toBeUndefined()
  expect(reader.recycle().length).toBe(1)
  // A wave change with a selected plane missing from the packet is refused, as for any revised plane.
  f.step(1 / 30)
  const broken = publish(f, [], {speed: true, jump: false})
  delete (broken.planes as Record<string, Float32Array>).waterSpeedMps
  expect(() => reader.read(send(broken))).toThrow('Missing force plane: waterSpeedMps')
})

function harness(water?: WaterPlanes) {
  const create: ForceHistoryFactory = initialBed => createForceHistory({initialBed, create: elevation => createPlanetForces({width: W, height: H, material: 'ocean', elevation}),
    checkpoints: 1, syncMs: 0, frameMs: 0, activity: f => f.changing})
  const requests: {dt: number, water?: WaterPlanes}[] = []
  const server: RpcEndpoint = {postMessage(message, transfer) {client.onmessage?.({type: 'message', data: structuredClone(message, {transfer})} as MessageEvent)}}
  const client: RpcEndpoint = {
    postMessage(message, transfer) {
      const data = structuredClone(message, {transfer}) as {dt?: number, water?: WaterPlanes}
      if (typeof data.dt === 'number') requests.push({dt: data.dt, water: data.water})
      server.onmessage!({type: 'message', data} as MessageEvent)
    },
    terminate() {},
  }
  let wakes = 0
  const channel = createForceChannel({create, water, worker: () => {serveForceChannel(create, server); return client}, wake() {wakes++}})
  return {channel, requests, wakes: () => wakes}
}
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

test('a worker channel sends the selected planes and refreshes a selection at rest without advancing time', async () => {
  const full = harness(), lean = harness({speed: false})
  for (const h of [full, lean]) {h.channel.base(bed); h.channel.add({kind: 'tsunami', lon: -60, lat: 0, radiusDeg: 15, strength: .7})}
  for (let k = 0; k < 12; k++) for (const h of [full, lean]) {h.channel.tick(1 / 30); await flush()}
  const a = full.channel.field!, b = lean.channel.field!
  expect(a.waterSpeedMps).toBeDefined()
  expect(b.waterSpeedMps).toBeUndefined()
  expect(b.waterJumpMps).toEqual(a.waterJumpMps!)
  expect(b.wave).toEqual(a.wave)
  expect(lean.channel.waterPlanes).toEqual({speed: false})
  // Stop offering time, then open a probe: the next tick carries no time but brings the speed plane.
  const wave = b.wave.slice(), before = lean.requests.length
  lean.channel.setWaterPlanes({speed: true})
  expect(lean.channel.active).toBe(true)
  lean.channel.tick(0); await flush()
  const sent = lean.requests.slice(before)
  expect(sent.length).toBe(1)
  expect(sent[0]).toEqual({dt: 0, water: {speed: true}})
  const field = lean.channel.field!
  expect(field.waterSpeedMps).toBeDefined()
  expect(field.wave).toEqual(wave)
})
