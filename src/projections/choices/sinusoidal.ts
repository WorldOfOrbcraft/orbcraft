import {sinusoidalName} from '../../core/names/sinusoidal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const sinusoidalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(sinusoidalName, () => import('../by-id/sinusoidal'), 0.15915494309137826)
