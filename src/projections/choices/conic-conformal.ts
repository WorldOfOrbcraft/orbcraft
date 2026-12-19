import {conicConformalName} from '../../core/names/conic-conformal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const conicConformalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(conicConformalName, () => import('../by-id/conic-conformal'))
