import {bonneName} from '../../core/names/bonne'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const bonneChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(bonneName, () => import('../by-id/bonne'), 0.23414437473590116)
