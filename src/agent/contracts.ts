/** The headless surface is data-only. Implementations own no paths outside the host's request directory. */
export type AgentKind = 'planet' | 'map' | 'hex' | 'system' | 'gas'
export type AgentData = Record<string, unknown>
export type AgentPreview = 'single' | 'quad' | 'storyboard'
export interface ExportOptions {
  sizeMm?: number
  diameterM?: number
  threads?: number
  encoder?: typeof import('./formats').videoEncoders[number]
}
export type AgentImage = {mimeType: 'image/png' | 'image/svg+xml'; data: string}
export type AgentPoint = readonly [number, number]
export type AgentOperation = 'eval' | 'inspect' | 'tx' | 'export' | 'run'

/** Internal backend boundary. Every value crossing a session boundary must be JSON except the prepared functions. */
export interface PreparedScene {
  readonly kind: AgentKind
  readonly scene: AgentData
  readonly summary: AgentData
  readonly files: Readonly<Record<string, string>>
  probe(at: AgentPoint, frame?: number): AgentData
  audio?(): Promise<{mimeType:'audio/wav';data:string}>
  timeline?(frame?: number): Promise<AgentData>
  model?(): Promise<AgentData>
  preview(mode: AgentPreview, frame?: number): AgentImage | Promise<AgentImage>
  write(format: string, path: string, options?: ExportOptions): Promise<void | AgentData>
  /** A backend may retain immutable data for its next evaluation, never included in replies. */
  readonly cache?: unknown
}
export type Prepare = (scene: AgentData, previous?: PreparedScene) => PreparedScene | Promise<PreparedScene>

export class AgentFault extends Error {
  constructor(readonly code: string, message: string) { super(message) }
}

export function fields(input: AgentData, names: readonly string[], context: string): void {
  for (const key of Object.keys(input)) if (!names.includes(key)) throw new AgentFault('invalid_input', 'Unknown ' + context + ' field ' + key)
}
export function record(value: unknown, context: string): asserts value is AgentData {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AgentFault('invalid_input', 'Expected an object for ' + context)
}
