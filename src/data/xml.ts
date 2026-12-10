/**
 * A small non-validating XML reader that works the same in browsers, workers and Node: elements, attributes, text,
 * CDATA and the five named and numeric character references. Comments, processing instructions and the document
 * type declaration are skipped; entities declared in a DTD are not expanded (an unknown reference is an error).
 * Names keep their prefix in `name`; `local` drops it, so `gx:Track` and `Track` are told apart by `name` only.
 */
export interface XmlElement {name: string; local: string; attributes: Record<string, string>; children: XmlElement[]; text: string}
export class XmlError extends Error {override name = 'XmlError'}

const NAMED: Record<string, string> = {lt: '<', gt: '>', amp: '&', quot: '"', apos: "'"}
function unescape(text: string, at: number): string {
  if (!text.includes('&')) return text
  return text.replace(/&([^;&\s]*);?/g, (match, body: string) => {
    if (!match.endsWith(';')) throw new XmlError(`Unterminated character reference near offset ${at}`)
    if (body in NAMED) return NAMED[body]
    const code = /^#x[0-9a-f]+$/i.test(body) ? parseInt(body.slice(2), 16) : /^#[0-9]+$/.test(body) ? parseInt(body.slice(1), 10) : NaN
    if (!Number.isFinite(code) || code > 0x10ffff) throw new XmlError(`Unknown reference &${body}; near offset ${at}`)
    return String.fromCodePoint(code)
  })
}

const NAME = /[A-Za-z_:][\w.:-]*/y
const ATTRIBUTE = /\s+([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"<]*)"|'([^'<]*)')/y

/** Parse a document; the root element is returned. */
export function parseXml(source: string): XmlElement {
  const stack: XmlElement[] = []
  let root: XmlElement | undefined, i = source.charCodeAt(0) === 0xfeff ? 1 : 0
  const text = (value: string) => {if (stack.length) stack[stack.length - 1].text += value; else if (value.trim()) throw new XmlError('Text outside the root element')}
  while (i < source.length) {
    const open = source.indexOf('<', i)
    if (open < 0) {text(unescape(source.slice(i), i)); break}
    if (open > i) text(unescape(source.slice(i, open), i))
    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4)
      if (end < 0) throw new XmlError('Unterminated comment')
      i = end + 3
    } else if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open + 9)
      if (end < 0) throw new XmlError('Unterminated CDATA section')
      text(source.slice(open + 9, end))
      i = end + 3
    } else if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open + 2)
      if (end < 0) throw new XmlError('Unterminated processing instruction')
      i = end + 2
    } else if (source.startsWith('<!', open)) {
      // <!DOCTYPE ...> with an optional internal subset in brackets.
      let depth = 0, j = open + 2
      for (; j < source.length; j++) {
        const c = source[j]
        if (c === '[') depth++
        else if (c === ']') depth--
        else if (c === '>' && depth <= 0) break
      }
      if (j >= source.length) throw new XmlError('Unterminated declaration')
      i = j + 1
    } else if (source[open + 1] === '/') {
      NAME.lastIndex = open + 2
      const name = NAME.exec(source)?.[0]
      const close = source.indexOf('>', open)
      if (!name || close < 0 || source.slice(open + 2 + name.length, close).trim()) throw new XmlError(`Malformed end tag at offset ${open}`)
      const element = stack.pop()
      if (!element || element.name !== name) throw new XmlError(`End tag </${name}> does not match <${element?.name ?? ''}> at offset ${open}`)
      i = close + 1
    } else {
      NAME.lastIndex = open + 1
      const name = NAME.exec(source)?.[0]
      if (!name) throw new XmlError(`Malformed tag at offset ${open}`)
      let j = open + 1 + name.length
      const attributes: Record<string, string> = {}
      for (;;) {
        ATTRIBUTE.lastIndex = j
        const match = ATTRIBUTE.exec(source)
        if (!match) break
        if (match[1] in attributes) throw new XmlError(`Repeated attribute ${match[1]} at offset ${open}`)
        attributes[match[1]] = unescape(match[2] ?? match[3], j)
        j = ATTRIBUTE.lastIndex
      }
      while (/\s/.test(source[j] ?? '')) j++
      const selfClosing = source.startsWith('/>', j)
      if (!selfClosing && source[j] !== '>') throw new XmlError(`Malformed tag <${name}> at offset ${open}`)
      const element: XmlElement = {name, local: name.slice(name.indexOf(':') + 1), attributes, children: [], text: ''}
      if (stack.length) stack[stack.length - 1].children.push(element)
      else if (root) throw new XmlError('More than one root element')
      else root = element
      if (!selfClosing) stack.push(element)
      i = j + (selfClosing ? 2 : 1)
    }
  }
  if (stack.length) throw new XmlError(`Unclosed element <${stack[stack.length - 1].name}>`)
  if (!root) throw new XmlError('No root element')
  return root
}

export const child = (element: XmlElement, local: string) => element.children.find(c => c.local === local)
export const childrenNamed = (element: XmlElement, local: string) => element.children.filter(c => c.local === local)
export const childText = (element: XmlElement, local: string) => {const c = child(element, local); return c ? c.text.trim() : undefined}
