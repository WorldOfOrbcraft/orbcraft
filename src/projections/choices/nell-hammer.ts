import {nellHammerName} from '../../core/names/nell-hammer'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const nellHammerChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(nellHammerName, () => import('../by-id/nell-hammer'), 0.15915494309137826)
