import React from 'react'
import {createRoot} from 'react-dom/client'
import {RelationGraph} from '../../dist/react-graph.js'
import css from '../../src/styles/ui.css?inline'
import {wordGraphNames} from './graph-0310-labels'

// docs/view-0310.md: one graph four ways, all asking for 13 px labels. 'char' is the 0.30 drawing (rows split inside
// words), 'word' wraps between words, 'nodes' also leaves out nodes until the labels reach 13 px, and 'truncate' is
// warhammer's setting (two rows, ellipsis) with word wrapping.
document.head.append(Object.assign(document.createElement('style'), {textContent: css}))
const nodes = wordGraphNames.slice(0, 12).map((label, i) => ({id: `${i}`, label, href: `/entry/${i}`, relation: 'Related'}))
const common = {center: {id: 'center', label: 'Middenheim'}, nodes, labelLength: 0, maxNodes: 12, minLabelPx: 13, displayWidth: 430,
  caption: (hidden: number) => hidden ? `${hidden} more` : null}
createRoot(document.getElementById('host-root')!).render(<>
  <section id="wrap-char"><RelationGraph {...common} title="0.30" /></section>
  <section id="wrap-word"><RelationGraph {...common} title="word" labelWrap="word" /></section>
  <section id="wrap-nodes"><RelationGraph {...common} title="word, fitNodes" labelWrap="word" fitNodes={6} /></section>
  <section id="wrap-truncate"><RelationGraph {...common} title="word, truncate" labelWrap="word" labelFit="truncate" /></section>
</>)
