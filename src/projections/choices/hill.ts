import {hillName} from '../../core/names/hill'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const hillChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(hillName, () => import('../by-id/hill'), 0.19242486478889065)
