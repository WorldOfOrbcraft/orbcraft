import {mollweideName} from '../../core/names/mollweide'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const mollweideChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(mollweideName, () => import('../by-id/mollweide'), 0.17677669529327375)
