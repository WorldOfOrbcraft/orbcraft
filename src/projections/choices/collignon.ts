import {collignonName} from '../../core/names/collignon'
import {projectionChoice, type ProjectionChoice} from '../choice'

export const collignonChoice: ProjectionChoice = /* @__PURE__ */ projectionChoice(collignonName, () => import('../by-id/collignon'), 0.09973557010327878)
