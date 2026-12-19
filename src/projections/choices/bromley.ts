import {bromleyName} from '../../core/names/bromley'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const bromleyChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(bromleyName, () => import('../by-id/bromley'), 0.15915494309137826)
