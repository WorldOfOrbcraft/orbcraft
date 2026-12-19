import {conicEqualAreaName} from '../../core/names/conic-equal-area'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const conicEqualAreaChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(conicEqualAreaName, () => import('../by-id/conic-equal-area'), 0.16206927380485514)
