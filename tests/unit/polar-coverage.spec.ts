import {expect, test} from 'bun:test'
import {gzipSync} from 'node:zlib'
import {refinePolarCoverage} from '../../src/solar/polarCoverage'

const run = (start: number, ...bytes: number[]) => {
  const record = Buffer.alloc(bytes.length + 6)
  record.writeUInt32LE(start)
  record.writeUInt16LE(bytes.length, 4)
  record.set(bytes, 6)
  return record
}
const pack = (...records: Buffer[]) => gzipSync(Buffer.concat(records)).toString('base64')

test('coverage runs are reversible at both row ends, including offsets above 65535', async () => {
  const raw = Uint8Array.from({length: 512 * 256}, (_, i) => i % 256)
  const working = raw.slice()
  const table = pack(run(0, 254), run(510, 254, 255), run(512, 71), run(working.length - 1, 255))
  expect(await refinePolarCoverage(working, 512, table)).toBe(true)
  expect([working[0], working[510], working[511], working[512], working.at(-1)]).toEqual([254, 0, 0, 71, 0])
  expect(working.filter((v, i) => v !== raw[i])).toHaveLength(5)
  expect(await refinePolarCoverage(working, 512, table)).toBe(true)
  expect(working).toEqual(raw)
})

test('a bad optional run never publishes partial edits, and abort remains observable', async () => {
  const raw = Uint8Array.of(52, 37, 0, 0, 0, 20, 99, 255)
  const first = run(1, 255)
  for (const table of ['***', 'AAAA', pack(), ...[
    run(1, 6), run(0, 8), run(3, 7, 10), run(8, 50), run(4),
    run(7, 1).subarray(0, 4), run(4, 1, 2).subarray(0, 7),
  ].map(last => pack(first, last))]) {
    const working = raw.slice()
    expect(await refinePolarCoverage(working, 4, table)).toBe(false)
    expect(working).toEqual(raw)
  }
  const working = raw.slice(), controller = new AbortController()
  const pending = refinePolarCoverage(working, 4, pack(first), controller.signal)
  controller.abort(new Error('View closed'))
  expect(await pending.catch(error => error)).toBe(controller.signal.reason)
  expect(working).toEqual(raw)
})
