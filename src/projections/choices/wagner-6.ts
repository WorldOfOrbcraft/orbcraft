import {wagner6Name} from '../../core/names/wagner-6'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner6Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner6Name, () => import('../by-id/wagner-6'), 0.15915494309137826)
