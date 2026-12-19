import {foucautSinusoidalName} from '../../core/names/foucaut-sinusoidal'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const foucautSinusoidalChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(foucautSinusoidalName, () => import('../by-id/foucaut-sinusoidal'), 0.17593864083262795)
