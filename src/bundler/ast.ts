// The ESTree that Rollup's and Rolldown's parsers give, and the top-level bindings a statement reads and writes, with
// scopes resolved. splitModules() splits a module by them, and copies a small chunk into its importers by them.

/** The parts of an ESTree program this reads, as Rollup and Rolldown give it. */
export interface Node {type: string; start: number; end: number; [key: string]: unknown}
/** The plugin context's parser: Rollup's acorn tree or Rolldown's oxc tree, both ESTree. */
export interface Context {parse(code: string): unknown; getModuleInfo?(id: string): {moduleSideEffects?: unknown} | null}

export const isNode = (value: unknown): value is Node => typeof value === 'object' && value !== null && typeof (value as Node).type === 'string'

/** The names a binding pattern declares. */
export function patternNames(pattern: Node, names: string[] = []): string[] {
  switch (pattern.type) {
    case 'Identifier': names.push(pattern.name as string); break
    case 'ObjectPattern': for (const property of pattern.properties as Node[]) patternNames(property.type === 'RestElement' ? property.argument as Node : property.value as Node, names); break
    case 'ArrayPattern': for (const element of pattern.elements as (Node | null)[]) if (element) patternNames(element, names); break
    case 'RestElement': patternNames(pattern.argument as Node, names); break
    case 'AssignmentPattern': patternNames(pattern.left as Node, names); break
  }
  return names
}
export function declaredNames(statement: Node): string[] {
  switch (statement.type) {
    case 'FunctionDeclaration': case 'ClassDeclaration': return [(statement.id as Node).name as string]
    case 'VariableDeclaration': return (statement.declarations as Node[]).flatMap(declarator => patternNames(declarator.id as Node))
    default: return []
  }
}

/** The top-level names whose properties a statement of the form `a.b = …, c.d = …` sets, or null for any other. */
export function propertyTargets(statement: Node): string[] | null {
  if (statement.type !== 'ExpressionStatement') return null
  const expression = statement.expression as Node
  const assignments = expression.type === 'SequenceExpression' ? expression.expressions as Node[] : [expression]
  const targets: string[] = []
  for (const assignment of assignments) {
    if (assignment.type !== 'AssignmentExpression' || assignment.operator !== '=') return null
    let target = assignment.left as Node
    if (target.type !== 'MemberExpression') return null
    while (target.type === 'MemberExpression') target = target.object as Node
    if (target.type !== 'Identifier') return null
    targets.push(target.name as string)
  }
  return targets
}
export const isFunction = (node: Node) => node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression' || node.type === 'ArrowFunctionExpression'
const lexical = (node: Node) => (node.type === 'VariableDeclaration' && node.kind !== 'var') || node.type === 'ClassDeclaration' || node.type === 'FunctionDeclaration'

const skipped = new Set(['type', 'start', 'end', 'range', 'loc'])
/** Whether a node may hold a `var` declaration of the function it is in: a statement, a clause, not a function or class. */
const holdsVar = (node: Node) => node.type === 'VariableDeclaration' || node.type === 'SwitchCase' || node.type === 'CatchClause' ||
  (node.type.endsWith('Statement') && node.type !== 'ExpressionStatement' && node.type !== 'ReturnStatement' && node.type !== 'ThrowStatement')
/** The `var` names a function body declares, through its blocks but not into nested functions. */
function hoisted(node: Node, names: Set<string>): Set<string> {
  if (node.type === 'VariableDeclaration' && node.kind === 'var') for (const declarator of node.declarations as Node[]) for (const name of patternNames(declarator.id as Node)) names.add(name)
  // `var` sits in statements only: expressions (and the functions and classes in them) are not entered.
  for (const key in node) {
    if (skipped.has(key)) continue
    const value = node[key]
    if (Array.isArray(value)) { for (const item of value) if (isNode(item) && holdsVar(item)) hoisted(item, names) }
    else if (isNode(value) && holdsVar(value)) hoisted(value, names)
  }
  return names
}
const scopeOf = (patterns: Node[]) => new Set(patterns.flatMap(pattern => patternNames(pattern)))
/** The names a block (a function body, a block, a switch, the head of a `for`) declares lexically. */
function blockNames(statements: Node[]): Set<string> {
  const names = new Set<string>()
  for (const statement of statements) if (lexical(statement)) for (const name of declaredNames(statement)) names.add(name)
  return names
}

