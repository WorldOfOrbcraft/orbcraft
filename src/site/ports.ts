// Free ports that a browser may open (0.26.0, open-worlds: a smoke run was handed 6669). A server that listens on port 0
// gets whatever the system hands out; Chromium and Firefox refuse to load from a number on their lists of ports of
// other protocols (ERR_UNSAFE_PORT: IRC, SIP, NFS ...), and Windows keeps ranges for Hyper-V, WinNAT and its own
// services (a bind there fails with EACCES, or worse, succeeds on another interface). Every place of the library
// that picks a free port goes through `portProblem` (serveSite, so the smoke test, the phone measurement, `serve` and
// `perf`) or `freePort` (scripts of a site and tests): one implementation. Node only.

import {spawnSync} from 'node:child_process'
import {createServer, type Server} from 'node:net'

/**
 * The ports Chromium (`net/base/port_util.cc`, kRestrictedPorts) and Firefox (`network.security.ports.banned`'s
 * default) refuse to fetch from: the union of both lists. A link or `page.goto` to one of them fails with
 * ERR_UNSAFE_PORT / "This address is restricted". Ascending, no duplicates.
 */
export const UNSAFE_PORTS: readonly number[] = Object.freeze([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119,
  123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990,
  993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])
const UNSAFE = new Set(UNSAFE_PORTS)

/** A port that Chromium or Firefox would not load a page from (`UNSAFE_PORTS`). */
export function isUnsafePort(port: number): boolean { return UNSAFE.has(port) }

/** An inclusive range of ports. */
export type PortRange = readonly [first: number, last: number]

/**
 * Parses `netsh interface ipv4 show excludedportrange protocol=tcp` (Windows; the headings of any language are
 * skipped: a line is two numbers, optionally followed by `*` for an administrator's own range).
 */
export function parseExcludedPortRanges(output: string): PortRange[] {
  const ranges: PortRange[] = []
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*(\d+)\s+(\d+)\s*\*?\s*$/.exec(line)
    if (match) ranges.push([Number(match[1]), Number(match[2])])
  }
  return ranges
}

let reserved: readonly PortRange[] | null = null
/**
 * The TCP port ranges Windows keeps back (Hyper-V, WinNAT, Docker Desktop: 4310–4312 on one machine); empty on other
 * systems or when `netsh` does not answer. Read once per process. `reserve` (`setReservedPortRanges`) replaces it.
 */
export function reservedPortRanges(): readonly PortRange[] {
  if (reserved) return reserved
  let ranges: PortRange[] = []
  if (process.platform === 'win32') {
    try {
      const run = spawnSync('netsh', ['interface', 'ipv4', 'show', 'excludedportrange', 'protocol=tcp'], {encoding: 'utf8', timeout: 5000, windowsHide: true})
      if (run.status === 0 && typeof run.stdout === 'string') ranges = parseExcludedPortRanges(run.stdout)
    } catch { /* no netsh: nothing known to avoid */ }
  }
  return reserved = ranges
}
/** Replaces what `reservedPortRanges()` reads (a test; a machine whose reserved ranges are known another way). */
export function setReservedPortRanges(ranges: readonly PortRange[] | null): void { reserved = ranges }

/** Why a port is not used: `unsafe` (a browser refuses it), `reserved` (the system keeps it), or null. */
export function portProblem(port: number, ranges: readonly PortRange[] = reservedPortRanges()): 'unsafe' | 'reserved' | null {
  if (isUnsafePort(port)) return 'unsafe'
  return ranges.some(([first, last]) => port >= first && port <= last) ? 'reserved' : null
}

export interface FreePortOptions {
  /** The address to bind; default 127.0.0.1. */
  host?: string
  /** How many numbers to try before giving up; default 50. */
  attempts?: number
  /** Ranges to avoid besides the browsers' ports; default `reservedPortRanges()`. */
  reserved?: readonly PortRange[]
}

const bound = (server: Server): number => { const address = server.address(); return typeof address === 'object' && address ? address.port : 0 }

/**
 * A free port: a number the system hands out on `host` that browsers accept (not in `UNSAFE_PORTS`) and the system
 * does not keep back. The socket is closed before this resolves, so the port may be taken by the time it is used (the
 * usual race); a server that can listen on port 0 itself should (`serveSite` does).
 */
export async function freePort(options: FreePortOptions = {}): Promise<number> {
  const host = options.host ?? '127.0.0.1', attempts = options.attempts ?? 50, ranges = options.reserved ?? reservedPortRanges()
  let last = 0
  for (let attempt = 0; attempt < attempts; attempt++) {
    const server = createServer()
    const port = await new Promise<number>((done, failed) => { server.once('error', failed); server.listen(0, host, () => done(bound(server))) })
    await new Promise<void>(done => server.close(() => done()))
    last = port
    if (!portProblem(port, ranges)) return port
  }
  throw new Error(`freePort: no port that browsers accept in ${attempts} tries (the last was ${last}: ${portProblem(last, ranges)})`)
}
