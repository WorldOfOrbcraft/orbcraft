import {homolosineName} from '../../core/names/homolosine'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const homolosineChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(homolosineName, () => import('../by-id/homolosine'), 0.15915494309137826)
