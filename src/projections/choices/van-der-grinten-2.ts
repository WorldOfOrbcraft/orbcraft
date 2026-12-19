import {vanDerGrinten2Name} from '../../core/names/van-der-grinten-2'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const vanDerGrinten2Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(vanDerGrinten2Name, () => import('../by-id/van-der-grinten-2'), 0.15915494309140282)
