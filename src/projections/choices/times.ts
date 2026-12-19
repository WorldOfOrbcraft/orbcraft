import {timesName} from '../../core/names/times'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const timesChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(timesName, () => import('../by-id/times'), 0.17037670778920255)
