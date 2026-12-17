import {expect, test} from 'bun:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {SiteShell} from '../../src/react/shell/SiteShell'

test('navigation can reserve an empty container while links load', () => {
  const render = (props: Parameters<typeof SiteShell>[0]) => renderToStaticMarkup(createElement(SiteShell, props))
  expect(render({brand:'Atlas'})).not.toContain('oc-shell-nav')
  expect(render({brand:'Atlas', reserveNav:true})).toContain('class="oc-shell-nav" aria-label="Main" aria-hidden="true"')
  const loaded = render({brand:'Atlas', reserveNav:true, nav:[{to:'/about', label:'About'}]})
  expect(loaded).toContain('About')
  expect(loaded).not.toContain('aria-hidden="true"')
})
