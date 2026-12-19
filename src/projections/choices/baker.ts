import {bakerName} from '../../core/names/baker'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const bakerChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(bakerName, () => import('../by-id/baker'), 0.15915494309214281)
