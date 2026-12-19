import {millerName} from '../../core/names/miller'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const millerChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(millerName, () => import('../by-id/miller'))
