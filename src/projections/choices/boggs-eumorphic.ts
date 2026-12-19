import {boggsEumorphicName} from '../../core/names/boggs-eumorphic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const boggsEumorphicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(boggsEumorphicName, () => import('../by-id/boggs-eumorphic'), 0.1677343166080568)
