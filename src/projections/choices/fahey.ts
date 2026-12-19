import {faheyName} from '../../core/names/fahey'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const faheyChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(faheyName, () => import('../by-id/fahey'), 0.1677093877518089)
