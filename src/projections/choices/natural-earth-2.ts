import {naturalEarth2Name} from '../../core/names/natural-earth-2'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const naturalEarth2Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(naturalEarth2Name, () => import('../by-id/natural-earth-2'), 0.17393360449475068)
