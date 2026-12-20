import {airyName} from '../../core/names/airy'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const airyChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(airyName, () => import('../by-id/airy'), 0.1371815045162147)
