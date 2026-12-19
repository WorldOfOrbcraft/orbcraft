import {stereographicName} from '../../core/names/stereographic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const stereographicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(stereographicName, () => import('../by-id/stereographic'))
