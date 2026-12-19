import {rectangularPolyconicName} from '../../core/names/rectangular-polyconic'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const rectangularPolyconicChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(rectangularPolyconicName, () => import('../by-id/rectangular-polyconic'), 0.15915494309137826)
