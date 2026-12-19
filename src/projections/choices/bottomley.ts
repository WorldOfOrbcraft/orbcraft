import {bottomleyName} from '../../core/names/bottomley'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const bottomleyChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(bottomleyName, () => import('../by-id/bottomley'), 0.18480776762817944)
