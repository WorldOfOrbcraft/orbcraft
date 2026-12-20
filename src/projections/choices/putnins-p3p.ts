import {putninsP3pName} from '../../core/names/putnins-p3p'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const putninsP3pChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(putninsP3pName, () => import('../by-id/putnins-p3p'), 0.15915494308609993)
