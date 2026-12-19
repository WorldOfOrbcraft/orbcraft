import {polyconicName} from '../../core/names/polyconic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const polyconicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(polyconicName, () => import('../by-id/polyconic'), 0.15915494309137826)
