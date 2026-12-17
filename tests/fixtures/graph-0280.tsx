import React from 'react'
import {createRoot} from 'react-dom/client'
import {RelationGraph} from '../../dist/react-graph.js'
import css from '../../src/styles/ui.css?inline'
import {denseGraphNames} from './graph-0280-labels'

document.head.append(Object.assign(document.createElement('style'), {textContent: css}))
createRoot(document.getElementById('host-root')!).render(<>
  <RelationGraph center={{id: 'center', label: '暴风城'}} title="暴风城的关系"
    nodes={denseGraphNames.map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))}
    maxNodes={denseGraphNames.length} labelLength={0} edgeLabels
    onNavigate={node => {document.getElementById('navigation')!.textContent = node.href!}} />
  <output id="navigation" />
</>)
