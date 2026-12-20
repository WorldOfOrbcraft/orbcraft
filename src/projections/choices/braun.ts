import {braunName} from '../../core/names/braun'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const braunChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(braunName, () => import('../by-id/braun'))
