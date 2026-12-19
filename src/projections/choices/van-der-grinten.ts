import {vanDerGrintenName} from '../../core/names/van-der-grinten'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const vanDerGrintenChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(vanDerGrintenName, () => import('../by-id/van-der-grinten'), 0.15915494309137826)
