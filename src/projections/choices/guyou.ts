import {guyouName} from '../../core/names/guyou'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const guyouChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(guyouName, () => import('../by-id/guyou'), 0.19068994082963867)
