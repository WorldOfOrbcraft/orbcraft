import wasmUrl from './graph.wasm?url'

export interface GraphNode {
  id: number
  label: string
  parent?: number | null
  x?: number
  y?: number
  group?: number
}
export interface GraphScene {
  nodes: GraphNode[]
  edges?: [number, number, number][]
  tree?: boolean
}
export interface GraphRenderer {
  node(id: number, x: number, y: number, group: number, selected: number): void
  edge(x: number, y: number, u: number, t: number, alternative: number, highlight: number): void
  label(x: number, y: number, text: string): void
}

interface Camera {
  fit(w: number, h: number): void
  pan(dx: number, dy: number): void
  zoom(x: number, y: number, factor: number): void
  draw(w: number, h: number): void
  pick(x: number, y: number): number
  select(id: number): void
  focus(id: number, w: number, h: number): void
}
interface Kernel extends Camera {
  memory: WebAssembly.Memory
  buffer(size: number): number
  load_scene(): number
  label_density(value: number): void
}

let sharedModule: Promise<WebAssembly.Module> | undefined

async function compileKernel() {
  const response = await fetch(wasmUrl)
  if (!response.ok) throw Error('Graph WASM returned HTTP ' + response.status)
  if (typeof WebAssembly.compileStreaming === 'function' && response.headers.get('content-type') === 'application/wasm') {
    return WebAssembly.compileStreaming(response)
  }
  return WebAssembly.compile(await response.arrayBuffer())
}

function defaultModule() {
  return sharedModule ??= compileKernel().catch(error => {
    sharedModule = undefined
    throw error
  })
}

/** A graph camera and scene for a browser, Worker or server-side renderer. */
export async function createGraphKernel(renderer: GraphRenderer, module?: WebAssembly.Module) {
  const decoder = new TextDecoder(), encoder = new TextEncoder()
  const labels = new Map<number, string>()
  const instance = await WebAssembly.instantiate(module ?? await defaultModule(), {canvas: {
    node: (...args: Parameters<GraphRenderer['node']>) => renderer.node(...args),
    edge: (...args: Parameters<GraphRenderer['edge']>) => renderer.edge(...args),
    label(x: number, y: number, ptr: number, len: number) {
      let text = labels.get(ptr)
      if (text === undefined) {
        text = decoder.decode(new Uint8Array(kernel.memory.buffer, ptr, len))
        labels.set(ptr, text)
      }
      renderer.label(x, y, text)
    }
  }})
  const kernel = instance.exports as unknown as Kernel
  return {
    fit: kernel.fit, pan: kernel.pan, zoom: kernel.zoom, draw: kernel.draw,
    pick: kernel.pick, select: kernel.select, focus: kernel.focus,
    setLabelDensity: kernel.label_density,
    setScene(scene: GraphScene) {
      const bytes = encoder.encode(JSON.stringify(scene))
      const ptr = kernel.buffer(bytes.length)
      new Uint8Array(kernel.memory.buffer, ptr, bytes.length).set(bytes)
      if (!kernel.load_scene()) throw Error('Invalid graph scene')
      labels.clear()
    }
  }
}
