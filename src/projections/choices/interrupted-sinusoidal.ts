import {interruptedSinusoidalName} from '../../core/names/interrupted-sinusoidal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const interruptedSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(interruptedSinusoidalName, () => import('../by-id/interrupted-sinusoidal'))
