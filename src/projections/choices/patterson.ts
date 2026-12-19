import {pattersonName} from '../../core/names/patterson'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const pattersonChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(pattersonName, () => import('../by-id/patterson'))
