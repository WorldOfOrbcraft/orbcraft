import {mtFlatPolarSinusoidalName} from '../../core/names/mt-flat-polar-sinusoidal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const mtFlatPolarSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(mtFlatPolarSinusoidalName, () => import('../by-id/mt-flat-polar-sinusoidal'), 0.17363690812347582)
