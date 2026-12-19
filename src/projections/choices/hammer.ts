import {hammerName} from '../../core/names/hammer'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hammerChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hammerName, () => import('../by-id/hammer'), 0.17677669529327375)
