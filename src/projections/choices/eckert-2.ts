import {eckert2Name} from '../../core/names/eckert-2'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const eckert2Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(eckert2Name, () => import('../by-id/eckert-2'), 0.172747102998968)
