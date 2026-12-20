import {cassiniName} from '../../core/names/cassini'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const cassiniChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(cassiniName, () => import('../by-id/cassini'), 0.15915494309189535)
