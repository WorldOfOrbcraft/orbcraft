import {interruptedHomolosineName} from '../../core/names/interrupted-homolosine'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const interruptedHomolosineChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(interruptedHomolosineName, () => import('../by-id/interrupted-homolosine'))
