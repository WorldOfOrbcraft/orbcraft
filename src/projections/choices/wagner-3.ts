import {wagner3Name} from '../../core/names/wagner-3'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner3Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner3Name, () => import('../by-id/wagner-3'), 0.15915494309137826)