/** What a statement does with the top-level bindings. */
export interface References {
  /** Every top-level binding it names. */
  reads: Set<string>
  /** Those it assigns. */
  writes: Set<string>
  /** It holds a form whose bindings cannot be known: import.meta, eval, with, top-level await. */
  unsafe: boolean
}
/**
 * Every identifier of a statement that names a top-level binding, and those of them it assigns. `site` is told of each
 * such identifier, with its parent and the key it sits under. Scopes are resolved
 * (parameters, `var`, block declarations, `catch`, named function and class expressions), so a local of the same name
 * as a top-level binding is not one; `eval` and `with` are not met in the modules this splits (a module is strict).
 */
export function references(statement: Node, names: ReadonlySet<string>, site?: (identifier: Node, parent: Node | undefined, key: string | undefined) => void): References {
  const reads = new Set<string>(), writes = new Set<string>()
  const scopes: Set<string>[] = []
  let unsafe = false, depth = 0
  const topLevel = (name: string) => names.has(name) && !scopes.some(scope => scope.has(name))
  const written = (target: Node) => { for (const name of patternNames(target)) if (topLevel(name)) writes.add(name) }
  const visit = (node: Node, parent?: Node, key?: string) => {
    switch (node.type) {
      case 'Identifier':
        if (!topLevel(node.name as string)) return
        // Property names, labels and the like are not references.
        if (parent && !parent.computed && ((parent.type === 'MemberExpression' && key === 'property') || ((parent.type === 'Property' || parent.type === 'MethodDefinition' || parent.type === 'PropertyDefinition') && key === 'key'))) return
        if (parent && (parent.type === 'LabeledStatement' || parent.type === 'BreakStatement' || parent.type === 'ContinueStatement')) return
        if (parent && parent.type === 'ExportSpecifier') return
        reads.add(node.name as string)
        site?.(node, parent, key)
        return
      case 'MetaProperty': unsafe = true; return
      case 'CallExpression': if ((node.callee as Node).type === 'Identifier' && (node.callee as Node).name === 'eval') unsafe = true; break
      case 'WithStatement': unsafe = true; break
      case 'AwaitExpression': if (!depth) unsafe = true; break
      case 'ForOfStatement': if (node.await && !depth) unsafe = true; if ((node.left as Node).type !== 'VariableDeclaration') written(node.left as Node); break
      case 'AssignmentExpression': written(node.left as Node); break
      case 'UpdateExpression': written(node.argument as Node); break
      case 'ForInStatement': if ((node.left as Node).type !== 'VariableDeclaration') written(node.left as Node); break
    }
    let pushed = 0
    const push = (scope: Set<string>) => { scopes.push(scope); pushed++ }
    if (isFunction(node)) {
      depth++
      // A top-level function's own name is the top-level binding; a function expression's name is its own.
      if (node.type === 'FunctionExpression' && node.id) push(new Set([(node.id as Node).name as string]))
      const scope = scopeOf(node.params as Node[])
      if (node.type !== 'ArrowFunctionExpression') scope.add('arguments')
      hoisted(node.body as Node, scope)
      push(scope)
    } else if (node.type === 'ClassExpression' && node.id) push(new Set([(node.id as Node).name as string]))
    else if (node.type === 'BlockStatement' || node.type === 'StaticBlock') push(blockNames(node.body as Node[]))
    else if (node.type === 'SwitchStatement') push(blockNames((node.cases as Node[]).flatMap(item => item.consequent as Node[])))
    else if ((node.type === 'ForStatement' && node.init && lexical(node.init as Node)) || ((node.type === 'ForInStatement' || node.type === 'ForOfStatement') && lexical(node.left as Node))) push(new Set(declaredNames((node.type === 'ForStatement' ? node.init : node.left) as Node)))
    else if (node.type === 'CatchClause' && node.param) push(scopeOf([node.param as Node]))
    for (const childKey in node) {
      if (skipped.has(childKey)) continue
      const value = node[childKey]
      if (Array.isArray(value)) { for (const item of value) if (isNode(item)) visit(item, node, childKey) }
      else if (isNode(value)) visit(value, node, childKey)
    }
    if (isFunction(node)) depth--
    scopes.length -= pushed
  }
  visit(statement)
  return {reads, writes, unsafe}
}

