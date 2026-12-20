import {winkel1Name} from '../../core/names/winkel-1'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const winkel1Choice: ProjectionChoice = /* @__PURE__ */ projectionChoice(winkel1Name, () => import('../by-id/winkel-1'), 0.1759386408375998)
