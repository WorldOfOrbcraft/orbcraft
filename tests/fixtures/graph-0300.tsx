import React from 'react'
import {createRoot} from 'react-dom/client'
import {RelationGraph} from '../../dist/react-graph.js'
import css from '../../src/styles/ui.css?inline'
import {denseGraphNames} from './graph-0280-labels'

// docs/ui-0300.md: one graph three ways. 'none' is the 0.29 drawing, the others ask for 13 px labels.
document.head.append(Object.assign(document.createElement('style'), {textContent: css}))
const nodes = denseGraphNames.slice(0, 12).map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const common = {center: {id: 'center', label: '暴风城'}, nodes, labelLength: 0, maxNodes: 12}
createRoot(document.getElementById('host-root')!).render(<>
  <section id="fit-none"><RelationGraph {...common} title="默认" /></section>
  <section id="fit-radius"><RelationGraph {...common} title="缩小半径" minLabelPx={13} /></section>
  <section id="fit-truncate"><RelationGraph {...common} title="截断" minLabelPx={13} labelFit="truncate" /></section>
</>)
