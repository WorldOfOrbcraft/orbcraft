import {loximuthalName} from '../../core/names/loximuthal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const loximuthalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(loximuthalName, () => import('../by-id/loximuthal'), 0.16272523977625422)
