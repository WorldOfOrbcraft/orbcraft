import {wagner8Name} from '../../core/names/wagner-8'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner8Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner8Name, () => import('../by-id/wagner-8'), 0.1778422059968903)
