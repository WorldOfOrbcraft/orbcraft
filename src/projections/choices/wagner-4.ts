import {wagner4Name} from '../../core/names/wagner-4'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const wagner4Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(wagner4Name, () => import('../by-id/wagner-4'), 0.18440023090377108)
