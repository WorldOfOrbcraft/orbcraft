import {berghausName} from '../../core/names/berghaus'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const berghausChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(berghausName, () => import('../by-id/berghaus'))
