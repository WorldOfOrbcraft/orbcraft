import {aitoffName} from '../../core/names/aitoff'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const aitoffChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(aitoffName, () => import('../by-id/aitoff'), 0.15915494309137826)
