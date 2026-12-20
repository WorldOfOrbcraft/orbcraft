import {nicolosiName} from '../../core/names/nicolosi'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const nicolosiChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(nicolosiName, () => import('../by-id/nicolosi'), 0.15915494309137826)
