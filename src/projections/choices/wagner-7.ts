import {wagner7Name} from '../../core/names/wagner-7'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner7Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner7Name, () => import('../by-id/wagner-7'), 0.18746015640993471)
