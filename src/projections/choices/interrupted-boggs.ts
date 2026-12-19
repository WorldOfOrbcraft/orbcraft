import {interruptedBoggsName} from '../../core/names/interrupted-boggs'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const interruptedBoggsChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(interruptedBoggsName, () => import('../by-id/interrupted-boggs'))
