import {wagner2Name} from '../../core/names/wagner-2'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner2Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner2Name, () => import('../by-id/wagner-2'), 0.17209032020731402)
