import {lagrangeName} from '../../core/names/lagrange'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const lagrangeChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(lagrangeName, () => import('../by-id/lagrange'), 0.12499999999664858)
