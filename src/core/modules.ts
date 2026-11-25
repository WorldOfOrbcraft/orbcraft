export interface ModuleContext {invalidate(): void}
export interface OrbModule<C extends ModuleContext = ModuleContext> {
  id: string
  requires?: readonly string[]
  attach(context: C): void | (() => void)
}
/** Dependency ordering is deterministic; disposal reverses actual attachment. */
export function mountModules<C extends ModuleContext>(context: C, modules: readonly OrbModule<C>[]): () => void {
  const byId = new Map<string, OrbModule<C>>(), visiting = new Set<string>(), visited = new Set<string>(), order: OrbModule<C>[] = []
  for (const module of modules) {if (byId.has(module.id)) throw Error(`Duplicate module: ${module.id}`); byId.set(module.id, module)}
  function visit(id: string) {
    if (visited.has(id)) return
    if (visiting.has(id)) throw Error(`Module dependency cycle: ${id}`)
    const module = byId.get(id)
    if (!module) throw Error(`Missing module: ${id}`)
    visiting.add(id); for (const dependency of module.requires ?? []) visit(dependency)
    visiting.delete(id); visited.add(id); order.push(module)
  }
  for (const id of byId.keys()) visit(id)
  const cleanup: (() => void)[] = []
  const dispose = () => {const failures: unknown[] = []; for (const fn of cleanup.splice(0).reverse()) try {fn()} catch (error) {failures.push(error)}; if (failures.length) throw new AggregateError(failures, 'Module disposal failed')}
  try {for (const module of order) {const fn = module.attach(context); if (fn) cleanup.push(fn)}} catch (error) {dispose(); throw error}
  return dispose
}
