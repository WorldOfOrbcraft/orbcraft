import React from 'react'
import {createRoot} from 'react-dom/client'
import {RelationGraph} from '../../dist/react-graph.js'
import css from '../../src/styles/ui.css?inline'
import {wordGraphNames} from './graph-0310-labels'

// 0.32: a site stylesheet that sets its own label font. 'plain' is ui.css alone, 'site' reads the site's 15 px labels on
// 21 px rows from the rendered text, 'fixed' is the same stylesheet with the 0.31 reckoning (11 and 15) forced.
const site = '.site .oc-relation-graph .oc-relation-label { font-size: 15px; line-height: 21px; }'
document.head.append(Object.assign(document.createElement('style'), {textContent: css + '\n' + site}))
const nodes = wordGraphNames.slice(0, 12).map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const common = {center: {id: 'center', label: 'Middenheim'}, nodes, labelLength: 0, maxNodes: 12, labelWrap: 'word' as const}
createRoot(document.getElementById('host-root')!).render(<>
  <section id="font-plain"><RelationGraph {...common} title="plain" /></section>
  <section id="font-site" className="site"><RelationGraph {...common} title="site" /></section>
  <section id="font-fixed" className="site"><RelationGraph {...common} title="fixed" labelFontSize={11} labelLineHeight={15} /></section>
</>)
