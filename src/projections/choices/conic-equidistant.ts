import {conicEquidistantName} from '../../core/names/conic-equidistant'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const conicEquidistantChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(conicEquidistantName, () => import('../by-id/conic-equidistant'))
